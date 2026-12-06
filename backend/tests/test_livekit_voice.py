import py_compile
from pathlib import Path

import jwt
import pytest
from httpx import ASGITransport, AsyncClient

from app.core.config import get_settings
from app.db.mongo import mongo
from app.main import app
from app.services.seed_service import reset_and_seed_demo_data


@pytest.mark.asyncio
async def test_livekit_readiness_health_and_token_minting():
    await mongo.connect()
    settings = get_settings()
    orig = (
        settings.livekit_url,
        settings.livekit_api_key,
        settings.livekit_api_secret,
        settings.deepgram_api_key,
        settings.cartesia_api_key,
        settings.app_mode,
    )
    try:
        await reset_and_seed_demo_data()
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            # 1. Consent gate must reject when consent_given=False
            no_consent = await client.post(
                "/api/voice/livekit/token",
                json={"phone": "+919800007701", "name": "Asha", "consent_given": False},
            )
            assert no_consent.status_code == 403

            # 2. Missing LiveKit credentials returns 503
            settings.livekit_url = ""
            settings.livekit_api_key = ""
            settings.livekit_api_secret = ""
            unconfigured = await client.post(
                "/api/voice/livekit/token",
                json={"phone": "+919800007701", "name": "Asha", "consent_given": True},
            )
            assert unconfigured.status_code == 503

            # 3. Configured LiveKit + Deepgram + Cartesia reports LIVE readiness and mints valid JWT
            settings.livekit_url = "wss://okghumo-test.livekit.cloud"
            settings.livekit_api_key = "lk_key_test"
            settings.livekit_api_secret = "lk_secret_test_32_bytes_minimum_key"
            settings.deepgram_api_key = "dg_test"
            settings.cartesia_api_key = "ct_test"
            settings.app_mode = "LIVE"

            health = (await client.get("/api/health/ready")).json()
            assert health["voice_livekit"]["configured"] is True
            assert health["voice_livekit"]["mode"] == "LIVE"
            assert health["voice_livekit"]["deepgram_configured"] is True
            assert health["voice_livekit"]["cartesia_configured"] is True

            readiness = (await client.get("/api/voice/readiness")).json()
            assert readiness["mode"] == "LIVE"
            assert readiness["livekit_configured"] is True
            assert readiness["deepgram_configured"] is True
            assert readiness["cartesia_configured"] is True

            tok_res = await client.post(
                "/api/voice/livekit/token",
                json={
                    "phone": "+919800007702",
                    "name": "Vikram",
                    "consent_given": True,
                    "consent_lang": "hinglish",
                },
            )
            assert tok_res.status_code == 200
            data = tok_res.json()
            assert data["voice_provider"] == "LIVEKIT"
            assert data["livekit_url"] == "wss://okghumo-test.livekit.cloud"
            assert data["room_name"].startswith("okghumo-")

            decoded = jwt.decode(
                data["participant_token"],
                "lk_secret_test_32_bytes_minimum_key",
                algorithms=["HS256"],
            )
            assert decoded["iss"] == "lk_key_test"
            assert decoded["video"]["roomJoin"] is True
            assert decoded["video"]["room"] == data["room_name"]
            assert '"+919800007702"' in decoded["metadata"]

            # 3b. Out-of-domain transport queries in Hindi, English, and Hinglish must refuse politely without hallucinating
            sess = (await client.post("/api/conversations", json={"phone": "+919800007703", "name": "QA", "channel": "voice"})).json()
            hdrs = {"X-Session-Token": sess["session_token"]}
            for q in [
                "मुझे पुणे से मुंबई जाना है। कितना किराया पड़ेगा?",
                "Is bus ka exact fare kya hai aur kya seats guaranteed available hain?",
                "I need to book a bus from Pune to Mumbai.",
            ]:
                r = await client.post(f"/api/conversations/{sess['session_id']}/messages", json={"text": q}, headers=hdrs)
                assert r.status_code == 200
                body = r.json()
                assert "out_of_domain_guard" in body["tools_used"]
                assert "Ganga Rapids Adventure Co." in body["reply"]

        # 4. Verify livekit_agent.py syntax compiles cleanly and INTERNAL_API_KEY default aligns
        worker_path = Path(__file__).resolve().parents[1] / "livekit_agent.py"
        py_compile.compile(str(worker_path), doraise=True)
        import livekit_agent
        assert livekit_agent.OKGHUMO_INTERNAL_API_KEY == settings.internal_api_key

        # 5. Verify call_okghumo_tool handles backend HTTP errors gracefully without raising
        from unittest.mock import AsyncMock, MagicMock, patch
        mock_err = MagicMock()
        mock_err.status_code = 400
        mock_err.json.return_value = {"detail": "Insufficient seats"}
        with patch("livekit_agent.httpx.AsyncClient") as mock_cls:
            mc = AsyncMock()
            mc.post = AsyncMock(return_value=mock_err)
            mock_cls.return_value.__aenter__.return_value = mc
            res = await livekit_agent.call_okghumo_tool("/api/tools/modify-hold", {"hold_id": "H1", "new_seats": 9})
            assert res["ok"] is False
            assert res["status_code"] == 400
            assert "Insufficient seats" in res["error"]
    finally:
        (
            settings.livekit_url,
            settings.livekit_api_key,
            settings.livekit_api_secret,
            settings.deepgram_api_key,
            settings.cartesia_api_key,
            settings.app_mode,
        ) = orig
        await mongo.close()
