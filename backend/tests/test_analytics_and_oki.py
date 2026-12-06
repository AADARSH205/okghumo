from datetime import datetime
from zoneinfo import ZoneInfo

import pytest
from httpx import ASGITransport, AsyncClient

from app.core.config import get_settings
from app.db.mongo import get_db, mongo
from app.main import app
from app.services.seed_service import reset_and_seed_demo_data
from app.services.support_chat_service import SupportChatService


async def _owner_headers(client: AsyncClient) -> dict:
    settings = get_settings()
    resp = await client.post(
        "/api/auth/login",
        json={"username": settings.owner_username, "password": settings.owner_password},
    )
    assert resp.status_code == 200
    return {"Authorization": f"Bearer {resp.json()['access_token']}"}


@pytest.mark.asyncio
async def test_analytics_summary_and_incomplete_costs():
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        await get_db().expenses.delete_many({})
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            unauth = await client.get("/api/analytics/summary")
            assert unauth.status_code == 401

            headers = await _owner_headers(client)
            resp = await client.get("/api/analytics/summary?preset=7d", headers=headers)
            assert resp.status_code == 200
            data = resp.json()

            assert data["timezone"] == "Asia/Kolkata"
            assert "revenue_summary" in data
            assert len(data["revenue_trend"]) >= 1
            assert len(data["activity_performance"]) >= 1
            assert len(data["trip_occupancy"]) >= 1
            assert len(data["conversion_funnel"]) == 4
            assert len(data["channel_performance"]) >= 1
            assert "customer_retention" in data
            assert "rescue_recovery" in data
            assert len(data["scorecard"]) == 6
            assert len(data["insights"]) >= 1

            # Without logged expenses, activities with bookings must report incomplete cost data rather than 0 cost
            for act in data["activity_performance"]:
                assert act["has_cost_data"] is False
                assert act["direct_costs_inr"] is None
                assert act["contribution_profit_inr"] is None
    finally:
        await mongo.close()


@pytest.mark.asyncio
async def test_analytics_expense_crud_and_profit_calculation():
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        await get_db().expenses.delete_many({})
        today_ist = datetime.now(ZoneInfo("Asia/Kolkata")).strftime("%Y-%m-%d")

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            headers = await _owner_headers(client)

            # Create an expense for ACT_RAFTING_16KM
            create_resp = await client.post(
                "/api/analytics/expenses",
                headers=headers,
                json={
                    "category": "guide_instructor",
                    "amount_inr": 2500,
                    "activity_id": "ACT_RAFTING_16KM",
                    "expense_date": today_ist,
                    "description": "Senior river guide & safety kayak",
                    "cost_type": "fixed",
                    "per_passenger": False,
                },
            )
            assert create_resp.status_code == 201
            created = create_resp.json()
            exp_id = created["expense_id"]
            assert created["amount_inr"] == 2500.0

            # Verify list returns the expense
            list_resp = await client.get("/api/analytics/expenses", headers=headers)
            assert list_resp.status_code == 200
            assert any(e["expense_id"] == exp_id for e in list_resp.json()["expenses"])

            # Summary now computes contribution profit for ACT_RAFTING_16KM
            summary_resp = await client.get("/api/analytics/summary?preset=7d", headers=headers)
            assert summary_resp.status_code == 200
            rafting = next(
                (a for a in summary_resp.json()["activity_performance"] if a["activity_id"] == "ACT_RAFTING_16KM"),
                None,
            )
            assert rafting is not None
            assert rafting["has_cost_data"] is True
            assert rafting["direct_costs_inr"] == 2500.0
            assert rafting["contribution_profit_inr"] == round(rafting["confirmed_booking_value_inr"] - 2500.0, 2)

            # Update expense
            put_resp = await client.put(
                f"/api/analytics/expenses/{exp_id}",
                headers=headers,
                json={"amount_inr": 3000},
            )
            assert put_resp.status_code == 200
            assert put_resp.json()["amount_inr"] == 3000.0

            # Delete expense
            del_resp = await client.delete(f"/api/analytics/expenses/{exp_id}", headers=headers)
            assert del_resp.status_code == 200
            assert del_resp.json()["status"] == "deleted"

            # Verify audit log recorded create, update, delete
            db = get_db()
            actions = await db.owner_actions.find({"target_id": exp_id}).to_list(length=20)
            action_types = {a["action_type"] for a in actions}
            assert {"CREATE_EXPENSE", "UPDATE_EXPENSE", "DELETE_EXPENSE"} <= action_types
    finally:
        await mongo.close()


@pytest.mark.asyncio
async def test_oki_ai_branding_in_chat_and_support():
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        # Support chat welcome message introduces Oki
        sess = await SupportChatService().create_or_resume_chat(customer_name="Aarav")
        messages = sess.get("messages", [])
        assert any("Oki" in (m.get("content") or "") for m in messages)

        # Pure greetings on /api/conversations/{session_id}/messages introduce Oki in English and Hinglish
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            conv = await client.post(
                "/api/conversations",
                json={"phone": "+919800000199", "name": "Aarav", "channel": "web"},
            )
            assert conv.status_code == 200
            c_data = conv.json()
            sid = c_data["session_id"]
            tok = c_data["session_token"]

            en_resp = await client.post(
                f"/api/conversations/{sid}/messages",
                headers={"X-Session-Token": tok},
                json={"text": "Hello", "channel": "web"},
            )
            assert en_resp.status_code == 200
            assert "Oki" in en_resp.json()["reply"]

            hi_resp = await client.post(
                f"/api/conversations/{sid}/messages",
                headers={"X-Session-Token": tok},
                json={"text": "Namaste", "channel": "whatsapp"},
            )
            assert hi_resp.status_code == 200
            assert "Oki" in hi_resp.json()["reply"]

            roast_resp = await client.post(
                f"/api/conversations/{sid}/messages",
                headers={"X-Session-Token": tok},
                json={"text": "Roast me", "channel": "web"},
            )
            assert roast_resp.status_code == 200
            assert "💀" in roast_resp.json()["reply"]

            sad_resp = await client.post(
                f"/api/conversations/{sid}/messages",
                headers={"X-Session-Token": tok},
                json={"text": "I am feeling sad today", "channel": "web"},
            )
            assert sad_resp.status_code == 200
            assert "sorry" in sad_resp.json()["reply"].lower()
            assert "💀" not in sad_resp.json()["reply"]

        # Catalog-only activity (e.g. ACT_ZIPLINE_800M) never leaks raw "Activity ... not found"
        from app.services.safety_service import safety_service

        zip_safety = await safety_service.evaluate(
            operator_id=None,
            lead_id=None,
            activity_id="ACT_ZIPLINE_800M",
            seats=4,
            ages=[22],
            weights=[65],
            persist=False,
        )
        assert zip_safety["decision"] == "ALLOWED"
        assert "ACT_ZIPLINE_800M not found" not in zip_safety["reason"]
    finally:
        await mongo.close()
