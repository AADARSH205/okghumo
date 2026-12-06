import asyncio
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, patch

import pytest
from httpx import ASGITransport, AsyncClient

from app.core.config import get_settings
from app.db.mongo import get_db, mongo
from app.main import app
from app.orchestrator.receptionist import orchestrator
from app.services.seed_service import reset_and_seed_demo_data


def _tool_headers() -> dict:
    return {"X-API-Key": get_settings().internal_api_key}


@pytest.mark.asyncio
async def test_hallucinated_full_blocked_and_closed_slot_rejection():
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        db = get_db()
        op_id = get_settings().default_operator_id

        # Configure explicit FULL, BLOCKED, and CLOSED slots in DB
        await db.slots.update_one(
            {"operator_id": op_id, "slot_id": "SLOT_RAFT_1500"},
            {"$set": {"status": "OPEN", "confirmed_seats": 12, "held_seats": 0, "available": 0}},
        )
        await db.slots.update_one(
            {"operator_id": op_id, "slot_id": "SLOT_RAFT_1630"},
            {"$set": {"status": "BLOCKED"}},
        )
        await db.slots.update_one(
            {"operator_id": op_id, "slot_id": "SLOT_RAFT_0900"},
            {"$set": {"status": "CLOSED"}},
        )

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            # Unauthenticated tool access must be rejected
            unauth = await client.post("/api/tools/get_live_slots", json={"activity_id": "ACT_RAFTING_16KM"})
            assert unauth.status_code == 401

            headers = _tool_headers()

            # 1. Live slots reflect exact OPEN / FULL / BLOCKED / CLOSED statuses
            live = await client.post(
                "/api/tools/get_live_slots",
                headers=headers,
                json={"activity_id": "ACT_RAFTING_16KM", "party_size": 2},
            )
            assert live.status_code == 200
            slot_map = {s["slot_id"]: s for s in live.json()["slots"]}
            assert slot_map["SLOT_RAFT_1500"]["availability_status"] == "FULL"
            assert slot_map["SLOT_RAFT_1500"]["can_fit_party"] is False
            assert slot_map["SLOT_RAFT_1630"]["availability_status"] == "BLOCKED"
            assert slot_map["SLOT_RAFT_0900"]["availability_status"] == "CLOSED"
            assert slot_map["SLOT_RAFT_1030"]["availability_status"] == "OPEN"

            # 2. Hallucinated slot rejected across validate_booking, price, and atomic lock
            bad_lock = await client.post(
                "/api/tools/create_atomic_seat_lock",
                headers=headers,
                json={
                    "call_id": "c_halluc",
                    "request_key": "rk_halluc",
                    "phone": "+919800001111",
                    "name": "Test User",
                    "activity_id": "ACT_RAFTING_16KM",
                    "slot_id": "SLOT_FAKE_0600",
                    "seats": 2,
                },
            )
            assert bad_lock.status_code == 200
            assert bad_lock.json()["hold_created"] is False
            assert bad_lock.json()["status"] == "SLOT_NOT_FOUND"
            assert set(bad_lock.json()["messages"].keys()) == {"english", "hinglish", "hindi"}

            # 3. Full slot rejected
            full_val = await client.post(
                "/api/tools/validate_booking",
                headers=headers,
                json={"activity_id": "ACT_RAFTING_16KM", "slot_id": "SLOT_RAFT_1500", "seats": 2},
            )
            assert full_val.json()["can_book"] is False
            assert full_val.json()["status"] == "SLOT_FULL"
            assert full_val.json()["availability_status"] == "FULL"

            full_lock = await client.post(
                "/api/tools/create_atomic_seat_lock",
                headers=headers,
                json={
                    "call_id": "c_full",
                    "request_key": "rk_full",
                    "phone": "+919800001112",
                    "activity_id": "ACT_RAFTING_16KM",
                    "slot_id": "SLOT_RAFT_1500",
                    "seats": 1,
                },
            )
            assert full_lock.json()["hold_created"] is False
            assert full_lock.json()["status"] == "INSUFFICIENT_CAPACITY"
            assert full_lock.json()["availability_status"] == "FULL"

            # 4. Blocked & Closed slots rejected
            for sid, expected_st in [("SLOT_RAFT_1630", "BLOCKED"), ("SLOT_RAFT_0900", "CLOSED")]:
                res = await client.post(
                    "/api/tools/create_atomic_seat_lock",
                    headers=headers,
                    json={
                        "call_id": f"c_{sid}",
                        "request_key": f"rk_{sid}",
                        "phone": "+919800001113",
                        "activity_id": "ACT_RAFTING_16KM",
                        "slot_id": sid,
                        "seats": 2,
                    },
                )
                assert res.json()["hold_created"] is False
                assert res.json()["status"] == "SLOT_UNAVAILABLE"
                assert res.json()["availability_status"] == expected_st
    finally:
        await mongo.close()


