from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import pytest
from httpx import ASGITransport, AsyncClient

from app.core.config import get_settings
from app.db.mongo import get_db, mongo
from app.main import app
from app.services.seed_service import reset_and_seed_demo_data

IST = ZoneInfo("Asia/Kolkata")


async def _owner_headers(client: AsyncClient) -> dict:
    settings = get_settings()
    resp = await client.post(
        "/api/auth/login",
        json={"username": settings.owner_username, "password": settings.owner_password},
    )
    assert resp.status_code == 200
    return {"Authorization": f"Bearer {resp.json()['access_token']}"}


@pytest.mark.asyncio
async def test_scenario_a_slot_specific_variable_expense_and_overhead_separation():
    """Scenario A: Slot-specific per-passenger expense only multiplies by that slot's passengers; general overhead stays separate."""
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        db = get_db()
        op_id = get_settings().default_operator_id
        await db.bookings.delete_many({"operator_id": op_id})
        await db.expenses.delete_many({"operator_id": op_id})

        now_ist = datetime.now(IST)
        today_str = now_ist.strftime("%Y-%m-%d")

        # Trip A: 4 seats, Trip B: 8 seats (both ACT_RAFTING_16KM)
        await db.bookings.insert_many([
            {
                "booking_id": "BK_SLOT_A",
                "operator_id": op_id,
                "lead_id": "LEAD_A",
                "activity_id": "ACT_RAFTING_16KM",
                "slot_id": "SLOT_RAFT_0900",
                "seats": 4,
                "total_price": 4000,
                "status": "CONFIRMED",
                "conversion_channel": "web_chat",
                "created_at": now_ist.astimezone(timezone.utc),
            },
            {
                "booking_id": "BK_SLOT_B",
                "operator_id": op_id,
                "lead_id": "LEAD_B",
                "activity_id": "ACT_RAFTING_16KM",
                "slot_id": "SLOT_RAFT_1130",
                "seats": 8,
                "total_price": 8000,
                "status": "CONFIRMED",
                "conversion_channel": "web_chat",
                "created_at": now_ist.astimezone(timezone.utc),
            },
        ])

        # Slot-specific per-passenger expense: ₹100/pax on SLOT_RAFT_0900 ONLY (4 * 100 = 400, NOT 12 * 100 = 1200)
        # Plus General Overhead ₹1500 (no activity_id, no slot_id)
        await db.expenses.insert_many([
            {
                "expense_id": "EXP_SLOT_A_PAX",
                "operator_id": op_id,
                "category": "safety_gear",
                "amount_inr": 100,
                "activity_id": "ACT_RAFTING_16KM",
                "slot_id": "SLOT_RAFT_0900",
                "expense_date": today_str,
                "description": "Per-pax safety kit for 9 AM trip",
                "cost_type": "variable",
                "per_passenger": True,
                "created_at": now_ist.astimezone(timezone.utc),
            },
            {
                "expense_id": "EXP_OVERHEAD_GEN",
                "operator_id": op_id,
                "category": "marketing",
                "amount_inr": 1500,
                "activity_id": None,
                "slot_id": None,
                "expense_date": today_str,
                "description": "General Instagram promo",
                "cost_type": "fixed",
                "per_passenger": False,
                "created_at": now_ist.astimezone(timezone.utc),
            },
        ])

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            headers = await _owner_headers(client)
            resp = await client.get("/api/analytics/summary?preset=7d", headers=headers)
            assert resp.status_code == 200
            data = resp.json()

            raft = next(a for a in data["activity_performance"] if a["activity_id"] == "ACT_RAFTING_16KM")
            assert raft["confirmed_booking_value_inr"] == 12000
            assert raft["passengers"] == 12
            assert raft["direct_costs_inr"] == 400
            assert raft["contribution_profit_inr"] == 11600
            assert data["revenue_summary"]["recorded_direct_costs_inr"] == 400
            assert data["revenue_summary"]["unallocated_overhead_inr"] == 1500
    finally:
        await mongo.close()


