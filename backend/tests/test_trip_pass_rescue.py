from datetime import datetime, timedelta, timezone

import pytest
from httpx import ASGITransport, AsyncClient

from app.core.config import get_settings
from app.db.mongo import get_db, mongo
from app.main import app
from app.orchestrator.receptionist import orchestrator
from app.services.seed_service import reset_and_seed_demo_data
from app.services.trip_pass_service import RIVER_RISE_CANCEL_MESSAGE


async def _owner_headers(client: AsyncClient) -> dict:
    settings = get_settings()
    resp = await client.post(
        "/api/auth/login",
        json={"username": settings.owner_username, "password": settings.owner_password},
    )
    assert resp.status_code == 200
    return {"Authorization": f"Bearer {resp.json()['access_token']}"}


@pytest.mark.asyncio
async def test_shared_memory_voice_whatsapp_and_trip_pass():
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        db = get_db()

        # 1. Customer updates group size from 5 -> 4 via Voice channel
        r_voice = await orchestrator.handle_message(
            operator_id="OP_GANGA_RAPIDS",
            session_id="SES_VOICE_ANANYA",
            lead_id="LEAD_ANANYA",
            text="Change group size to 4 people",
            channel="voice",
        )
        assert "sync_booking_party_size" in r_voice["tools_used"]
        assert r_voice["action_result"]["trip_pass_sync"]["seats"] == 4

        # 2. Same customer updates group size from 4 -> 6 via WhatsApp channel
        r_wa = await orchestrator.handle_message(
            operator_id="OP_GANGA_RAPIDS",
            session_id="SES_WA_ANANYA",
            lead_id="LEAD_ANANYA",
            text="Actually make it 6 people",
            channel="whatsapp",
        )
        assert "sync_booking_party_size" in r_wa["tools_used"]
        assert r_wa["action_result"]["trip_pass_sync"]["seats"] == 6

        # 3. Verify zero duplicate bookings and synchronized Trip Pass
        bookings = await db.bookings.find({"operator_id": "OP_GANGA_RAPIDS", "lead_id": "LEAD_ANANYA"}).to_list(length=10)
        assert len(bookings) == 1
        assert bookings[0]["seats"] == 6

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            tp_resp = await client.get("/api/trip-pass/tp_demo_ananya_1500")
            assert tp_resp.status_code == 200
            tp = tp_resp.json()
            assert tp["seats"] == 6
            assert "••••" in tp["masked_phone"]
            assert tp["booking_id"] == "BK_1500_ANANYA"
    finally:
        await mongo.close()


@pytest.mark.asyncio
async def test_river_rise_cancel_one_click_rebook_and_rescue_ledger():
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        db = get_db()
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            headers = await _owner_headers(client)

            # 1. Operator clicks Cancel Batch for 3 PM Rafting (SLOT_RAFT_1500)
            c_resp = await client.post(
                "/api/rescue/cancel-batch",
                headers=headers,
                json={"slot_id": "SLOT_RAFT_1500", "reason": RIVER_RISE_CANCEL_MESSAGE},
            )
            assert c_resp.status_code == 200
            c_data = c_resp.json()
            assert c_data["status"] == "CANCELLED_WEATHER"
            assert c_data["metrics"]["total_affected_bookings"] == 3
            assert c_data["metrics"]["no_response_count"] == 3

            # 2. Idempotent duplicate cancel-batch call must not duplicate rescue cases
            dup_resp = await client.post(
                "/api/rescue/cancel-batch",
                headers=headers,
                json={"slot_id": "SLOT_RAFT_1500", "reason": RIVER_RISE_CANCEL_MESSAGE},
            )
            assert dup_resp.status_code == 200
            assert dup_resp.json()["already_cancelled"] is True
            assert dup_resp.json()["metrics"]["total_affected_bookings"] == 3

            # 3. Trip Pass shows cancellation banner + 9 AM tomorrow alternative (4 seats fits GRP2!)
            tp_resp = await client.get("/api/trip-pass/tp_demo_grp2_1500")
            assert tp_resp.status_code == 200
            tp = tp_resp.json()
            assert tp["batch_cancelled"] is True
            assert "River levels have risen" in tp["cancellation_reason"]
            assert tp["recommended_alternative"]["slot_id"] == "SLOT_RAFT_SUN_0900"
            assert tp["can_rebook"] is True

            # 4. 1-Click Rebook ("Move to 9 AM Tomorrow") updates existing booking atomically
            rb_resp = await client.post(
                "/api/trip-pass/tp_demo_grp2_1500/rebook",
                json={"target_slot_id": "SLOT_RAFT_SUN_0900"},
            )
            assert rb_resp.status_code == 200
            rb = rb_resp.json()
            assert rb["booking_status"] == "RESCHEDULED"
            assert rb["slot_id"] == "SLOT_RAFT_SUN_0900"

            # Verify no duplicate booking was created
            grp2_bks = await db.bookings.find({"operator_id": "OP_GANGA_RAPIDS", "booking_id": "BK_1500_GRP2"}).to_list(length=5)
            assert len(grp2_bks) == 1

            # 5. Ananya (5 seats) requests callback twice -> idempotent callback
            cb1 = await client.post("/api/trip-pass/tp_demo_ananya_1500/callback", json={"note": "Call after 8 PM"})
            assert cb1.status_code == 200
            assert cb1.json()["already_requested"] is False
            cb2 = await client.post("/api/trip-pass/tp_demo_ananya_1500/callback", json={"note": "Call again"})
            assert cb2.status_code == 200
            assert cb2.json()["already_requested"] is True

            # 6. Check Batch Rescue Ledger metrics
            ledger_resp = await client.get("/api/rescue/ledger", headers=headers)
            assert ledger_resp.status_code == 200
            metrics = ledger_resp.json()["metrics"]
            assert metrics["total_affected_bookings"] == 3
            assert metrics["rebooked_count"] == 1
            assert metrics["callback_requested_count"] == 1
            assert metrics["no_response_count"] == 1
            assert metrics["seats_recovered"] == 4

            # 7. Edge case: Full batch rejection message (0 seats left on SUN_0900 now!)
            full_resp = await client.post(
                "/api/trip-pass/tp_demo_vikram_1500/rebook",
                json={"target_slot_id": "SLOT_RAFT_SUN_0900"},
            )
            assert full_resp.status_code == 409
            assert "This batch is now full. Please choose another available batch or request a callback." in full_resp.json()["detail"]
    finally:
        await mongo.close()