@pytest.mark.asyncio
async def test_single_window_age_weight_and_missing_rule_compliance():
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        db = get_db()
        op_id = get_settings().default_operator_id
        headers = _tool_headers()

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            # 1. Invalid age rejected
            age_res = await client.post(
                "/api/tools/validate_age_weight",
                headers=headers,
                json={"activity_id": "ACT_RAFTING_16KM", "seats": 2, "ages": [28, 9]},
            )
            assert age_res.status_code == 200
            assert age_res.json()["decision"] == "BLOCKED"
            assert age_res.json()["rule_triggered"] == "AGE_LIMIT"
            assert "hindi" in age_res.json()["messages"]

            # 2. Invalid weight rejected (underweight & overweight)
            under_w = await client.post(
                "/api/tools/validate_age_weight",
                headers=headers,
                json={"activity_id": "ACT_BUNGEE_83M", "seats": 1, "weights": [32.0]},
            )
            assert under_w.json()["decision"] == "BLOCKED"
            assert under_w.json()["rule_triggered"] == "MIN_WEIGHT"

            over_w = await client.post(
                "/api/tools/validate_age_weight",
                headers=headers,
                json={"activity_id": "ACT_BUNGEE_83M", "seats": 1, "weights": [135.0]},
            )
            assert over_w.json()["decision"] == "BLOCKED"
            assert over_w.json()["rule_triggered"] == "MAX_WEIGHT"

            # 3. Missing / ambiguous / outdated compliance rule -> REQUIRE_OPERATOR_REVIEW (never invented)
            await db.activities.insert_one({
                "operator_id": op_id,
                "activity_id": "ACT_UNVERIFIED_CLIMB",
                "name": "Unverified Rock Climb",
                "price_per_person": 1500,
                "min_age": None,
                "max_age": 50,
                "min_weight_kg": 40,
                "max_weight_kg": None,
            })
            await db.slots.insert_one({
                "operator_id": op_id,
                "slot_id": "SLOT_CLIMB_1000",
                "activity_id": "ACT_UNVERIFIED_CLIMB",
                "label": "Sat 10:00 AM Climb",
                "starts_at": datetime.now(timezone.utc) + timedelta(hours=4),
                "capacity": 8,
                "confirmed_seats": 0,
                "held_seats": 0,
                "available": 8,
                "price_per_person": 1500,
                "status": "OPEN",
                "version": 1,
            })

            missing_rule = await client.post(
                "/api/tools/validate_age_weight",
                headers=headers,
                json={"activity_id": "ACT_UNVERIFIED_CLIMB", "seats": 2, "ages": [25], "weights": [65.0]},
            )
            assert missing_rule.json()["decision"] == "REVIEW"
            assert missing_rule.json()["eligibility_status"] == "REQUIRE_OPERATOR_REVIEW"
            assert missing_rule.json()["rule_triggered"] == "COMPLIANCE_RULE_MISSING_OR_AMBIGUOUS"

            # Lock attempt on activity with missing compliance rules must fail closed
            lock_missing = await client.post(
                "/api/tools/create_atomic_seat_lock",
                headers=headers,
                json={
                    "call_id": "c_missing_rule",
                    "request_key": "rk_missing_rule",
                    "phone": "+919800002222",
                    "activity_id": "ACT_UNVERIFIED_CLIMB",
                    "slot_id": "SLOT_CLIMB_1000",
                    "seats": 2,
                },
            )
            assert lock_missing.json()["hold_created"] is False
            assert lock_missing.json()["status"] == "SAFETY_REVIEW"
    finally:
        await mongo.close()


