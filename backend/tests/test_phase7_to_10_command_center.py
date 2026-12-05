import pytest
from httpx import ASGITransport, AsyncClient

from app.core.config import get_settings
from app.db.mongo import mongo
from app.main import app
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
async def test_phase7_dashboard_state_and_customer_detail():
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            unauth = await client.get("/api/dashboard/state")
            assert unauth.status_code == 401

            headers = await _owner_headers(client)
            state = await client.get("/api/dashboard/state", headers=headers)
            assert state.status_code == 200
            data = state.json()
            assert len(data["metrics"]) == 7
            assert len(data["slots"]) == 7
            assert len(data["triage_items"]) >= 4

            cust = await client.get("/api/dashboard/customers/LEAD_MEERA", headers=headers)
            assert cust.status_code == 200
            c_data = cust.json()
            assert c_data["lead"]["name"] == "Meera Joshi"
            assert len(c_data["safety_screenings"]) >= 1
    finally:
        await mongo.close()


@pytest.mark.asyncio
async def test_phase8_voice_consent_and_webhook():
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        settings = get_settings()
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            rd = await client.get("/api/voice/readiness")
            assert rd.status_code == 200
            assert rd.json()["mode"] in ("SIMULATED", "LIVE", "NOT_CONFIGURED")

            # Consent gate enforced server-side
            no_consent = await client.post(
                "/api/voice/session",
                json={"phone": "+919800000101", "name": "Aarav", "consent_given": False, "consent_lang": "hinglish"},
            )
            assert no_consent.status_code == 403

            with_consent = await client.post(
                "/api/voice/session",
                json={"phone": "+919800000101", "name": "Aarav", "consent_given": True, "consent_lang": "hinglish"},
            )
            assert with_consent.status_code == 200
            assert with_consent.json()["consent_voice_recorded"] is True

            # Unauthenticated webhook rejected
            unauth_wh = await client.post(
                "/api/webhooks/voice",
                json={"event_id": "evt_1", "event_type": "call.turn", "call_id": "CALL_1", "utterance": "Hi"},
            )
            assert unauth_wh.status_code == 401

            # Authenticated webhook routes through shared orchestrator + idempotency
            wh_headers = {"X-Webhook-Secret": settings.voice_webhook_secret}
            wh1 = await client.post(
                "/api/webhooks/voice",
                headers=wh_headers,
                json={
                    "event_id": "evt_turn_1",
                    "event_type": "call.turn",
                    "call_id": "CALL_VOICE_1",
                    "caller_phone": "+919800000101",
                    "utterance": "Do you have rafting availability for 4 people?",
                    "consent_given": True,
                    "sequence_num": 1,
                },
            )
            assert wh1.status_code == 200
            assert wh1.json()["status"] == "processed"
            assert "availability" in wh1.json()["result"]["orchestrator"]["tools_used"]

            wh_dup = await client.post(
                "/api/webhooks/voice",
                headers=wh_headers,
                json={
                    "event_id": "evt_turn_1",
                    "event_type": "call.turn",
                    "call_id": "CALL_VOICE_1",
                    "sequence_num": 1,
                },
            )
            assert wh_dup.status_code == 200
            assert wh_dup.json()["status"] == "duplicate_ignored"
    finally:
        await mongo.close()


@pytest.mark.asyncio
async def test_t8_phase9_batch_cancellation_3pm_recovery():
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            headers = await _owner_headers(client)

            # 1. Dry-run preview does not mutate bookings
            prev = await client.post(
                "/api/reschedules/preview",
                headers=headers,
                json={"slot_id": "SLOT_RAFT_1500", "reason": "WEATHER / HIGH WATER"},
            )
            assert prev.status_code == 200
            p_data = prev.json()
            assert p_data["status"] == "PREVIEWED"
            assert len(p_data["plan"]) == 3  # 5 seats, 4 seats, 2 seats
            actions = {item["seats"]: item["action"] for item in p_data["plan"]}
            assert actions[5] == "MOVE_WHOLE_GROUP"
            assert actions[4] == "MOVE_WHOLE_GROUP"
            assert actions[2] == "NEEDS_OWNER_CALL"

            # Wrong confirmation phrase rejected
            bad_exec = await client.post(
                f"/api/reschedules/{p_data['job_id']}/execute",
                headers=headers,
                json={"confirmation_text": "WRONG", "preview_version": 1},
            )
            assert bad_exec.status_code == 400

            # Exact confirmation executes safely
            exec_res = await client.post(
                f"/api/reschedules/{p_data['job_id']}/execute",
                headers=headers,
                json={
                    "confirmation_text": p_data["exact_confirmation_phrase"],
                    "preview_version": p_data["preview_version"],
                },
            )
            assert exec_res.status_code == 200
            e_data = exec_res.json()
            assert e_data["status"] == "COMPLETED"
            outcomes = {r["seats"]: r["outcome"] for r in e_data["results"]}
            assert outcomes[5] == "RESCHEDULED"
            assert outcomes[4] == "RESCHEDULED"
            assert outcomes[2] == "NEEDS_OWNER_CALL"
    finally:
        await mongo.close()


@pytest.mark.asyncio
async def test_phase10_owner_tools_faq_dnc_and_claim_verifier():
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            headers = await _owner_headers(client)

            # Tool A: Approve knowledge gap -> repeat question retrieves approved FAQ
            app_resp = await client.post(
                "/api/knowledge-gaps/GAP_GOPRO_RENTAL/approve",
                headers=headers,
                json={"answer": "GoPro Hero 12 rentals are available at INR 600 per trip, and waterproof pouches are INR 100."},
            )
            assert app_resp.status_code == 200
            faq_id = app_resp.json()["faq"]["faq_id"]

            s_resp = await client.post(
                "/api/conversations",
                json={"phone": "+919800000108", "name": "Sneha Patel", "channel": "chat"},
            )
            sess = s_resp.json()
            q_resp = await client.post(
                f"/api/conversations/{sess['session_id']}/messages",
                headers={"X-Session-Token": sess["session_token"]},
                json={"text": "Do you provide GoPro rentals or waterproof phone pouches for rafting?"},
            )
            assert q_resp.status_code == 200
            assert "approved_faq" in q_resp.json()["tools_used"]
            assert faq_id in q_resp.json()["reply"]

            # Tool B: Simulated outbound outcome & DNC protection
            ok_out = await client.post(
                "/api/triage/TRG_MEERA_PREG/outbound-outcome",
                headers=headers,
                json={"outcome": "REACHED", "note": "Discussed Riverside Camp option."},
            )
            assert ok_out.status_code == 200
            assert ok_out.json()["is_simulated"] is True
            assert ok_out.json()["label"] == "SIMULATED"

            dnc_out = await client.post(
                "/api/triage/TRG_VIKRAM_DNC/outbound-outcome",
                headers=headers,
                json={"outcome": "REACHED", "note": "Should be blocked by DNC"},
            )
            assert dnc_out.status_code == 400
            assert "DNC" in dnc_out.json()["detail"]

            # Tool C: Claim Verifier — historical 10 AM hold remains VERIFIED even after expiry,
            # while overclaiming "Your booking is confirmed" on a hold is UNSUPPORTED
            claims = await client.get("/api/claims/verify", headers=headers)
            assert claims.status_code == 200
            c_map = {c["claim_id"]: c for c in claims.json()["claims"]}
            assert c_map["CLM_HIST_VALID_HOLD"]["verification_status"] == "VERIFIED"
            assert c_map["CLM_HIST_OVERCLAIM"]["verification_status"] == "UNSUPPORTED"
    finally:
        await mongo.close()
