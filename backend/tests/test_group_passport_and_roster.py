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
async def test_group_passport_safety_gate_health_alarm_and_roster_checkin():
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        db = get_db()

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            headers = await _owner_headers(client)

            # 1. Submit Participant #2 cleanly -> CLEARED
            p2 = await client.post(
                "/api/group-passport/gp_demo_ananya_1500/participants/2",
                json={
                    "name": "Riya Verma",
                    "age": 25,
                    "weight_kg": 56.0,
                    "medical_flags": [],
                    "emergency_contact": "+919811112222",
                    "consent_given": True,
                },
            )
            assert p2.status_code == 200
            part2 = next(p for p in p2.json()["participants"] if p["slot_index"] == 2)
            assert part2["eligibility_status"] == "CLEARED"

            # 2. Submit Participant #3 with missing consent -> PENDING_REVIEW
            p3 = await client.post(
                "/api/group-passport/gp_demo_ananya_1500/participants/3",
                json={
                    "name": "Kabir Verma",
                    "age": 29,
                    "weight_kg": 72.0,
                    "medical_flags": [],
                    "emergency_contact": "+919811112222",
                    "consent_given": False,
                },
            )
            assert p3.status_code == 200
            part3 = next(p for p in p3.json()["participants"] if p["slot_index"] == 3)
            assert part3["eligibility_status"] == "PENDING_REVIEW"

            # 3. Submit Participant #4 with heart_condition -> Health Alarm + sanitized public view
            p4 = await client.post(
                "/api/group-passport/gp_demo_ananya_1500/participants/4",
                json={
                    "name": "Suresh Verma",
                    "age": 52,
                    "weight_kg": 76.0,
                    "medical_flags": ["heart_condition"],
                    "emergency_contact": "+919811112222",
                    "consent_given": True,
                },
            )
            assert p4.status_code == 200
            part4 = next(p for p in p4.json()["participants"] if p["slot_index"] == 4)
            assert part4["eligibility_status"] in ("PENDING_REVIEW", "RESTRICTED")
            assert "heart_condition" not in part4["safety_reason"].lower()

            # 4. Submit Participant #5 underweight (25 kg) -> RESTRICTED
            p5 = await client.post(
                "/api/group-passport/gp_demo_ananya_1500/participants/5",
                json={
                    "name": "Child Guest",
                    "age": 15,
                    "weight_kg": 25.0,
                    "medical_flags": [],
                    "emergency_contact": "+919811112222",
                    "consent_given": True,
                },
            )
            assert p5.status_code == 200
            part5 = next(p for p in p5.json()["participants"] if p["slot_index"] == 5)
            assert part5["eligibility_status"] == "RESTRICTED"

            # 5. Capacity guard: cannot submit participant #6 when booking has 5 seats
            p6_err = await client.post(
                "/api/group-passport/gp_demo_ananya_1500/participants/6",
                json={"name": "Extra", "age": 22, "weight_kg": 60, "consent_given": True},
            )
            assert p6_err.status_code == 400

            # 6. River Safety Roster check-in lock & clear-review protection
            roster_resp = await client.get("/api/roster?slot_id=SLOT_RAFT_1500", headers=headers)
            assert roster_resp.status_code == 200
            roster = roster_resp.json()["participants"]
            assert len(roster) == 5

            riya = next(r for r in roster if r["slot_index"] == 2)
            child = next(r for r in roster if r["slot_index"] == 5)

            # Cleared participant can check in
            ci_ok = await client.post(f"/api/roster/{riya['participant_id']}/check-in", headers=headers)
            assert ci_ok.status_code == 200
            assert ci_ok.json()["check_in_status"] == "CHECKED_IN"

            # Restricted participant CANNOT be checked in or cleared
            ci_block = await client.post(f"/api/roster/{child['participant_id']}/check-in", headers=headers)
            assert ci_block.status_code == 403
            clr_block = await client.post(f"/api/roster/{child['participant_id']}/clear-review", headers=headers)
            assert clr_block.status_code == 403

            # 7. Voice -> WhatsApp handoff status query
            r_voice = await orchestrator.handle_message(
                operator_id="OP_GANGA_RAPIDS",
                session_id="SES_VOICE_GP",
                lead_id="LEAD_ANANYA",
                text="Is my booking ready for tomorrow?",
                channel="voice",
            )
            assert "group_passport_status" in r_voice["tools_used"]
            assert "Group Passport" in r_voice["reply"]

            # 8. Group size sync preserves existing participants (5 -> 4 -> 6)
            await orchestrator.handle_message(
                operator_id="OP_GANGA_RAPIDS",
                session_id="SES_WA_GP_1",
                lead_id="LEAD_ANANYA",
                text="Change group size to 4 people",
                channel="whatsapp",
            )
            await orchestrator.handle_message(
                operator_id="OP_GANGA_RAPIDS",
                session_id="SES_WA_GP_2",
                lead_id="LEAD_ANANYA",
                text="Make it 6 people",
                channel="whatsapp",
            )
            gp_after = await client.get("/api/group-passport/gp_demo_ananya_1500")
            assert gp_after.status_code == 200
            assert gp_after.json()["group_size"] == 6
            assert len(gp_after.json()["participants"]) == 6
            assert next(p for p in gp_after.json()["participants"] if p["slot_index"] == 2)["name"] == "Riya Verma"

            # 9. Expired passport returns 410 Gone
            await db.group_passports.update_one(
                {"passport_token": "gp_demo_ananya_1500"},
                {"$set": {"expires_at": datetime.now(timezone.utc) - timedelta(hours=1)}},
            )
            exp_resp = await client.get("/api/group-passport/gp_demo_ananya_1500")
            assert exp_resp.status_code == 410
    finally:
        await mongo.close()