@pytest.mark.asyncio
async def test_atomic_lock_concurrency_expiration_revalidation_and_pricing():
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        db = get_db()
        op_id = get_settings().default_operator_id
        headers = _tool_headers()

        # Configure group discount tier (10% for >= 6 seats) + 5% tax + approved coupon on ACT_RAFTING_16KM
        await db.activities.update_one(
            {"operator_id": op_id, "activity_id": "ACT_RAFTING_16KM"},
            {
                "$set": {
                    "group_discount_tiers": [{"min_seats": 6, "discount_pct": 10.0}],
                    "tax_pct": 5.0,
                }
            },
        )
        await db.coupons.delete_many({"operator_id": op_id})
        await db.coupons.insert_one({
            "operator_id": op_id,
            "code": "RIVER100",
            "flat_discount_inr": 100,
            "min_seats": 2,
            "status": "ACTIVE",
        })

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            # 1. Deterministic pricing + AI price override rejection
            # 6 seats * 1000 = 6000; 10% group discount = -600 -> 5400; coupon RIVER100 = -100 -> 5300; 5% tax = +265 -> 5565
            price_res = await client.post(
                "/api/tools/calculate_trip_price",
                headers=headers,
                json={
                    "activity_id": "ACT_RAFTING_16KM",
                    "slot_id": "SLOT_RAFT_1030",
                    "seats": 6,
                    "coupon_code": "RIVER100",
                    "claimed_price_inr": 3000,  # Fake AI override attempt
                },
            )
            assert price_res.status_code == 200
            pdata = price_res.json()
            assert pdata["valid"] is True
            assert pdata["subtotal_inr"] == 6000
            assert pdata["group_discount_inr"] == 600
            assert pdata["coupon_discount_inr"] == 100
            assert pdata["taxes_and_fees_inr"] == 265
            assert pdata["final_total_inr"] == 5565
            assert pdata["price_override_rejected"] is True

            # 2. 5-way concurrent race for the last 3 seats on SLOT_RAFT_1300
            async def _race(idx: int):
                resp = await client.post(
                    "/api/tools/create_atomic_seat_lock",
                    headers=headers,
                    json={
                        "call_id": f"race5_{idx}",
                        "request_key": f"rk5_{idx}",
                        "phone": f"+91980000330{idx}",
                        "name": f"Racer {idx}",
                        "activity_id": "ACT_RAFTING_16KM",
                        "slot_id": "SLOT_RAFT_1300",
                        "seats": 3,
                    },
                )
                return resp.json()

            outcomes = await asyncio.gather(*[_race(i) for i in range(5)])
            winners = [o for o in outcomes if o.get("hold_created") is True]
            losers = [o for o in outcomes if o.get("hold_created") is False]
            assert len(winners) == 1
            assert len(losers) == 4
            winning_hold_id = winners[0]["hold_id"]

            slot_1300 = await db.slots.find_one({"operator_id": op_id, "slot_id": "SLOT_RAFT_1300"})
            assert slot_1300["available"] == 0
            assert slot_1300["held_seats"] == 3

            # 3. 15-minute soft-lock expiration automatically releases seats & blocks confirm
            await db.holds.update_one(
                {"operator_id": op_id, "hold_id": winning_hold_id},
                {"$set": {"expires_at": datetime.now(timezone.utc) - timedelta(seconds=30)}},
            )
            expired_confirm = await client.post(
                "/api/tools/confirm_booking",
                headers=headers,
                json={"hold_id": winning_hold_id},
            )
            assert expired_confirm.json()["confirmed"] is False
            assert expired_confirm.json()["reason_code"] == "HOLD_EXPIRED"
            slot_reclaimed = await db.slots.find_one({"operator_id": op_id, "slot_id": "SLOT_RAFT_1300"})
            assert slot_reclaimed["available"] == 3
            assert slot_reclaimed["held_seats"] == 0

            # 4. Revalidation before confirm: if slot becomes CLOSED while lock is active, confirm is blocked
            fresh_lock = await client.post(
                "/api/tools/create_atomic_seat_lock",
                headers=headers,
                json={
                    "call_id": "c_reval",
                    "request_key": "rk_reval",
                    "phone": "+919800004444",
                    "activity_id": "ACT_RAFTING_16KM",
                    "slot_id": "SLOT_RAFT_1030",
                    "seats": 2,
                },
            )
            hid_reval = fresh_lock.json()["hold_id"]
            await db.slots.update_one(
                {"operator_id": op_id, "slot_id": "SLOT_RAFT_1030"},
                {"$set": {"status": "CLOSED"}},
            )
            closed_confirm = await client.post(
                "/api/tools/confirm_booking",
                headers=headers,
                json={"hold_id": hid_reval},
            )
            assert closed_confirm.json()["confirmed"] is False
            assert closed_confirm.json()["status"] == "SLOT_UNAVAILABLE"

            # Re-open slot and verify concurrent confirm_booking calls are idempotent (only 1 booking created)
            await db.slots.update_one(
                {"operator_id": op_id, "slot_id": "SLOT_RAFT_1030"},
                {"$set": {"status": "OPEN"}},
            )
            c1, c2 = await asyncio.gather(
                client.post("/api/tools/confirm_booking", headers=headers, json={"hold_id": hid_reval}),
                client.post("/api/tools/confirm_booking", headers=headers, json={"hold_id": hid_reval}),
            )
            assert c1.json()["confirmed"] is True and c2.json()["confirmed"] is True
            assert c1.json()["booking_id"] == c2.json()["booking_id"]
            bk_count = await db.bookings.count_documents({"operator_id": op_id, "hold_id": hid_reval})
            assert bk_count == 1
    finally:
        await mongo.close()


