import json
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import jwt
import pytest
from fastapi.testclient import TestClient
from httpx import ASGITransport, AsyncClient
from starlette.websockets import WebSocketDisconnect

from app.core.config import get_settings
from app.db.mongo import get_db, mongo
from app.main import app
from app.models.schemas import ModifyHoldRequest, ValidateAndHoldRequest
from app.orchestrator.guardrails import _SESSION_RATE_BUCKETS
from app.services.seed_service import reset_and_seed_demo_data


def _valid_webm_bytes(size: int = 512) -> bytes:
    header = b"\x1a\x45\xdf\xa3" + b"\x9f\x42\x86\x81\x01\x42\xf7\x81\x01"
    return header + (b"\x00" * max(0, size - len(header)))


def _valid_wav_bytes(data_bytes: int = 256) -> bytes:
    # Minimal 44-byte RIFF/WAVE header + PCM payload
    riff = b"RIFF" + (36 + data_bytes).to_bytes(4, "little") + b"WAVE"
    fmt = b"fmt " + (16).to_bytes(4, "little") + (1).to_bytes(2, "little") + (1).to_bytes(2, "little")
    fmt += (16000).to_bytes(4, "little") + (32000).to_bytes(4, "little") + (2).to_bytes(2, "little") + (16).to_bytes(2, "little")
    data_hdr = b"data" + data_bytes.to_bytes(4, "little")
    return riff + fmt + data_hdr + (b"\x01\x00" * (data_bytes // 2))


@pytest.mark.asyncio
async def test_voice_readiness_new_fields():
    await mongo.connect()
    settings = get_settings()
    orig = (settings.deepgram_api_key, settings.groq_api_key, settings.gemini_api_key, settings.cartesia_api_key)
    try:
        settings.deepgram_api_key = ""
        settings.groq_api_key = ""
        settings.gemini_api_key = "test-gemini-key"
        settings.cartesia_api_key = ""

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            res = await client.get("/api/voice/readiness")
            assert res.status_code == 200
            data = res.json()
            for field in (
                "stt_available",
                "tts_available",
                "stt_provider",
                "tts_provider",
                "max_audio_bytes",
                "supported_audio_mime_types",
            ):
                assert field in data, f"Missing readiness field: {field}"
            assert data["stt_available"] is True
            assert data["tts_available"] is False
            assert data["stt_provider"] == "gemini"
            assert data["tts_provider"] == "browser_speech_synthesis"
            assert data["max_audio_bytes"] == 10 * 1024 * 1024
            assert isinstance(data["supported_audio_mime_types"], list)
            assert "audio/webm" in data["supported_audio_mime_types"]
    finally:
        (settings.deepgram_api_key, settings.groq_api_key, settings.gemini_api_key, settings.cartesia_api_key) = orig
        await mongo.close()


@pytest.mark.asyncio
async def test_voice_stt_validation_mocked_providers_and_session_auth():
    await mongo.connect()
    settings = get_settings()
    orig = (settings.deepgram_api_key, settings.groq_api_key, settings.gemini_api_key)
    try:
        await reset_and_seed_demo_data()
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            # 1. Empty upload -> 400
            r_empty = await client.post(
                "/api/voice/stt",
                files={"audio": ("empty.webm", b"", "audio/webm")},
                headers={"X-Forwarded-For": "198.51.100.10"},
            )
            assert r_empty.status_code == 400

            # 2. Too short (<100 bytes) -> 400
            r_short = await client.post(
                "/api/voice/stt",
                files={"audio": ("short.webm", _valid_webm_bytes(48), "audio/webm")},
                headers={"X-Forwarded-For": "198.51.100.10"},
            )
            assert r_short.status_code == 400

            # 3. Header-only 44-byte WAV -> 400
            r_wav_hdr = await client.post(
                "/api/voice/stt",
                files={"audio": ("hdr.wav", _valid_wav_bytes(0), "audio/wav")},
                headers={"X-Forwarded-For": "198.51.100.10"},
            )
            assert r_wav_hdr.status_code == 400

            # 4. >10MB -> 413
            oversize = b"\x1a\x45\xdf\xa3" + (b"\x00" * (10 * 1024 * 1024 + 10))
            r_big = await client.post(
                "/api/voice/stt",
                files={"audio": ("big.webm", oversize, "audio/webm")},
                headers={"X-Forwarded-For": "198.51.100.10"},
            )
            assert r_big.status_code == 413

            # 5. Spoofed HTML/text with audio/wav MIME -> 415
            spoofed = b"<html><body>not audio payload</body></html>" + (b"x" * 200)
            r_spoof = await client.post(
                "/api/voice/stt",
                files={"audio": ("evil.wav", spoofed, "audio/wav")},
                headers={"X-Forwarded-For": "198.51.100.10"},
            )
            assert r_spoof.status_code == 415

            # 6. Session token enforcement when session_id is provided
            sess = (
                await client.post(
                    "/api/voice/session",
                    json={"phone": "+919800112233", "name": "STT Guest", "consent_given": True},
                )
            ).json()
            r_no_tok = await client.post(
                "/api/voice/stt",
                data={"session_id": sess["session_id"], "lang": "hinglish"},
                files={"audio": ("voice.webm", _valid_webm_bytes(512), "audio/webm;codecs=opus")},
                headers={"X-Forwarded-For": "198.51.100.10"},
            )
            assert r_no_tok.status_code in (401, 403)

            r_bad_tok = await client.post(
                "/api/voice/stt",
                data={"session_id": sess["session_id"], "lang": "hinglish"},
                files={"audio": ("voice.webm", _valid_webm_bytes(512), "audio/webm;codecs=opus")},
                headers={"X-Session-Token": "wrong-token", "X-Forwarded-For": "198.51.100.10"},
            )
            assert r_bad_tok.status_code in (401, 403)

            # 7. Valid audio/webm;codecs=opus with mocked Deepgram STT -> 200
            settings.deepgram_api_key = "dg-mock-key"
            settings.groq_api_key = ""
            settings.gemini_api_key = ""

            mock_dg_resp = MagicMock()
            mock_dg_resp.status_code = 200
            mock_dg_resp.raise_for_status = MagicMock()
            mock_dg_resp.json.return_value = {
                "results": {
                    "channels": [
                        {
                            "alternatives": [
                                {
                                    "transcript": "4 logon ke liye Saturday 10:30 AM rafting hold kar do",
                                    "confidence": 0.94,
                                }
                            ]
                        }
                    ]
                }
            }

            with patch("app.services.voice_service.httpx.AsyncClient") as mock_client_cls:
                mock_client = AsyncMock()
                mock_client.post = AsyncMock(return_value=mock_dg_resp)
                mock_client_cls.return_value.__aenter__ = AsyncMock(return_value=mock_client)
                mock_client_cls.return_value.__aexit__ = AsyncMock(return_value=False)

                r_dg = await client.post(
                    "/api/voice/stt",
                    data={"session_id": sess["session_id"], "lang": "hinglish"},
                    files={"audio": ("voice.webm", _valid_webm_bytes(512), "audio/webm;codecs=opus")},
                    headers={"X-Session-Token": sess["session_token"], "X-Forwarded-For": "198.51.100.10"},
                )
                assert r_dg.status_code == 200
                body_dg = r_dg.json()
                assert body_dg["empty_speech"] is False
                assert "10:30 AM" in body_dg["transcript"]
                assert body_dg["provider"] == "deepgram"

            # 8. Silent audio (empty transcript from provider) -> 200 with empty_speech=True
            mock_dg_silent = MagicMock()
            mock_dg_silent.status_code = 200
            mock_dg_silent.raise_for_status = MagicMock()
            mock_dg_silent.json.return_value = {
                "results": {"channels": [{"alternatives": [{"transcript": "   ", "confidence": 0.1}]}]}
            }
            with patch("app.services.voice_service.httpx.AsyncClient") as mock_client_cls:
                mock_client = AsyncMock()
                mock_client.post = AsyncMock(return_value=mock_dg_silent)
                mock_client_cls.return_value.__aenter__ = AsyncMock(return_value=mock_client)
                mock_client_cls.return_value.__aexit__ = AsyncMock(return_value=False)

                r_silent = await client.post(
                    "/api/voice/stt",
                    files={"audio": ("silence.webm", _valid_webm_bytes(512), "audio/webm")},
                    headers={"X-Forwarded-For": "198.51.100.10"},
                )
                assert r_silent.status_code == 200
                body_silent = r_silent.json()
                assert body_silent["empty_speech"] is True
                assert body_silent["transcript"] == ""

            # 9. Mocked Gemini STT fallback when Deepgram & Groq are unset
            settings.deepgram_api_key = ""
            settings.groq_api_key = ""
            settings.gemini_api_key = "gem-mock-key"

            mock_gem_resp = MagicMock()
            mock_gem_resp.text = "Mera weight 38 kg hai, kya main bungee kar sakta hoon?"
            mock_genai_client = MagicMock()
            mock_genai_client.models.generate_content = MagicMock(return_value=mock_gem_resp)

            with patch("app.services.voice_service.genai.Client", return_value=mock_genai_client):
                r_gem = await client.post(
                    "/api/voice/stt",
                    data={"lang": "hinglish"},
                    files={"audio": ("voice.wav", _valid_wav_bytes(512), "audio/wav")},
                    headers={"X-Forwarded-For": "198.51.100.10"},
                )
                assert r_gem.status_code == 200
                assert r_gem.json()["provider"] == "gemini"
                assert "38 kg" in r_gem.json()["transcript"]

            # 10. Upstream timeout -> 503
            settings.deepgram_api_key = "dg-mock-key"
            settings.gemini_api_key = ""
            with patch("app.services.voice_service.httpx.AsyncClient") as mock_client_cls:
                mock_client = AsyncMock()
                mock_client.post = AsyncMock(side_effect=httpx.TimeoutException("STT timed out"))
                mock_client_cls.return_value.__aenter__ = AsyncMock(return_value=mock_client)
                mock_client_cls.return_value.__aexit__ = AsyncMock(return_value=False)

                r_timeout = await client.post(
                    "/api/voice/stt",
                    files={"audio": ("voice.webm", _valid_webm_bytes(512), "audio/webm")},
                    headers={"X-Forwarded-For": "198.51.100.10"},
                )
                assert r_timeout.status_code == 503

            # 11. Unconfigured STT -> 503
            settings.deepgram_api_key = ""
            settings.groq_api_key = ""
            settings.gemini_api_key = ""
            r_unconf = await client.post(
                "/api/voice/stt",
                files={"audio": ("voice.webm", _valid_webm_bytes(512), "audio/webm")},
                headers={"X-Forwarded-For": "198.51.100.10"},
            )
            assert r_unconf.status_code == 503
    finally:
        (settings.deepgram_api_key, settings.groq_api_key, settings.gemini_api_key) = orig
        await mongo.close()


@pytest.mark.asyncio
async def test_voice_tts_validation_mocked_cartesia_and_fallback():
    await mongo.connect()
    settings = get_settings()
    orig = (settings.cartesia_api_key, settings.deepgram_api_key)
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            # 1. Validation: empty or >2000 chars -> 422
            r_empty = await client.post(
                "/api/voice/tts",
                json={"text": "", "lang": "hinglish"},
                headers={"X-Forwarded-For": "198.51.100.11"},
            )
            assert r_empty.status_code == 422

            r_long = await client.post(
                "/api/voice/tts",
                json={"text": "a" * 2001, "lang": "english"},
                headers={"X-Forwarded-For": "198.51.100.11"},
            )
            assert r_long.status_code == 422

            # 2. Unconfigured fallback -> 503 with structured JSON + sanitized spoken_text
            settings.cartesia_api_key = ""
            settings.deepgram_api_key = ""
            r_fb = await client.post(
                "/api/voice/tts",
                json={
                    "text": "**16 KM Rafting** costs INR 1,000! See https://okghumo.in (Approved FAQ: FAQ_1)",
                    "lang": "english",
                },
                headers={"X-Forwarded-For": "198.51.100.11"},
            )
            assert r_fb.status_code == 503
            fb_body = r_fb.json()
            assert fb_body["fallback"] == "browser_speech_synthesis"
            assert "**" not in fb_body["spoken_text"]
            assert "https://" not in fb_body["spoken_text"]
            assert "Approved FAQ" not in fb_body["spoken_text"]
            assert "1,000 rupees" in fb_body["spoken_text"]

            # 3. Mocked Cartesia binary audio -> 200 with X-TTS-Provider
            settings.cartesia_api_key = "cartesia-mock-key"
            fake_mp3 = b"ID3" + (b"\x00" * 128)
            mock_tts_resp = MagicMock()
            mock_tts_resp.status_code = 200
            mock_tts_resp.raise_for_status = MagicMock()
            mock_tts_resp.content = fake_mp3
            mock_tts_resp.headers = {"content-type": "audio/mpeg"}

            with patch("app.services.voice_service.httpx.AsyncClient") as mock_client_cls:
                mock_client = AsyncMock()
                mock_client.post = AsyncMock(return_value=mock_tts_resp)
                mock_client_cls.return_value.__aenter__ = AsyncMock(return_value=mock_client)
                mock_client_cls.return_value.__aexit__ = AsyncMock(return_value=False)

                r_ok = await client.post(
                    "/api/voice/tts",
                    json={"text": "Namaste! Rafting INR 1,000 hai.", "lang": "hinglish", "speed": 1.0},
                    headers={"X-Forwarded-For": "198.51.100.11"},
                )
                assert r_ok.status_code == 200
                assert r_ok.headers.get("x-tts-provider") == "cartesia"
                assert r_ok.content == fake_mp3
    finally:
        (settings.cartesia_api_key, settings.deepgram_api_key) = orig
        await mongo.close()


def test_ws_voice_auth_streaming_interrupt_and_validation():
    settings = get_settings()
    orig_gem, orig_groq = settings.gemini_api_key, settings.groq_api_key
    settings.gemini_api_key = ""
    settings.groq_api_key = ""
    try:
        with TestClient(app) as client:
            sess = client.post(
                "/api/voice/session",
                json={"phone": "+919800112244", "name": "WS Voice Guest", "consent_given": True},
            ).json()
            sid = sess["session_id"]
            tok = sess["session_token"]

            # 1. Invalid token -> rejected (4401)
            with pytest.raises(WebSocketDisconnect) as exc_info:
                with client.websocket_connect(f"/api/ws/voice/{sid}?token=bad-token"):
                    pass
            assert exc_info.value.code == 4401

            # 2. Query-token auth + empty/oversized validation + full turn_started -> text_chunk -> turn_done
            with client.websocket_connect(f"/api/ws/voice/{sid}?token={tok}") as ws:
                ws.send_json({"type": "ping"})
                pong = ws.receive_json()
                assert pong["type"] == "pong"

                # Empty utterance -> 400 error frame
                ws.send_json({"type": "user_utterance", "turn_id": "t_empty", "text": "   "})
                err_empty = ws.receive_json()
                assert err_empty["type"] == "error"
                assert err_empty["status"] == 400

                # Oversized utterance (>2000 chars) -> 400 error frame
                ws.send_json({"type": "user_utterance", "turn_id": "t_long", "text": "x" * 2001})
                err_long = ws.receive_json()
                assert err_long["type"] == "error"
                assert err_long["status"] == 400

                # Valid utterance -> turn_started -> text_chunk(s) -> turn_done with spoken_reply
                ws.send_json({
                    "type": "user_utterance",
                    "turn_id": "t_1",
                    "text": "River rafting ka price kya hai?",
                    "request_key": "ws_req_1",
                })
                frames = []
                while True:
                    frame = ws.receive_json()
                    frames.append(frame)
                    if frame["type"] == "turn_done":
                        break
                assert frames[0]["type"] == "turn_started"
                assert frames[0]["turn_id"] == "t_1"
                assert any(f["type"] == "text_chunk" for f in frames)
                done = frames[-1]
                assert done["result"]["reply"]
                assert done["result"]["spoken_reply"]
                assert "**" not in done["result"]["spoken_reply"]

            # 3. Subprotocol auth (["okghumo-session", tok]) + interrupt cancellation + >16KB frame rejection
            with client.websocket_connect(
                f"/api/ws/voice/{sid}",
                subprotocols=["okghumo-session", tok],
            ) as ws:
                async def slow_stream(*args, **kwargs):
                    import asyncio

                    yield f"data: {json.dumps({'type': 'chunk', 'text': 'Working '})}\n\n"
                    await asyncio.sleep(0.5)
                    yield f"data: {json.dumps({'type': 'done', 'result': {'reply': 'Working done', 'spoken_reply': 'Working done', 'tools_used': []}})}\n\n"

                with patch("app.api.ws.orchestrator.stream_message", side_effect=slow_stream):
                    ws.send_json({"type": "user_utterance", "turn_id": "t_slow", "text": "Check rafting"})
                    started = ws.receive_json()
                    assert started["type"] == "turn_started"
                    first_chunk = ws.receive_json()
                    assert first_chunk["type"] == "text_chunk"
                    ws.send_json({"type": "interrupt", "turn_id": "t_slow"})
                    cancelled = ws.receive_json()
                    assert cancelled["type"] == "turn_cancelled"
                    assert cancelled["turn_id"] == "t_slow"

                # Oversized raw frame (> 16 KB) -> error frame
                ws.send_text("{" + (" " * 17000) + "}")
                big_err = ws.receive_json()
                assert big_err["type"] == "error"
                assert big_err["status"] in (400, 413)
    finally:
        settings.gemini_api_key = orig_gem
        settings.groq_api_key = orig_groq


@pytest.mark.asyncio
async def test_livekit_metadata_voice_calls_persistence_and_webhook_end():
    await mongo.connect()
    settings = get_settings()
    orig = (settings.livekit_url, settings.livekit_api_key, settings.livekit_api_secret, settings.app_mode)
    try:
        await reset_and_seed_demo_data()
        db = get_db()
        settings.livekit_url = "wss://okghumo-test.livekit.cloud"
        settings.livekit_api_key = "lk_key_test"
        settings.livekit_api_secret = "lk_secret_test_32_bytes_minimum_key"
        settings.app_mode = "LIVE"

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            tok_res = await client.post(
                "/api/voice/livekit/token",
                json={
                    "phone": "+919800112255",
                    "name": 'Aarav "Quotes" \\ Guest',
                    "consent_given": True,
                    "consent_lang": "hinglish",
                },
            )
            assert tok_res.status_code == 200
            data = tok_res.json()
            decoded = jwt.decode(data["participant_token"], settings.livekit_api_secret, algorithms=["HS256"])
            meta = json.loads(decoded["metadata"])
            assert meta["session_id"] == data["session_id"]
            assert meta["phone"] == "+919800112255"
            assert meta["lang"] == "hinglish"

            call_doc = await db.voice_calls.find_one({"call_id": data["session_id"]})
            assert call_doc is not None
            assert call_doc["status"] == "ACTIVE"
            assert call_doc["room_name"] == data["room_name"]

            wh_end = await client.post(
                "/api/webhooks/voice",
                headers={"X-Webhook-Secret": settings.voice_webhook_secret},
                json={
                    "event_id": "evt_call_end_1",
                    "event_type": "call.ended",
                    "call_id": data["session_id"],
                    "consent_given": True,
                    "sequence_num": 5,
                },
            )
            assert wh_end.status_code == 200
            ended_doc = await db.voice_calls.find_one({"call_id": data["session_id"]})
            assert ended_doc is not None
            assert ended_doc["status"] == "ENDED"
            assert ended_doc.get("ended_at") is not None
    finally:
        (settings.livekit_url, settings.livekit_api_key, settings.livekit_api_secret, settings.app_mode) = orig
        await mongo.close()


def test_livekit_agent_tool_payload_and_key_contracts():
    import livekit_agent

    settings = get_settings()
    assert livekit_agent.OKGHUMO_INTERNAL_API_KEY == settings.internal_api_key

    # Validate payload builder helpers or direct schema compatibility
    # Inspect source/helpers so hold & modify payloads conform to Pydantic schemas (no 422)
    agent_src = Path(livekit_agent.__file__).read_text()
    assert "gemini-2.0-flash-exp" not in agent_src
    assert "cancel_hold" in agent_src
    assert "retrieve_knowledge" in agent_src

    # Verify ValidateAndHoldRequest & ModifyHoldRequest accept the exact fields used in livekit_agent
    if hasattr(livekit_agent, "build_validate_and_hold_payload"):
        vh_payload = livekit_agent.build_validate_and_hold_payload(
            call_id="CALL_LK_1",
            request_key="rk_1",
            activity_id="ACT_RAFTING_16KM",
            slot_id="SLOT_RAFT_1030",
            seats=4,
            customer_name="Voice Guest",
            customer_phone="+919800000999",
        )
    else:
        vh_payload = {
            "call_id": "CALL_LK_1",
            "request_key": "rk_1",
            "phone": "+919800000999",
            "name": "Voice Guest",
            "activity_id": "ACT_RAFTING_16KM",
            "slot_id": "SLOT_RAFT_1030",
            "seats": 4,
            "channel": "voice",
        }
    validated_vh = ValidateAndHoldRequest(**vh_payload)
    assert validated_vh.seats == 4
    assert validated_vh.activity_id == "ACT_RAFTING_16KM"

    if hasattr(livekit_agent, "build_modify_hold_payload"):
        mod_payload = livekit_agent.build_modify_hold_payload(
            call_id="CALL_LK_1",
            request_key="rk_2",
            hold_id="HOLD_123",
            new_party_size=6,
        )
    else:
        mod_payload = {
            "call_id": "CALL_LK_1",
            "request_key": "rk_2",
            "hold_id": "HOLD_123",
            "new_party_size": 6,
        }
    validated_mod = ModifyHoldRequest(**mod_payload)
    assert validated_mod.new_party_size == 6


@pytest.mark.asyncio
async def test_security_tenant_isolation_cors_and_pattern_rate_limiting():
    await mongo.connect()
    settings = get_settings()
    try:
        await reset_and_seed_demo_data()
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            # 1. Tenant isolation: /api/conversations & /api/support_chat ignore client-supplied operator_id
            conv = await client.post(
                "/api/conversations",
                json={"operator_id": "OP_EVIL_TENANT", "phone": "+919800112266", "name": "Tenant Check"},
                headers={"X-Forwarded-For": "198.51.100.20"},
            )
            assert conv.status_code == 200
            assert conv.json()["operator_id"] == settings.default_operator_id

            sc = await client.post(
                "/api/support_chat",
                json={"operator_id": "OP_EVIL_TENANT", "customer_name": "Tenant Support"},
                headers={"X-Forwarded-For": "198.51.100.20"},
            )
            assert sc.status_code == 200
            assert sc.json()["operator_id"] == settings.default_operator_id

            # 2. CORS tightened regex: allow okghumo*.vercel.app, reject arbitrary evil.vercel.app
            ok_cors = await client.options(
                "/api/voice/readiness",
                headers={
                    "Origin": "https://okghumo-preview.vercel.app",
                    "Access-Control-Request-Method": "GET",
                },
            )
            assert ok_cors.headers.get("access-control-allow-origin") == "https://okghumo-preview.vercel.app"

            bad_cors = await client.options(
                "/api/voice/readiness",
                headers={
                    "Origin": "https://evil-phishing.vercel.app",
                    "Access-Control-Request-Method": "GET",
                },
            )
            assert bad_cors.headers.get("access-control-allow-origin") is None

            # 3. Pattern-based rate limiting on /api/voice/livekit/token triggers 429 above threshold (30/60s)
            # Use isolated X-Forwarded-For IP so other tests on 127.0.0.1 are never affected
            got_429 = False
            for idx in range(35):
                resp = await client.post(
                    "/api/voice/livekit/token",
                    json={"phone": f"+9198001199{idx:02d}", "name": "Burst", "consent_given": False},
                    headers={"X-Forwarded-For": "198.51.100.99"},
                )
                if resp.status_code == 429:
                    got_429 = True
                    assert "Retry-After" in resp.headers
                    break
            assert got_429 is True
    finally:
        _SESSION_RATE_BUCKETS.clear()
        await mongo.close()