@pytest.mark.asyncio
async def test_safety_gate_privacy_refund_and_expired_token_edge_cases():
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        db = get_db()

        # 1. Medical condition locks Trip Pass without leaking medical terms
        await db.leads.update_one(
            {"operator_id": "OP_GANGA_RAPIDS", "lead_id": "LEAD_VIKRAM"},
            {"$set": {"safety_profile": {"ages": [28], "weights": [70], "medical_flags": ["pregnancy"], "consent_given": True}}},
        )
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            tp_resp = await client.get("/api/trip-pass/tp_demo_vikram_1500")
            assert tp_resp.status_code == 200
            tp = tp_resp.json()
            assert tp["safety"]["eligibility_status"] == "LOCKED"
            assert tp["can_rebook"] is False
            assert "pregnancy" not in tp["safety"]["reason"].lower()

            rb_locked = await client.post(
                "/api/trip-pass/tp_demo_vikram_1500/rebook",
                json={"target_slot_id": "SLOT_RAFT_SUN_0900"},
            )
            assert rb_locked.status_code == 403

            # 2. Missing safety info marks PENDING (never auto-approved)
            await db.leads.update_one(
                {"operator_id": "OP_GANGA_RAPIDS", "lead_id": "LEAD_VIKRAM"},
                {"$set": {"safety_profile": {"ages": [], "weights": [], "medical_flags": [], "consent_given": False}}},
            )
            tp_pending = await client.get("/api/trip-pass/tp_demo_vikram_1500")
            assert tp_pending.status_code == 200
            assert tp_pending.json()["safety"]["eligibility_status"] == "PENDING"
            assert tp_pending.json()["can_rebook"] is False

            # 3. Refunded booking cannot be rebooked
            await db.bookings.update_one(
                {"operator_id": "OP_GANGA_RAPIDS", "booking_id": "BK_1500_GRP2"},
                {"$set": {"status": "REFUNDED"}},
            )
            rb_refund = await client.post(
                "/api/trip-pass/tp_demo_grp2_1500/rebook",
                json={"target_slot_id": "SLOT_RAFT_SUN_0900"},
            )
            assert rb_refund.status_code == 409

            # 4. Expired Trip Pass token returns 410 Gone
            await db.trip_passes.update_one(
                {"pass_token": "tp_demo_priya_0900"},
                {"$set": {"expires_at": datetime.now(timezone.utc) - timedelta(hours=1)}},
            )
            exp_resp = await client.get("/api/trip-pass/tp_demo_priya_0900")
            assert exp_resp.status_code == 410
    finally:
        await mongo.close()
