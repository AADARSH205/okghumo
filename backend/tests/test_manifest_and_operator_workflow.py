import asyncio

import pytest
from httpx import ASGITransport, AsyncClient

from app.core.config import get_settings
from app.db.mongo import get_db, mongo
from app.main import app
from app.services.seed_service import reset_and_seed_demo_data


async def _owner_headers(client: AsyncClient) -> dict:
    s = get_settings()
    login = await client.post("/api/auth/login", json={"username": s.owner_username, "password": s.owner_password})
    assert login.status_code == 200
    return {"Authorization": f"Bearer {login.json()['access_token']}"}


@pytest.mark.asyncio
async def test_vapi_voice_to_whatsapp_booking_manifest_and_checkin():
    """Customer starts booking on Vapi Voice, continues & confirms on WhatsApp, updating Live Manifest & Check-In."""
    await mongo.connect()
    s = get_settings()
    orig_dis = s.disable_gemini
    s.disable_gemini = True
    try:
        await reset_and_seed_demo_data()
        db = get_db()

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            # Unauthenticated manifest access blocked
            unauth = await client.get("/api/dashboard/manifest")
            assert unauth.status_code == 401

            owner_headers = await _owner_headers(client)
            wh_headers = {"X-Webhook-Secret": s.voice_webhook_secret}

            # 1. Guest initiates booking on Vapi Voice using 10-digit local phone (9811122233)
            vapi_turn = await client.post(
                "/api/webhooks/vapi",
                headers=wh_headers,
                json={
                    "message": {
                        "id": "vapi_evt_101",
                        "type": "transcript",
                        "sequence_num": 1,
                        "consent_given": True,
                        "transcript": "4 logon ke liye shanivar 10:30 AM rafting hold kar do",
                        "call": {
                            "id": "VAPI_CALL_101",
                            "customer": {"number": "9811122233"},
                        },
                    }
                },
            )
            assert vapi_turn.status_code == 200
            vapi_res = vapi_turn.json()["result"]["orchestrator"]
            hold_info = vapi_res["action_result"]["hold"]
            assert hold_info["hold_created"] is True
            hold_id = hold_info["hold_id"]

            # Verify soft lock appears on Live Operator Manifest under pending_reservations with masked PII
            m1 = (await client.get("/api/dashboard/manifest?slot_id=SLOT_RAFT_1030", headers=owner_headers)).json()
            slot_m1 = m1["slots"][0]
            assert any(h["hold_id"] == hold_id for h in slot_m1["pending_reservations"])
            pending_entry = next(h for h in slot_m1["pending_reservations"] if h["hold_id"] == hold_id)
            assert "••" in pending_entry["masked_phone"]
            assert "9811122233" not in pending_entry["masked_phone"]

            # 2. Different caller on WhatsApp CANNOT see or hijack this guest's soft lock
            other_wa = await client.post(
                "/api/whatsapp/inbound",
                json={
                    "from_phone": "+919811199999",
                    "profile_name": "Stranger",
                    "text": "my booking status",
                    "message_id": "wa_stranger_1",
                },
            )
            assert other_wa.status_code == 200
            assert hold_id not in other_wa.json()["reply"]

            # 3. Same guest continues on WhatsApp (formatted as whatsapp:+919811122233) -> sees shared hold
            wa_status = await client.post(
                "/api/whatsapp/inbound",
                json={
                    "from_phone": "whatsapp:+919811122233",
                    "profile_name": "Vikram",
                    "text": "my hold status",
                    "message_id": "wa_vikram_1",
                },
            )
            assert wa_status.status_code == 200
            assert hold_id in wa_status.json()["reply"]

            # 4. Guest confirms booking on WhatsApp -> soft lock becomes CONFIRMED booking + check-in rows created
            wa_confirm = await client.post(
                "/api/whatsapp/inbound",
                json={
                    "from_phone": "+91 98111-22233",
                    "profile_name": "Vikram",
                    "text": "confirm my booking",
                    "message_id": "wa_vikram_2",
                },
            )
            assert wa_confirm.status_code == 200
            bk_res = wa_confirm.json()["action_result"]["booking"]
            assert bk_res["confirmed"] is True
            booking_id = bk_res["booking_id"]

            # 5. Live Manifest & Dashboard State reflect confirmed booking, zero pending soft lock, and check-in rows
            dash_state = (await client.get("/api/dashboard/state", headers=owner_headers)).json()
            assert "live_manifest" in dash_state
            slot_m2 = next(x for x in dash_state["live_manifest"]["slots"] if x["slot_id"] == "SLOT_RAFT_1030")
            assert not any(h["hold_id"] == hold_id for h in slot_m2["pending_reservations"])
            bk_entry = next(b for b in slot_m2["confirmed_bookings"] if b["booking_id"] == booking_id)
            assert bk_entry["seats"] == 4
            assert bk_entry["conversion_channel"] == "whatsapp"
            assert bk_entry["check_in_summary"]["checked_in"] == 0
            assert bk_entry["check_in_summary"]["total_seats"] == 4

            # Submit participant 1 via real Group Passport API & check in via Roster API -> Live Manifest updates
            sub_res = await client.post(
                f"/api/group-passport/{bk_res['passport_token']}/participants/1",
                json={
                    "name": "Vikram",
                    "age": 28,
                    "weight_kg": 72.0,
                    "medical_flags": [],
                    "emergency_contact": "+919811100000",
                    "consent_given": True,
                },
            )
            assert sub_res.status_code == 200
            p_doc = await db.passport_participants.find_one({"booking_id": booking_id, "slot_index": 1})
            assert p_doc is not None
            ci = await client.post(f"/api/roster/{p_doc['participant_id']}/check-in", headers=owner_headers)
            assert ci.status_code == 200

            m3 = (await client.get("/api/dashboard/manifest?slot_id=SLOT_RAFT_1030", headers=owner_headers)).json()
            bk_after_ci = next(b for b in m3["slots"][0]["confirmed_bookings"] if b["booking_id"] == booking_id)
            assert bk_after_ci["check_in_summary"]["checked_in"] == 1
            assert m3["slots"][0]["check_ins"]["checked_in_count"] >= 1
    finally:
        s.disable_gemini = orig_dis
        await mongo.close()


