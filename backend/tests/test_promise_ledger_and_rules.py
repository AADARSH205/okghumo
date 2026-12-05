from datetime import datetime, timedelta, timezone

import pytest
from httpx import ASGITransport, AsyncClient

from app.core.config import get_settings
from app.db.mongo import get_db, mongo
from app.main import app
from app.orchestrator.receptionist import orchestrator
from app.services.seed_service import reset_and_seed_demo_data


async def _owner_headers(client: AsyncClient) -> dict:
    settings = get_settings()
    resp = await client.post(
        "/api/auth/login",
        json={"username": settings.owner_username, "password": settings.owner_password},
    )
    assert resp.status_code == 200
    return {"Authorization": f"Bearer {resp.json()['access_token']}"}


@pytest.mark.asyncio
async def test_uncertainty_catcher_promise_dedup_and_1_tap_rule_teaching():
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        db = get_db()

        # 1. Customer asks unverified safety question -> Uncertainty Catcher + Promise recorded
        r1 = await orchestrator.handle_message(
            operator_id="OP_GANGA_RAPIDS",
            session_id="SES_PROMISE_1",
            lead_id="LEAD_ANANYA",
            text="Do you allow guests with knee replacement on 16km rafting?",
            channel="chat",
        )
        assert "log_unanswered" in r1["tools_used"]
        assert "verify this with our adventure team" in r1["reply"].lower()
        gap_id = r1["action_result"]["knowledge_gap"]["gap_id"]

        # Verify promise created without duplicates when asked again
        await orchestrator.handle_message(
            operator_id="OP_GANGA_RAPIDS",
            session_id="SES_PROMISE_1",
            lead_id="LEAD_ANANYA",
            text="Do you allow guests with knee replacement on 16km rafting?",
            channel="chat",
        )
        promises = await db.promises.find({"operator_id": "OP_GANGA_RAPIDS", "lead_id": "LEAD_ANANYA"}).to_list(length=10)
        assert len(promises) == 1

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            headers = await _owner_headers(client)

            # 2. AI cannot auto-approve a safety rule (403 Forbidden)
            ai_try = await client.post(
                "/api/rules/teach",
                headers=headers,
                json={
                    "gap_id": gap_id,
                    "title": "Knee replacement policy for 16km rafting",
                    "content": "Guests with recent knee surgery require doctor clearance.",
                    "category": "safety",
                    "activity_scope": "ACT_RAFTING_16KM",
                    "action": "APPROVE",
                    "is_ai_generated": True,
                },
            )
            assert ai_try.status_code == 403

            # 3. Owner approves rule (1-Tap Rule Teaching)
            ok_teach = await client.post(
                "/api/rules/teach",
                headers=headers,
                json={
                    "gap_id": gap_id,
                    "title": "Knee replacement policy for 16km rafting",
                    "content": "Guests with knee replacement must bring written doctor clearance and sit in the center raft.",
                    "category": "safety",
                    "activity_scope": "ACT_RAFTING_16KM",
                    "action": "APPROVE",
                    "is_ai_generated": False,
                },
            )
            assert ok_teach.status_code == 200
            rule_data = ok_teach.json()
            assert rule_data["status"] == "APPROVED"
            assert rule_data["version"] == 1
            rule_id = rule_data["rule_id"]

            # 4. Conflict detection prevents silent overwrite
            conflict_try = await client.post(
                "/api/rules/teach",
                headers=headers,
                json={
                    "title": "Another rafting safety rule",
                    "content": "Different safety text",
                    "category": "safety",
                    "activity_scope": "ACT_RAFTING_16KM",
                    "action": "APPROVE",
                },
            )
            assert conflict_try.status_code == 409

            # 5. Both Receptionist & WhatsApp retrieve the newly approved rule
            r_wa = await orchestrator.handle_message(
                operator_id="OP_GANGA_RAPIDS",
                session_id="SES_WA_RULE_CHECK",
                lead_id="LEAD_VIKRAM",
                text="What is the knee replacement policy for 16km rafting?",
                channel="whatsapp",
            )
            assert "approved_faq" in r_wa["tools_used"]
            assert "doctor clearance" in r_wa["reply"].lower()

            # 6. Expired rule is excluded from AI context
            await db.verified_rules.update_one(
                {"operator_id": "OP_GANGA_RAPIDS", "rule_id": rule_id},
                {"$set": {"expires_at": datetime.now(timezone.utc) - timedelta(hours=1)}},
            )
            r_exp = await orchestrator.handle_message(
                operator_id="OP_GANGA_RAPIDS",
                session_id="SES_WA_RULE_EXP",
                lead_id="LEAD_VIKRAM",
                text="What is the knee replacement policy for 16km rafting?",
                channel="whatsapp",
            )
            assert "doctor clearance" not in r_exp["reply"].lower()
    finally:
        await mongo.close()


@pytest.mark.asyncio
async def test_8pm_promise_board_holds_safety_alarms_and_revenue():
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        db = get_db()

        # Create an active hold via orchestrator so Group-Size Holds & Revenue at Risk are populated
        await orchestrator.handle_message(
            operator_id="OP_GANGA_RAPIDS",
            session_id="SES_HOLD_BOARD",
            lead_id="LEAD_ANANYA",
            text="Please hold 2 seats for 10:30 AM rafting",
            channel="chat",
        )
        hold_doc = await db.holds.find_one({"operator_id": "OP_GANGA_RAPIDS", "status": "ACTIVE"})
        assert hold_doc is not None

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            headers = await _owner_headers(client)

            board_resp = await client.get("/api/promises/board?filter=all", headers=headers)
            assert board_resp.status_code == 200
            board = board_resp.json()

            assert board["summary"]["group_size_holds"] >= 1
            assert board["revenue"]["unconfirmed_hold_value_inr"] >= 2000
            assert board["revenue"]["total_revenue_at_risk_inr"] >= board["revenue"]["unconfirmed_hold_value_inr"]
            assert len(board["safety_alarms"]) >= 1

            # Confirm Hold converts hold into CONFIRMED booking atomically
            conf_resp = await client.post(f"/api/holds/{hold_doc['hold_id']}/confirm", headers=headers)
            assert conf_resp.status_code == 200
            assert conf_resp.json()["status"] == "CONFIRMED"

            # Resolve Safety Alarm
            scr_id = board["safety_alarms"][0]["screening_id"]
            sa_resp = await client.post(
                f"/api/safety-alarms/{scr_id}/action",
                headers=headers,
                json={"action": "RESOLVE", "note": "Verified gentle alternative with guest."},
            )
            assert sa_resp.status_code == 200
            assert sa_resp.json()["verification_status"] == "RESOLVED"
    finally:
        await mongo.close()