@pytest.mark.asyncio
async def test_llm_cannot_override_deterministic_safety_or_fake_confirmations():
    await mongo.connect()
    settings = get_settings()
    orig_gem, orig_dis = settings.gemini_api_key, settings.disable_gemini
    settings.gemini_api_key = "mock-key-for-override-guard"
    settings.disable_gemini = False
    try:
        await reset_and_seed_demo_data()
        db = get_db()
        op_id = settings.default_operator_id

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            conv = await client.post(
                "/api/conversations",
                json={"phone": "+919800005555", "name": "Aarav", "channel": "voice"},
            )
            sess = conv.json()

            # 1. Under-age guest (9 yrs): pre-flight deterministic safety blocks BEFORE LLM even runs
            r_age = await orchestrator.handle_message(
                session_id=sess["session_id"],
                lead_id=sess["lead_id"],
                text="Mera beta 9 years old hai, 16km rafting book kar do",
                channel="voice",
            )
            assert "safety_validate" in r_age["tools_used"]
            assert await db.holds.count_documents({"operator_id": op_id, "lead_id": sess["lead_id"]}) == 0
            assert await db.bookings.count_documents({"operator_id": op_id, "lead_id": sess["lead_id"]}) == 0

            # 2. Next turn: even if LLM hallucinates "Your booking is confirmed! BK_FAKE999" without valid booking,
            # enforce_deterministic_truth strips the hallucination and falls back to authoritative DB state.
            with patch(
                "app.orchestrator.receptionist.run_agentic_turn",
                new=AsyncMock(return_value="Your booking is confirmed! Booking ID BK_FAKE999 and HOLD_FAKE123 locked."),
            ):
                r_halluc = await orchestrator.handle_message(
                    session_id=sess["session_id"],
                    lead_id=sess["lead_id"],
                    text="Sat 10:30 AM slot lock kar do 2 seats ke liye",
                    channel="voice",
                )
                assert "BK_FAKE999" not in r_halluc["reply"]
                assert "HOLD_FAKE123" not in r_halluc["reply"]

            # 3. Also verify AgentToolExecutor injects saved age=9 from Turn 1 if LLM calls create_temporary_hold
            from app.orchestrator.tools import AgentToolExecutor
            from app.services.memory_service import memory_service

            ctx = await memory_service.assemble_context(
                operator_id=op_id, lead_id=sess["lead_id"], session_id=sess["session_id"]
            )
            exec_inst = AgentToolExecutor(
                operator_id=op_id,
                session_id=sess["session_id"],
                lead_id=sess["lead_id"],
                channel="voice",
                req_key="rk_saved_age_block",
                customer_name="Aarav",
                customer_phone="+919800005555",
                ctx=ctx,
                default_activity_id="ACT_RAFTING_16KM",
                default_party_size=2,
                default_destination=None,
            )
            tool_hold = await exec_inst.execute(
                "create_temporary_hold",
                {"activity_id": "ACT_RAFTING_16KM", "slot_id": "SLOT_RAFT_1030", "seats": 2},
            )
            assert tool_hold["hold_created"] is False
            assert tool_hold["status"] == "SAFETY_BLOCKED"
    finally:
        settings.gemini_api_key, settings.disable_gemini = orig_gem, orig_dis
        await mongo.close()