@pytest.mark.asyncio
async def test_concurrent_cross_channel_lock_consistency_on_manifest():
    """Simultaneous Voice & WhatsApp lock requests on the last 3 seats preserve exact manifest math."""
    await mongo.connect()
    s = get_settings()
    orig_dis = s.disable_gemini
    s.disable_gemini = True
    try:
        await reset_and_seed_demo_data()
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            owner_headers = await _owner_headers(client)
            tool_headers = {"X-API-Key": s.internal_api_key}

            # SLOT_RAFT_1300 starts with capacity=12, confirmed=9, available=3
            reqs = [
                client.post(
                    "/api/tools/create_atomic_seat_lock",
                    headers=tool_headers,
                    json={
                        "call_id": f"cc_race_{i}",
                        "request_key": f"cc_rk_{i}",
                        "phone": f"+91987770000{i}",
                        "name": f"Guest {i}",
                        "activity_id": "ACT_RAFTING_16KM",
                        "slot_id": "SLOT_RAFT_1300",
                        "seats": 3,
                        "channel": "voice" if i % 2 == 0 else "whatsapp",
                    },
                )
                for i in range(4)
            ]
            responses = await asyncio.gather(*reqs)
            payloads = [r.json() for r in responses]
            assert sum(1 for p in payloads if p.get("hold_created") is True) == 1
            assert sum(1 for p in payloads if p.get("hold_created") is False) == 3

            m = (await client.get("/api/dashboard/manifest?slot_id=SLOT_RAFT_1300", headers=owner_headers)).json()
            sl = m["slots"][0]
            assert sl["confirmed_seats"] + sl["held_seats"] + sl["available_seats"] == sl["capacity"]
            assert sl["available_seats"] == 0
            assert sl["availability_status"] == "FULL"
    finally:
        s.disable_gemini = orig_dis
        await mongo.close()


@pytest.mark.asyncio
async def test_river_rise_workflow_rejects_unverified_and_requires_operator_approval():
    """River-rise workflow uses configurable time, rejects unverified triggers, and waits for operator approval."""
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        db = get_db()
        op_id = get_settings().default_operator_id

        # Set configurable workflow time on operator (e.g. 15:00 IST)
        await db.operators.update_one(
            {"operator_id": op_id},
            {"$set": {"river_rise_workflow_time": "15:00"}},
        )

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            owner_headers = await _owner_headers(client)

            # 1. Unverified environmental rumor MUST be rejected without touching slots or bookings
            unverified = await client.post(
                "/api/reschedules/river-rise/evaluate",
                headers=owner_headers,
                json={
                    "trigger_source": "UNVERIFIED_SOCIAL_MEDIA_POST",
                    "verified_trigger": False,
                    "reason": "Unverified rumor of rain upstream",
                },
            )
            assert unverified.status_code == 200
            u_data = unverified.json()
            assert u_data["status"] == "UNVERIFIED_TRIGGER_REJECTED"
            assert u_data["approved_trigger"] is False
            assert u_data["auto_executed"] is False
            slot_1500 = await db.slots.find_one({"operator_id": op_id, "slot_id": "SLOT_RAFT_1500"})
            assert slot_1500["status"] == "OPEN"

            # 2. Verified CWC gauge trigger generates recommendations & notifies operator WITHOUT auto-executing
            verified = await client.post(
                "/api/reschedules/river-rise/evaluate",
                headers=owner_headers,
                json={
                    "trigger_source": "CWC_GAUGE_VERIFIED",
                    "verified_trigger": True,
                    "reason": "CWC Shivpuri gauge crossed warning threshold",
                    "slot_ids": ["SLOT_RAFT_1500"],
                },
            )
            assert verified.status_code == 200
            v_data = verified.json()
            assert v_data["status"] == "RECOMMENDATIONS_READY"
            assert v_data["approved_trigger"] is True
            assert v_data["auto_executed"] is False
            assert v_data["requires_operator_approval"] is True
            assert v_data["configured_workflow_time"] == "15:00"
            assert len(v_data["recommendations"]) == 1

            # Slot is STILL OPEN until operator explicitly approves & executes the previewed job
            slot_still_open = await db.slots.find_one({"operator_id": op_id, "slot_id": "SLOT_RAFT_1500"})
            assert slot_still_open["status"] == "OPEN"

            # 3. Operator approves & executes the reschedule job -> atomic moves + customer notifications + manifest sync
            job = v_data["recommendations"][0]
            exec_res = await client.post(
                f"/api/reschedules/{job['job_id']}/execute",
                headers=owner_headers,
                json={
                    "confirmation_text": job["exact_confirmation_phrase"],
                    "preview_version": job["preview_version"],
                },
            )
            assert exec_res.status_code == 200
            ex_data = exec_res.json()
            assert ex_data["status"] == "COMPLETED"
            moved = [r for r in ex_data["results"] if r["outcome"] == "RESCHEDULED"]
            assert len(moved) >= 1
            assert all("notification_status" in r for r in moved)

            m_after = (await client.get("/api/dashboard/manifest?slot_id=SLOT_RAFT_1500", headers=owner_headers)).json()
            assert m_after["slots"][0]["availability_status"] == "CLOSED"
    finally:
        await mongo.close()
