import struct
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from httpx import ASGITransport, AsyncClient

from app.core.config import Settings, get_settings
from app.db.mongo import mongo
from app.main import app
from app.orchestrator.receptionist import orchestrator
from app.services.language_service import (
    analyze_utterance_language,
    detect_explicit_language_request,
    normalize_hinglish_text,
)
from app.services.seed_service import reset_and_seed_demo_data
from app.services.voice_service import voice_service


def _make_wav_bytes(duration_bytes: int = 400) -> bytes:
    """Minimal valid RIFF/WAVE header + PCM silence for upload validation tests."""
    pcm = b"\x00\x01" * (duration_bytes // 2)
    header = (
        b"RIFF"
        + struct.pack("<I", 36 + len(pcm))
        + b"WAVEfmt "
        + struct.pack("<IHHIIHH", 16, 1, 1, 16000, 32000, 2, 16)
        + b"data"
        + struct.pack("<I", len(pcm))
    )
    return header + pcm


def test_zero_gemini_default_and_guardrail(monkeypatch):
    # Website config defaults allow Gemini when configured on deployment,
    # while explicit DISABLE_GEMINI=true blocks all Gemini usage.
    assert Settings.model_fields["disable_gemini"].default is False
    s_web = Settings.model_construct(gemini_api_key="fake-test-key-never-use", groq_api_key="", disable_gemini=False)
    assert s_web.llm_configured is True

    monkeypatch.setenv("DISABLE_GEMINI", "true")
    monkeypatch.setenv("GROQ_API_KEY", "")
    s = Settings(_env_file=None, gemini_api_key="fake-test-key-never-use")
    assert s.disable_gemini is True
    assert s.llm_configured is False

    with patch("app.services.voice_service.get_settings", return_value=s):
        readiness = voice_service.get_readiness()
        assert readiness["gemini_live_configured"] is False
        assert readiness["stt_provider"] != "gemini"


def test_language_detection_hinglish_and_explicit_switching():
    # Roman Hinglish & code-switching
    for sample in [
        "Mujhe website ke baare mein batao.",
        "Can you meri help kar sakte ho?",
        "I want to book an appointment kal subah.",
        "Mera account login nahi ho raha, please help.",
    ]:
        res = analyze_utterance_language(sample, selected_lang="auto", saved_lang="english")
        assert res["detected_language"] == "hinglish", sample
        assert res["code_switched"] is True, sample

    # Devanagari + English mixing
    dev_mix = analyze_utterance_language("मुझे website बनानी है।", selected_lang="auto", saved_lang="hinglish")
    assert dev_mix["detected_language"] == "hindi"
    assert dev_mix["script"] == "Mixed"
    assert dev_mix["code_switched"] is True
    assert dev_mix["tts_locale"] == "hi-IN"

    # Pure English
    eng = analyze_utterance_language("Hello, how are you?", selected_lang="auto", saved_lang="hinglish")
    assert eng["detected_language"] == "english"
    assert eng["code_switched"] is False
    assert eng["tts_locale"] == "en-US"

    # Explicit switch directives
    assert detect_explicit_language_request("Mujhe English mein answer do.") == "english"
    assert detect_explicit_language_request("Ab Hindi mein samjhao.") == "hindi"
    assert detect_explicit_language_request("Please Hinglish mein hi baat karo.") == "hinglish"

    # Neutral utterance keeps saved language preference
    neutral = analyze_utterance_language("ok 4", selected_lang="auto", saved_lang="hindi")
    assert neutral["response_language"] == "hindi"
    assert neutral["preferred_language"] == "hindi"

    # Manual selection overrides auto-detect unless explicit switch spoken
    manual = analyze_utterance_language("Hello, how are you?", selected_lang="hindi", saved_lang="english")
    assert manual["response_language"] == "hindi"
    assert manual["mode"] == "manual"

    # Hinglish normalization collapses STT word stutter while preserving numbers/units
    assert normalize_hinglish_text("mujhe mujhe 4 logon ke liye 45 kg rafting") == "mujhe 4 logon ke liye 45 kg rafting"


@pytest.mark.asyncio
async def test_voice_languages_stt_tts_and_zero_gemini_calls():
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        # Hard-fail if google.genai.Client is ever instantiated
        with patch("google.genai.Client", side_effect=AssertionError("GEMINI API CALL FORBIDDEN")):
            async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
                # 1. Language matrix endpoint
                lang_resp = await client.get("/api/voice/languages")
                assert lang_resp.status_code == 200
                langs = {x["id"]: x for x in lang_resp.json()["languages"]}
                assert langs["hinglish"]["status"] == "supported"
                assert langs["english"]["status"] == "supported"
                assert langs["hindi"]["status"] == "supported"
                assert langs["marathi"]["status"] == "unavailable"

                # 2. Empty / invalid audio rejected cleanly
                bad_resp = await client.post(
                    "/api/voice/stt",
                    files={"audio": ("empty.wav", b"RIFF\x00\x00\x00\x00WAVE", "audio/wav")},
                    data={"lang": "auto"},
                )
                assert bad_resp.status_code == 400

                # 3. Mocked non-Gemini Deepgram STT + Hinglish analysis
                mock_dg_resp = MagicMock()
                mock_dg_resp.raise_for_status = MagicMock()
                mock_dg_resp.json.return_value = {
                    "results": {
                        "channels": [{
                            "alternatives": [{
                                "transcript": "Mujhe kal subah rafting ke liye 4 seats chahiye",
                                "confidence": 0.94,
                            }]
                        }]
                    }
                }
                mock_client_inst = AsyncMock()
                mock_client_inst.post = AsyncMock(return_value=mock_dg_resp)
                mock_client_cm = AsyncMock()
                mock_client_cm.__aenter__ = AsyncMock(return_value=mock_client_inst)
                mock_client_cm.__aexit__ = AsyncMock(return_value=False)

                base = get_settings()
                s_dg = base.model_copy(update={"deepgram_api_key": "dg-test-key", "disable_gemini": True})
                with patch("app.services.voice_service.get_settings", return_value=s_dg), patch(
                    "app.services.voice_service.httpx.AsyncClient", return_value=mock_client_cm
                ):
                    stt_resp = await client.post(
                        "/api/voice/stt",
                        files={"audio": ("sample.wav", _make_wav_bytes(), "audio/wav")},
                        data={"lang": "auto"},
                    )
                    assert stt_resp.status_code == 200
                    stt_data = stt_resp.json()
                    assert stt_data["provider"] == "deepgram"
                    assert stt_data["detected_language"] == "hinglish"
                    assert stt_data["code_switched"] is True
                    assert stt_data["tts_locale"] == "en-IN"

                # 4. TTS fallback (503 browser_speech_synthesis) when no server TTS key configured
                tts_fallback = await client.post(
                    "/api/voice/tts",
                    json={"text": "Namaste! Sat 09:00 AM slot available hai.", "lang": "hinglish", "speed": 1.0},
                )
                assert tts_fallback.status_code == 503
                assert tts_fallback.json()["fallback"] == "browser_speech_synthesis"

                # 5. Mocked Cartesia TTS sends 'hi' for Hindi
                mock_cartesia_resp = MagicMock()
                mock_cartesia_resp.raise_for_status = MagicMock()
                mock_cartesia_resp.content = b"ID3-FAKE-MP3"
                mock_client_inst.post = AsyncMock(return_value=mock_cartesia_resp)
                s_cart = base.model_copy(update={"cartesia_api_key": "cart-test-key", "disable_gemini": True})
                with patch("app.services.voice_service.get_settings", return_value=s_cart), patch(
                    "app.services.voice_service.httpx.AsyncClient", return_value=mock_client_cm
                ):
                    tts_hi = await client.post(
                        "/api/voice/tts",
                        json={"text": "नमस्ते! कल सुबह का स्लॉट उपलब्ध है।", "lang": "hindi", "speed": 1.0},
                    )
                    assert tts_hi.status_code == 200
                    assert tts_hi.headers["X-TTS-Provider"] == "cartesia"
                    sent_json = mock_client_inst.post.call_args.kwargs["json"]
                    assert sent_json["language"] == "hi"
    finally:
        await mongo.close()


@pytest.mark.asyncio
async def test_multilingual_voice_conversation_switching_and_session_isolation():
    await mongo.connect()
    settings = get_settings()
    orig_disable_gemini = settings.disable_gemini
    settings.disable_gemini = True
    try:
        await reset_and_seed_demo_data()
        with patch("google.genai.Client", side_effect=AssertionError("GEMINI API CALL FORBIDDEN")):
            async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
                s1 = await client.post(
                    "/api/voice/session",
                    json={"phone": "+919811100001", "name": "Riya", "consent_given": True, "consent_lang": "hinglish"},
                )
                s2 = await client.post(
                    "/api/voice/session",
                    json={"phone": "+919811100002", "name": "Kabir", "consent_given": True, "consent_lang": "english"},
                )
                assert s1.status_code == 200 and s2.status_code == 200
                sess1, sess2 = s1.json(), s2.json()

                # Turn 1 (Hinglish)
                r1 = await orchestrator.handle_message(
                    session_id=sess1["session_id"],
                    lead_id=sess1["lead_id"],
                    text="Namaste, mujhe 4 logon ke liye rafting slot chahiye",
                    channel="voice",
                )
                assert r1["response_language"] == "hinglish"

                # Turn 2 (Explicit switch to English)
                r2 = await orchestrator.handle_message(
                    session_id=sess1["session_id"],
                    lead_id=sess1["lead_id"],
                    text="Mujhe English mein answer do, what is the price?",
                    channel="voice",
                )
                assert r2["response_language"] == "english"

                # Turn 3 (Explicit switch to Hindi)
                r3 = await orchestrator.handle_message(
                    session_id=sess1["session_id"],
                    lead_id=sess1["lead_id"],
                    text="Ab Hindi mein samjhao",
                    channel="voice",
                )
                assert r3["response_language"] == "hindi"

                # Session 2 stays isolated in English even though Session 1 switched to Hindi
                r_s2 = await orchestrator.handle_message(
                    session_id=sess2["session_id"],
                    lead_id=sess2["lead_id"],
                    text="Hello, what is the rafting price?",
                    channel="voice",
                )
                assert r_s2["response_language"] == "english"
    finally:
        settings.disable_gemini = orig_disable_gemini
        await mongo.close()