@pytest.mark.asyncio
async def test_scenario_b_missing_costs_flagged_incomplete():
    """Scenario B: Activity with bookings and zero cost records reports cost_status='incomplete' and null profit."""
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        db = get_db()
        op_id = get_settings().default_operator_id
        await db.expenses.delete_many({"operator_id": op_id})

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            headers = await _owner_headers(client)
            resp = await client.get("/api/analytics/summary?preset=7d", headers=headers)
            assert resp.status_code == 200
            data = resp.json()

            for act in data["activity_performance"]:
                assert act["has_cost_data"] is False
                assert act["cost_status"] == "incomplete"
                assert act["direct_costs_inr"] is None
                assert act["contribution_profit_inr"] is None
                assert isinstance(act["missing_cost_categories"], list)
                assert len(act["missing_cost_categories"]) >= 1
    finally:
        await mongo.close()


@pytest.mark.asyncio
async def test_scenario_c_repeated_customer_holds_deduplicated_in_funnel():
    """Scenario C: Multiple holds for the same journey count as 1 unique journey in funnel while tracking raw_holds_count."""
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        db = get_db()
        op_id = get_settings().default_operator_id
        await db.holds.delete_many({"operator_id": op_id})
        await db.bookings.delete_many({"operator_id": op_id})
        await db.leads.delete_many({"operator_id": op_id})
        await db.customer_sessions.delete_many({"operator_id": op_id})

        now_utc = datetime.now(timezone.utc)
        await db.customer_sessions.insert_one({
            "session_id": "SESS_1",
            "operator_id": op_id,
            "channel": "web_chat",
            "created_at": now_utc,
        })
        await db.leads.insert_one({
            "lead_id": "LEAD_REP",
            "operator_id": op_id,
            "session_id": "SESS_1",
            "channel": "web_chat",
            "created_at": now_utc,
        })
        await db.holds.insert_many([
            {
                "hold_id": "H_1",
                "operator_id": op_id,
                "lead_id": "LEAD_REP",
                "session_id": "SESS_1",
                "activity_id": "ACT_RAFTING_16KM",
                "slot_id": "SLOT_RAFT_0900",
                "seats": 2,
                "status": "EXPIRED",
                "created_at": now_utc,
            },
            {
                "hold_id": "H_2",
                "operator_id": op_id,
                "lead_id": "LEAD_REP",
                "session_id": "SESS_1",
                "activity_id": "ACT_RAFTING_16KM",
                "slot_id": "SLOT_RAFT_0900",
                "seats": 2,
                "status": "CONFIRMED",
                "created_at": now_utc,
            },
        ])
        await db.bookings.insert_one({
            "booking_id": "BK_REP",
            "operator_id": op_id,
            "lead_id": "LEAD_REP",
            "session_id": "SESS_1",
            "activity_id": "ACT_RAFTING_16KM",
            "slot_id": "SLOT_RAFT_0900",
            "seats": 2,
            "total_price": 2000,
            "status": "CONFIRMED",
            "conversion_channel": "web_chat",
            "created_at": now_utc,
        })

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            headers = await _owner_headers(client)
            resp = await client.get("/api/analytics/summary?preset=7d", headers=headers)
            assert resp.status_code == 200
            data = resp.json()

            assert data["revenue_summary"]["raw_holds_count"] == 2
            funnel = {stage["stage"]: stage["count"] for stage in data["conversion_funnel"]}
            assert funnel["Temporary Holds"] == 1
            assert funnel["Confirmed Bookings"] == 1
            assert funnel["Enquiries"] >= funnel["Captured Leads"] >= funnel["Temporary Holds"] >= funnel["Confirmed Bookings"]
    finally:
        await mongo.close()


@pytest.mark.asyncio
async def test_scenario_d_no_invented_channel_attribution():
    """Scenario D: Bookings without explicit channel stay 'unattributed' rather than guessing from unrelated sessions."""
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        db = get_db()
        op_id = get_settings().default_operator_id
        await db.bookings.delete_many({"operator_id": op_id})
        await db.customer_sessions.delete_many({"operator_id": op_id})

        now_utc = datetime.now(timezone.utc)
        # Session is on whatsapp, but booking has NO conversion_channel or channel
        await db.customer_sessions.insert_one({
            "session_id": "SESS_WA",
            "operator_id": op_id,
            "lead_id": "LEAD_X",
            "channel": "whatsapp",
            "created_at": now_utc,
        })
        await db.bookings.insert_one({
            "booking_id": "BK_UNATTR",
            "operator_id": op_id,
            "lead_id": "LEAD_X",
            "activity_id": "ACT_BUNGEE_83M",
            "slot_id": "SLOT_BUNGEE_1000",
            "seats": 1,
            "total_price": 3500,
            "status": "CONFIRMED",
            "created_at": now_utc,
        })

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            headers = await _owner_headers(client)
            resp = await client.get("/api/analytics/summary?preset=7d", headers=headers)
            assert resp.status_code == 200
            data = resp.json()

            channels = {c["channel"]: c for c in data["channel_performance"]}
            assert "unattributed" in channels
            assert channels["unattributed"]["confirmed_booking_value_inr"] == 3500
            assert channels.get("whatsapp", {}).get("confirmed_booking_value_inr", 0) == 0
    finally:
        await mongo.close()


