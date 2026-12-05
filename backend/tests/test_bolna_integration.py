from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from httpx import ASGITransport, AsyncClient

from app.core.config import get_settings
from app.db.mongo import get_db, mongo
from app.main import app
from app.services.seed_service import reset_and_seed_demo_data


@pytest.mark.asyncio
async def test_bolna_call_lifecycle_consent_and_webhook():
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        db = get_db()
        settings = get_settings()

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            # 1. Consent required (403 without consent)
            no_consent = await client.post(
                "/api/voice/call",
                json={"phone": "+919800000103", "name": "Rohit", "consent_given": False},
            )
            assert no_consent.status_code == 403

            # 2. Unconfigured dev mode -> explicitly SIMULATED_ONLY (never fakes live Bolna call)
            sim_resp = await client.post(
                "/api/voice/call",
                json={"phone": "+919800000103", "name": "Rohit", "consent_given": True, "consent_lang": "hinglish"},
            )
            assert sim_resp.status_code == 200
            sim_data = sim_resp.json()
            assert sim_data["mode"] == "SIMULATED"
            assert sim_data["bolna_dispatched"] is False
            assert sim_data["status"] == "SIMULATED_ONLY"

            # 3. Configured LIVE mode -> verifies exact Bolna POST /call payload & GET /executions/{id}
            mock_post_resp = MagicMock()
            mock_post_resp.status_code = 200
            mock_post_resp.content = b'{"execution_id":"exec_bolna_123","status":"initiated"}'
            mock_post_resp.json.return_value = {"execution_id": "exec_bolna_123", "status": "initiated"}

            mock_get_resp = MagicMock()
            mock_get_resp.status_code = 200
            mock_get_resp.json.return_value = {
                "status": "completed",
                "transcript": "User: 16km rafting slot?\nAgent: We have 10:30 AM.",
                "telephony_data": {"recording_url": "https://cdn.bolna.ai/rec_123.mp3"},
            }

            with (
                patch.object(type(settings), "bolna_configured", new_callable=lambda: property(lambda self: True)),
                patch.object(settings, "bolna_api_key", "bn-test-secret-key"),
                patch.object(settings, "bolna_agent_id", "agent_okghumo_01"),
                patch("app.services.voice_service.httpx.AsyncClient") as mock_http_cls,
            ):
                mock_client = AsyncMock()
                mock_client.post = AsyncMock(return_value=mock_post_resp)
                mock_client.get = AsyncMock(return_value=mock_get_resp)
                mock_http_cls.return_value.__aenter__.return_value = mock_client

                live_resp = await client.post(
                    "/api/voice/call",
                    json={"phone": "+919800000103", "name": "Rohit", "consent_given": True},
                )
                assert live_resp.status_code == 200
                live = live_resp.json()
                assert live["bolna_dispatched"] is True
                assert live["bolna_execution_id"] == "exec_bolna_123"
                assert live["status"] == "initiated"

                # Verify Bolna API URL & auth header
                call_args = mock_client.post.call_args
                assert call_args.args[0].endswith("/call")
                assert call_args.kwargs["headers"]["Authorization"] == "Bearer bn-test-secret-key"
                assert call_args.kwargs["json"]["agent_id"] == "agent_okghumo_01"
                assert call_args.kwargs["json"]["recipient_phone_number"] == "+919800000103"

                # Status sync via GET /api/voice/calls/{call_id}
                st_resp = await client.get(f"/api/voice/calls/{live['call_id']}")
                assert st_resp.status_code == 200
                assert st_resp.json()["status"] == "completed"
                assert st_resp.json()["recording_url"] == "https://cdn.bolna.ai/rec_123.mp3"

            # 4. Official Bolna execution webhook with ?secret= auth
            wh_resp = await client.post(
                f"/api/webhooks/voice?secret={settings.bolna_webhook_secret}",
                json={
                    "id": "exec_bolna_123",
                    "agent_id": "agent_okghumo_01",
                    "status": "completed",
                    "user_number": "+919800000103",
                    "transcript": "Hi, check 16km rafting availability for 4 people on Saturday",
                    "telephony_data": {"recording_url": "https://cdn.bolna.ai/rec_123.mp3", "duration": 42},
                },
            )
            assert wh_resp.status_code == 200
            assert wh_resp.json()["status"] == "processed"
            saved_call = await db.voice_calls.find_one({"bolna_execution_id": "exec_bolna_123"})
            assert saved_call is not None
            assert saved_call["status"] == "completed"

            # 5. Bolna HTTP 400 error detail is surfaced (and optional from_phone_number is forwarded)
            mock_err_resp = MagicMock()
            mock_err_resp.status_code = 400
            mock_err_resp.content = b'{"message":"Trial accounts can only call verified numbers"}'
            mock_err_resp.text = '{"message":"Trial accounts can only call verified numbers"}'
            mock_err_resp.json.return_value = {"message": "Trial accounts can only call verified numbers"}

            with (
                patch.object(type(settings), "bolna_configured", new_callable=lambda: property(lambda self: True)),
                patch.object(settings, "bolna_api_key", "bn-test-secret-key"),
                patch.object(settings, "bolna_agent_id", "agent_okghumo_01"),
                patch.object(settings, "bolna_from_phone_number", "+918035737900"),
                patch("app.services.voice_service.httpx.AsyncClient") as mock_http_cls,
            ):
                mock_client = AsyncMock()
                mock_client.post = AsyncMock(return_value=mock_err_resp)
                mock_http_cls.return_value.__aenter__.return_value = mock_client

                err_resp = await client.post(
                    "/api/voice/call",
                    json={"phone": "+919800000103", "name": "Rohit", "consent_given": True},
                )
                assert err_resp.status_code == 200
                err_data = err_resp.json()
                assert err_data["status"] == "TRIAL_LIMIT_BLOCKED"
                assert err_data["bolna_dispatched"] is False
                assert "Bolna Trial Limit" in err_data["error"]
                assert "Trial accounts can only call verified phone numbers" in err_data["error"]
                assert mock_client.post.call_args.kwargs["json"]["from_phone_number"] == "+918035737900"
    finally:
        await mongo.close()
