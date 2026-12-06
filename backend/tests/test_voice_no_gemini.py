import asyncio
import os
import struct
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import pytest
from httpx import ASGITransport, AsyncClient

from app.core.config import get_settings
from app.db.mongo import mongo
from app.main import app
from app.services.seed_service import reset_and_seed_demo_data


def _make_valid_wav(duration_bytes: int = 400) -> bytes:
    header = b"RIFF" + struct.pack("<I", 36 + duration_bytes) + b"WAVEfmt " + struct.pack("<IHHIIHH", 16, 1, 1, 16000, 32000, 2, 16) + b"data" + struct.pack("<I", duration_bytes)
    return header + (b"\x00\x01" * (duration_bytes // 2))


@pytest.fixture(autouse=True)
def _strict_no_gemini_guard(monkeypatch):
    """Block every Gemini credential, SDK entrypoint, and Gemini API endpoint during voice tests."""
    monkeypatch.setenv("OKGHUMO_DISABLE_GEMINI", "1")
    monkeypatch.setenv("GEMINI_API_KEY", "")
    monkeypatch.setenv("GOOGLE_API_KEY", "")

    settings = get_settings()
    orig_disable = settings.disable_gemini
    orig_key = settings.gemini_api_key
    orig_groq = settings.groq_api_key
    orig_dg = settings.deepgram_api_key
    orig_cart = settings.cartesia_api_key
    settings.disable_gemini = True
    settings.gemini_api_key = ""
    settings.groq_api_key = ""

    orig_async_post = httpx.AsyncClient.post
    orig_sync_post = httpx.post

    async def _guarded_async_post(self, url, *args, **kwargs):
        if "generativelanguage.googleapis.com" in str(url) or "aiplatform.googleapis.com" in str(url):
            raise AssertionError(f"FORBIDDEN: Gemini HTTP request attempted to {url}")
        return await orig_async_post(self, url, *args, **kwargs)

    def _guarded_sync_post(url, *args, **kwargs):
        if "generativelanguage.googleapis.com" in str(url) or "aiplatform.googleapis.com" in str(url):
            raise AssertionError(f"FORBIDDEN: Gemini sync HTTP request attempted to {url}")
        return orig_sync_post(url, *args, **kwargs)

    def _forbid_genai_client(*args, **kwargs):
        raise AssertionError("FORBIDDEN: google.genai.Client() was instantiated while Gemini is prohibited")

    monkeypatch.setattr(httpx.AsyncClient, "post", _guarded_async_post)
    monkeypatch.setattr(httpx, "post", _guarded_sync_post)
    monkeypatch.setattr("google.genai.Client", _forbid_genai_client)

    try:
        yield
    finally:
        settings.disable_gemini = orig_disable
        settings.gemini_api_key = orig_key
        settings.groq_api_key = orig_groq
        settings.deepgram_api_key = orig_dg
        settings.cartesia_api_key = orig_cart


@pytest.mark.asyncio
async def test_voice_readiness_and_stt_never_fall_back_to_gemini():
    settings = get_settings()
    # Even if a key is somehow present in settings, disable_gemini=True must block it completely
    settings.gemini_api_key = "should-never-be-used"
    settings.deepgram_api_key = ""
    settings.groq_api_key = ""

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        rd = await client.get("/api/voice/readiness")
        assert rd.status_code == 200
        body = rd.json()
        assert body["gemini_live_configured"] is False
        assert body["stt_provider"] == "none"

        wav_bytes = _make_valid_wav()
        stt_resp = await client.post(
            "/api/voice/stt",
            files={"audio": ("test.wav", wav_bytes, "audio/wav")},
            data={"lang": "hinglish"},
        )
        assert stt_resp.status_code == 503
        assert "unavailable" in stt_resp.json()["detail"].lower()


@pytest.mark.asyncio
async def test_voice_audio_validation_and_mocked_non_gemini_stt_tts():
    settings = get_settings()
    settings.deepgram_api_key = "mock-deepgram-token"
    settings.cartesia_api_key = "mock-cartesia-token"

    mock_dg_resp = MagicMock()
    mock_dg_resp.raise_for_status = MagicMock()
    mock_dg_resp.json.return_value = {
        "results": {
            "channels": [{"alternatives": [{"transcript": "rafting rafting price for Saturday", "confidence": 0.94}]}]
        }
    }

    mock_cart_resp = MagicMock()
    mock_cart_resp.raise_for_status = MagicMock()
    mock_cart_resp.content = b"ID3MOCKMP3AUDIO"

    orig_async_post = httpx.AsyncClient.post

    async def _mock_post(self, url, *args, **kwargs):
        s_url = str(url)
        if "generativelanguage.googleapis.com" in s_url or "aiplatform.googleapis.com" in s_url:
            raise AssertionError(f"FORBIDDEN: Gemini HTTP request attempted to {s_url}")
        if "api.deepgram.com" in s_url:
            return mock_dg_resp
        if "api.cartesia.ai" in s_url:
            return mock_cart_resp
        return await orig_async_post(self, url, *args, **kwargs)

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        # Invalid/short audio rejected
        short_resp = await client.post(
            "/api/voice/stt",
            files={"audio": ("short.wav", b"RIFF\x24\x00\x00\x00WAVE", "audio/wav")},
        )
        assert short_resp.status_code == 400

        # Unsupported MIME rejected
        bad_mime = await client.post(
            "/api/voice/stt",
            files={"audio": ("bad.txt", b"hello" * 40, "text/plain")},
        )
        assert bad_mime.status_code == 415

        with patch.object(httpx.AsyncClient, "post", new=_mock_post):
            stt_ok = await client.post(
                "/api/voice/stt",
                files={"audio": ("sample.wav", _make_valid_wav(), "audio/wav")},
                data={"lang": "hinglish"},
            )
            assert stt_ok.status_code == 200
            assert stt_ok.json()["provider"] == "deepgram"
            assert stt_ok.json()["transcript"] == "rafting price for Saturday"

            tts_ok = await client.post(
                "/api/voice/tts",
                json={"text": "Sat 10:30 AM par **4 seats** hold ho gayi hain.", "lang": "hinglish"},
            )
            assert tts_ok.status_code == 200
            assert tts_ok.headers.get("x-tts-provider") == "cartesia"
            assert tts_ok.content == b"ID3MOCKMP3AUDIO"


@pytest.mark.asyncio
async def test_voice_webhook_multiturn_hold_interruption_and_idempotency():
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        settings = get_settings()
        wh_headers = {"X-Webhook-Secret": settings.voice_webhook_secret}

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            # 1. Start call
            s_resp = await client.post(
                "/api/webhooks/voice",
                headers=wh_headers,
                json={"event_id": "ng_evt_1", "event_type": "call.started", "call_id": "CALL_NOGEM_1", "caller_phone": "+919877700001"},
            )
            assert s_resp.status_code == 200

            # 2. Hinglish booking turn
            t1 = await client.post(
                "/api/webhooks/voice",
                headers=wh_headers,
                json={
                    "event_id": "ng_evt_2",
                    "event_type": "call.turn",
                    "call_id": "CALL_NOGEM_1",
                    "caller_phone": "+919877700001",
                    "utterance": "4 logon ke liye Saturday 10:30 AM rafting hold kar do",
                    "consent_given": True,
                    "sequence_num": 1,
                },
            )
            assert t1.status_code == 200
            t1_body = t1.json()
            hold_id = ((t1_body.get("result") or {}).get("orchestrator") or {}).get("action_result", {}).get("hold", {}).get("hold_id", "")
            assert hold_id.startswith("HOLD_")

            # 3. Duplicate event_id is idempotent
            dup = await client.post(
                "/api/webhooks/voice",
                headers=wh_headers,
                json={
                    "event_id": "ng_evt_2",
                    "event_type": "call.turn",
                    "call_id": "CALL_NOGEM_1",
                    "caller_phone": "+919877700001",
                    "utterance": "4 logon ke liye Saturday 10:30 AM rafting hold kar do",
                    "consent_given": True,
                    "sequence_num": 1,
                },
            )
            assert dup.status_code == 200
            assert dup.json().get("status") == "duplicate_ignored"

            # 4. Interruption event handled cleanly
            intr = await client.post(
                "/api/webhooks/voice",
                headers=wh_headers,
                json={"event_id": "ng_evt_3", "event_type": "call.interrupted", "call_id": "CALL_NOGEM_1", "sequence_num": 2},
            )
            assert intr.status_code == 200
    finally:
        await mongo.close()


def test_livekit_agent_respects_disable_gemini_env(monkeypatch):
    import importlib
    import livekit_agent

    monkeypatch.setenv("OKGHUMO_DISABLE_GEMINI", "1")
    monkeypatch.setenv("USE_GEMINI_LIVE", "1")
    monkeypatch.setenv("LIVEKIT_URL", "wss://example.livekit.cloud")
    monkeypatch.setenv("LIVEKIT_API_KEY", "lk_key")
    monkeypatch.setenv("LIVEKIT_API_SECRET", "lk_secret")
    monkeypatch.setenv("DEEPGRAM_API_KEY", "")
    monkeypatch.setenv("CARTESIA_API_KEY", "")

    reloaded = importlib.reload(livekit_agent)
    assert reloaded.DISABLE_GEMINI is True
    assert reloaded.USE_GEMINI_LIVE is False
    with pytest.raises(RuntimeError, match="DEEPGRAM_API_KEY"):
        reloaded.validate_worker_env()


@pytest.mark.asyncio
async def test_voice_concurrent_15_callers_without_gemini():
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        settings = get_settings()
        wh_headers = {"X-Webhook-Secret": settings.voice_webhook_secret}

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            async def _caller(idx: int) -> int:
                resp = await client.post(
                    "/api/webhooks/voice",
                    headers=wh_headers,
                    json={
                        "event_id": f"conc_evt_{idx}",
                        "event_type": "call.turn",
                        "call_id": f"CALL_CONC_{idx}",
                        "caller_phone": f"+9198666{idx:05d}",
                        "utterance": "What is the price of 16km rafting?",
                        "consent_given": True,
                        "sequence_num": 1,
                    },
                )
                return resp.status_code

            statuses = await asyncio.gather(*[_caller(i) for i in range(15)])
            assert all(s == 200 for s in statuses), f"Non-200 statuses: {statuses}"
    finally:
        await mongo.close()