@pytest.mark.asyncio
async def test_scenario_e_ist_boundary_inclusion_and_previous_period():
    """Scenario E: Asia/Kolkata midnight boundary (00:00:00+05:30 to 23:59:59+05:30) and previous-period delta."""
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        db = get_db()
        op_id = get_settings().default_operator_id
        await db.bookings.delete_many({"operator_id": op_id})

        target_day = datetime(2026, 5, 10, tzinfo=IST)
        prev_day = target_day - timedelta(days=1)

        # Included: 2026-05-10 00:05 IST (which is 2026-05-09 18:35 UTC!)
        # Included: 2026-05-10 23:55 IST
        # Excluded from current, included in previous: 2026-05-09 23:55 IST
        await db.bookings.insert_many([
            {
                "booking_id": "BK_IST_START",
                "operator_id": op_id,
                "lead_id": "L1",
                "activity_id": "ACT_RAFTING_16KM",
                "slot_id": "SLOT_RAFT_0900",
                "seats": 1,
                "total_price": 1000,
                "status": "CONFIRMED",
                "conversion_channel": "web_chat",
                "created_at": target_day.replace(hour=0, minute=5).astimezone(timezone.utc),
            },
            {
                "booking_id": "BK_IST_END",
                "operator_id": op_id,
                "lead_id": "L2",
                "activity_id": "ACT_RAFTING_16KM",
                "slot_id": "SLOT_RAFT_0900",
                "seats": 2,
                "total_price": 2000,
                "status": "CONFIRMED",
                "conversion_channel": "web_chat",
                "created_at": target_day.replace(hour=23, minute=55).astimezone(timezone.utc),
            },
            {
                "booking_id": "BK_PREV_DAY",
                "operator_id": op_id,
                "lead_id": "L3",
                "activity_id": "ACT_RAFTING_16KM",
                "slot_id": "SLOT_RAFT_0900",
                "seats": 1,
                "total_price": 1500,
                "status": "CONFIRMED",
                "conversion_channel": "web_chat",
                "created_at": prev_day.replace(hour=23, minute=55).astimezone(timezone.utc),
            },
        ])

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            headers = await _owner_headers(client)
            resp = await client.get(
                "/api/analytics/summary?preset=custom&start_date=2026-05-10&end_date=2026-05-10",
                headers=headers,
            )
            assert resp.status_code == 200
            data = resp.json()
            assert data["revenue_summary"]["confirmed_booking_value_inr"] == 3000
            assert data["revenue_summary"]["bookings_count"] == 2
            assert data["revenue_summary"]["previous_period_value_inr"] == 1500
            assert data["revenue_summary"]["change_pct"] == 100.0
    finally:
        await mongo.close()


@pytest.mark.asyncio
async def test_scenario_f_rescheduled_chain_deduplication():
    """Scenario F: Superseded original booking in a reschedule chain is not double-counted."""
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        db = get_db()
        op_id = get_settings().default_operator_id
        await db.bookings.delete_many({"operator_id": op_id})

        now_utc = datetime.now(timezone.utc)
        await db.bookings.insert_many([
            {
                "booking_id": "BK_ORIG",
                "operator_id": op_id,
                "lead_id": "L_RESCH",
                "activity_id": "ACT_RAFTING_16KM",
                "slot_id": "SLOT_RAFT_0900",
                "seats": 3,
                "total_price": 3000,
                "status": "RESCHEDULED",
                "superseded_by_booking_id": "BK_NEW",
                "conversion_channel": "web_chat",
                "created_at": now_utc,
            },
            {
                "booking_id": "BK_NEW",
                "operator_id": op_id,
                "lead_id": "L_RESCH",
                "activity_id": "ACT_RAFTING_16KM",
                "slot_id": "SLOT_RAFT_1130",
                "seats": 3,
                "total_price": 3000,
                "status": "CONFIRMED",
                "rescheduled_from_booking_id": "BK_ORIG",
                "conversion_channel": "web_chat",
                "created_at": now_utc,
            },
        ])

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            headers = await _owner_headers(client)
            resp = await client.get("/api/analytics/summary?preset=7d", headers=headers)
            assert resp.status_code == 200
            data = resp.json()

            assert data["revenue_summary"]["confirmed_booking_value_inr"] == 3000
            assert data["revenue_summary"]["bookings_count"] == 1
    finally:
        await mongo.close()


@pytest.mark.asyncio
async def test_scenario_g_rescue_period_filter_and_dedup():
    """Scenario G: Rescue recovery metrics respect date window and deduplicate by booking_id."""
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        db = get_db()
        op_id = get_settings().default_operator_id
        await db.rescue_cases.delete_many({"operator_id": op_id})

        now_utc = datetime.now(timezone.utc)
        old_utc = now_utc - timedelta(days=45)
        await db.rescue_cases.insert_many([
            {
                "rescue_id": "RC_1",
                "booking_id": "BK_R1",
                "operator_id": op_id,
                "source_slot_id": "SLOT_RAFT_0900",
                "revenue_inr": 2500,
                "status": "PENDING",
                "whatsapp_status": "DELIVERY_FAILED",
                "created_at": now_utc,
            },
            {
                "rescue_id": "RC_1_DUP",
                "booking_id": "BK_R1",
                "operator_id": op_id,
                "source_slot_id": "SLOT_RAFT_1130",
                "revenue_inr": 2500,
                "status": "REBOOKED",
                "whatsapp_status": "DELIVERED",
                "created_at": now_utc,
            },
            {
                "rescue_id": "RC_OLD",
                "booking_id": "BK_OLD",
                "operator_id": op_id,
                "source_slot_id": "SLOT_RAFT_0900",
                "revenue_inr": 9999,
                "status": "PENDING",
                "whatsapp_status": "DELIVERY_FAILED",
                "created_at": old_utc,
            },
        ])

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            headers = await _owner_headers(client)
            resp = await client.get("/api/analytics/summary?preset=7d", headers=headers)
            assert resp.status_code == 200
            rr = resp.json()["rescue_recovery"]

            # RC_OLD (45d ago) excluded; BK_R1 deduplicated to latest state (REBOOKED)
            assert rr["cancelled_booking_value_inr"] == 2500
            assert rr["recovered_booking_value_inr"] == 2500
            assert rr["revenue_at_risk_inr"] == 0
            assert rr["rebooked_count"] == 1
            assert rr["failed_notifications_count"] == 0
    finally:
        await mongo.close()


@pytest.mark.asyncio
async def test_scenario_h_no_1000_doc_truncation():
    """Scenario H: Queries with >1,000 bookings return complete counts without silent truncation."""
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        db = get_db()
        op_id = get_settings().default_operator_id
        await db.bookings.delete_many({"operator_id": op_id})

        now_utc = datetime.now(timezone.utc)
        docs = [
            {
                "booking_id": f"BK_BULK_{i}",
                "operator_id": op_id,
                "lead_id": f"L_BULK_{i % 200}",
                "activity_id": "ACT_RAFTING_16KM",
                "slot_id": "SLOT_RAFT_0900",
                "seats": 1,
                "total_price": 1000,
                "status": "CONFIRMED",
                "conversion_channel": "web_chat",
                "created_at": now_utc,
            }
            for i in range(1060)
        ]
        await db.bookings.insert_many(docs)

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            headers = await _owner_headers(client)
            resp = await client.get("/api/analytics/summary?preset=7d", headers=headers)
            assert resp.status_code == 200
            rs = resp.json()["revenue_summary"]

            assert rs["bookings_count"] == 1060
            assert rs["confirmed_booking_value_inr"] == 1060000
    finally:
        await mongo.close()
