import asyncio
import json
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Optional, Tuple

import httpx
import jwt
from fastapi import HTTPException, status

from app.core.config import get_settings
from app.core.logging import get_logger
from app.db.mongo import get_db
from app.orchestrator.guardrails import collapse_stt_stutter, sanitize_text_for_speech
from app.orchestrator.receptionist import orchestrator
from app.services.language_service import (
    analyze_utterance_language,
    get_language_config,
    list_languages,
    normalize_hinglish_text,
)
from app.services.session_service import session_service

_logger = get_logger("okghumo.voice_service")

SUPPORTED_AUDIO_MIME_TYPES = [
    "audio/webm",
    "audio/ogg",
    "audio/wav",
    "audio/mpeg",
    "audio/mp4",
]
ALLOWED_AUDIO_MIMES = {
    "audio/webm",
    "video/webm",
    "audio/ogg",
    "audio/wav",
    "audio/x-wav",
    "audio/wave",
    "audio/mpeg",
    "audio/mp3",
    "audio/mp4",
    "audio/x-m4a",
    "audio/aac",
    "audio/flac",
}

CONSENT_PROMPTS = {
    "english": "This call may be recorded for booking accuracy and safety verification. Do you consent to continue?",
    "hinglish": "Booking accuracy aur safety verification ke liye yeh call record ho sakti hai. Kya aap continue karne ke liye consent dete hain?",
    "hindi": "बुकिंग की सटीकता और सुरक्षा जांच के लिए यह कॉल रिकॉर्ड की जा सकती है। क्या आप जारी रखने की सहमति देते हैं?",
}


class VoiceService:
    def get_readiness(self) -> Dict[str, Any]:
        settings = get_settings()
        if settings.livekit_configured and settings.app_mode.upper() == "LIVE":
            mode = "LIVE"
        elif settings.app_mode.upper() == "SIMULATED":
            mode = "SIMULATED"
        else:
            mode = "NOT_CONFIGURED"

        deepgram_ok = bool(settings.deepgram_api_key.strip())
        cartesia_ok = bool(settings.cartesia_api_key.strip())
        groq_ok = bool(settings.groq_api_key.strip())
        gemini_ok = bool(settings.gemini_api_key.strip()) and not settings.disable_gemini

        if deepgram_ok:
            stt_provider = "deepgram"
        elif groq_ok:
            stt_provider = "groq"
        elif gemini_ok:
            stt_provider = "gemini"
        else:
            stt_provider = "none"

        if cartesia_ok:
            tts_provider = "cartesia"
        elif deepgram_ok:
            tts_provider = "deepgram"
        else:
            tts_provider = "browser_speech_synthesis"

        return {
            "mode": mode,
            "voice_provider": settings.voice_provider,
            "livekit_configured": settings.livekit_configured,
            "deepgram_configured": deepgram_ok,
            "cartesia_configured": cartesia_ok,
            "gemini_live_configured": gemini_ok,
            "stt_available": deepgram_ok or groq_ok or gemini_ok,
            "tts_available": cartesia_ok or deepgram_ok,
            "stt_provider": stt_provider,
            "tts_provider": tts_provider,
            "max_audio_bytes": settings.max_audio_upload_bytes,
            "supported_audio_mime_types": SUPPORTED_AUDIO_MIME_TYPES,
            "app_mode": settings.app_mode,
            "consent_prompts": CONSENT_PROMPTS,
            "supported_languages": [c["id"] for c in list_languages() if c["status"] == "supported"],
            "recorded_fallback_available": True,
        }

    @staticmethod
    def validate_audio_upload(data: bytes, content_type: Optional[str], max_bytes: int) -> str:
        base_mime = (content_type or "").split(";")[0].strip().lower()
        if len(data) > max_bytes:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail="Audio file exceeds 10 MB limit.",
            )
        if len(data) == 0 or len(data) < 100:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Audio recording is empty or too short.",
            )
        if data[:4] == b"RIFF" and data[8:12] == b"WAVE" and len(data) <= 44:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Audio recording is empty or too short.",
            )
        if base_mime not in ALLOWED_AUDIO_MIMES:
            raise HTTPException(
                status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
                detail="Unsupported or invalid audio format.",
            )
        valid_magic = False
        if base_mime in ("audio/webm", "video/webm"):
            valid_magic = data.startswith(b"\x1a\x45\xdf\xa3")
        elif base_mime == "audio/ogg":
            valid_magic = data.startswith(b"OggS")
        elif base_mime in ("audio/wav", "audio/x-wav", "audio/wave"):
            valid_magic = len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WAVE"
        elif base_mime in ("audio/mpeg", "audio/mp3"):
            valid_magic = data.startswith(b"ID3") or (len(data) >= 2 and data[0] == 0xFF and (data[1] & 0xE0) == 0xE0)
        elif base_mime in ("audio/mp4", "audio/x-m4a"):
            valid_magic = len(data) >= 8 and data[4:8] == b"ftyp"
        elif base_mime == "audio/flac":
            valid_magic = data.startswith(b"fLaC")
        elif base_mime == "audio/aac":
            valid_magic = (len(data) >= 2 and data[0] == 0xFF and data[1] in (0xF1, 0xF9)) or (
                len(data) >= 8 and data[4:8] == b"ftyp"
            )
        if not valid_magic:
            raise HTTPException(
                status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
                detail="Unsupported or invalid audio format.",
            )
        return base_mime

    async def transcribe_audio(
        self,
        *,
        data: bytes,
        content_type: Optional[str],
        filename: Optional[str] = None,
        lang: str = "hinglish",
    ) -> Dict[str, Any]:
        settings = get_settings()
        base_mime = self.validate_audio_upload(data, content_type, settings.max_audio_upload_bytes)
        norm_lang = (lang or "auto").strip().lower()
        if norm_lang not in ("auto", "hinglish", "english", "hindi"):
            norm_lang = "auto"

        t0 = time.perf_counter()
        timeout_s = float(settings.stt_timeout_seconds)
        deepgram_key = settings.deepgram_api_key.strip()
        groq_key = settings.groq_api_key.strip()
        gemini_key = "" if settings.disable_gemini else settings.gemini_api_key.strip()

        if not (deepgram_key or groq_key or gemini_key):
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Server speech recognition is unavailable; use browser speech input or text.",
            )

        transcript: Optional[str] = None
        confidence: Optional[float] = None
        provider_used: Optional[str] = None

        if deepgram_key:
            try:
                async with httpx.AsyncClient(timeout=timeout_s) as client:
                    resp = await client.post(
                        "https://api.deepgram.com/v1/listen",
                        params={"model": "nova-3", "smart_format": "true", "language": "multi"},
                        headers={"Authorization": f"Token {deepgram_key}", "Content-Type": base_mime},
                        content=data,
                    )
                    resp.raise_for_status()
                    alt = (((resp.json().get("results") or {}).get("channels") or [{}])[0].get("alternatives") or [{}])[0]
                    transcript = str(alt.get("transcript") or "")
                    conf_val = alt.get("confidence")
                    confidence = float(conf_val) if conf_val is not None else None
                    provider_used = "deepgram"
            except Exception as exc:
                _logger.warning("Deepgram STT failed: %s", type(exc).__name__)

        if provider_used is None and groq_key:
            try:
                ext = base_mime.split("/")[-1].replace("x-", "")
                upload_name = filename or f"voice.{ext}"
                groq_form = {"model": settings.groq_stt_model, "response_format": "json"}
                if norm_lang == "hindi":
                    groq_form["language"] = "hi"
                elif norm_lang == "english":
                    groq_form["language"] = "en"
                async with httpx.AsyncClient(timeout=timeout_s) as client:
                    resp = await client.post(
                        "https://api.groq.com/openai/v1/audio/transcriptions",
                        headers={"Authorization": f"Bearer {groq_key}"},
                        data=groq_form,
                        files={"file": (upload_name, data, base_mime)},
                    )
                    resp.raise_for_status()
                    transcript = str(resp.json().get("text") or "")
                    provider_used = "groq"
            except Exception as exc:
                _logger.warning("Groq STT failed: %s", type(exc).__name__)

        if provider_used is None and gemini_key and not settings.disable_gemini:
            try:
                from google import genai
                from google.genai import types

                gemini_mime = "audio/webm" if base_mime == "video/webm" else base_mime
                client = genai.Client(api_key=gemini_key, http_options=types.HttpOptions(api_version="v1beta"))
                prompt = (
                    "Transcribe this customer voice audio verbatim in its original script/language "
                    "(English, Hinglish, or Hindi). Return ONLY the spoken words, or an empty string if there is only silence or noise."
                )

                def _run_gemini_stt() -> str:
                    res = client.models.generate_content(
                        model=settings.gemini_model,
                        contents=[
                            prompt,
                            types.Part.from_bytes(data=data, mime_type=gemini_mime),
                        ],
                    )
                    return str(getattr(res, "text", None) or "").strip()

                transcript = await asyncio.wait_for(asyncio.to_thread(_run_gemini_stt), timeout=timeout_s)
                provider_used = "gemini"
            except Exception as exc:
                _logger.warning("Gemini STT failed: %s", type(exc).__name__)

        if provider_used is None or transcript is None:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Server speech recognition is unavailable; use browser speech input or text.",
            )

        clean_text = normalize_hinglish_text(transcript)
        duration_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        if not clean_text:
            return {
                "transcript": "",
                "empty_speech": True,
                "language": norm_lang,
                "detected_language": norm_lang,
                "language_confidence": 0.0,
                "code_switched": False,
                "tts_locale": get_language_config(norm_lang).get("tts_locale", "en-IN"),
                "provider": provider_used,
                "duration_ms": duration_ms,
                "confidence": confidence,
            }
        lang_meta = analyze_utterance_language(clean_text, selected_lang=lang, saved_lang="hinglish")
        return {
            "transcript": clean_text,
            "empty_speech": False,
            "language": lang_meta["response_language"],
            "detected_language": lang_meta["detected_language"],
            "language_confidence": lang_meta["confidence"],
            "code_switched": lang_meta["code_switched"],
            "script": lang_meta["script"],
            "tts_locale": lang_meta["tts_locale"],
            "provider": provider_used,
            "duration_ms": duration_ms,
            "confidence": confidence,
        }

    async def synthesize_speech(
        self,
        *,
        text: str,
        lang: str = "hinglish",
        speed: float = 1.0,
        voice_id: Optional[str] = None,
    ) -> Tuple[Optional[bytes], str, str, str]:
        """Returns (audio_bytes_or_none, media_type, provider, sanitized_spoken_text)."""
        settings = get_settings()
        spoken_text = sanitize_text_for_speech(text) or text.strip()
        timeout_s = float(settings.tts_timeout_seconds)
        cartesia_key = settings.cartesia_api_key.strip()
        deepgram_key = settings.deepgram_api_key.strip()

        if cartesia_key:
            try:
                async with httpx.AsyncClient(timeout=timeout_s) as client:
                    resp = await client.post(
                        "https://api.cartesia.ai/tts/bytes",
                        headers={
                            "X-API-Key": cartesia_key,
                            "Cartesia-Version": "2024-06-10",
                            "Content-Type": "application/json",
                        },
                        json={
                            "model_id": "sonic-2",
                            "transcript": spoken_text,
                            "voice": {"mode": "id", "id": voice_id or settings.cartesia_voice_id},
                            "output_format": {
                                "container": "mp3",
                                "bit_rate": 128000,
                                "sample_rate": 44100,
                            },
                            "language": get_language_config(lang).get("cartesia_lang") or "en",
                            "speed": speed,
                        },
                    )
                    resp.raise_for_status()
                    if resp.content:
                        return resp.content, "audio/mpeg", "cartesia", spoken_text
            except Exception as exc:
                _logger.warning("Cartesia TTS failed: %s", type(exc).__name__)

        if deepgram_key:
            try:
                async with httpx.AsyncClient(timeout=timeout_s) as client:
                    resp = await client.post(
                        "https://api.deepgram.com/v1/speak",
                        params={"model": "aura-asteria-en"},
                        headers={
                            "Authorization": f"Token {deepgram_key}",
                            "Content-Type": "application/json",
                        },
                        json={"text": spoken_text},
                    )
                    resp.raise_for_status()
                    if resp.content:
                        return resp.content, "audio/mpeg", "deepgram", spoken_text
            except Exception as exc:
                _logger.warning("Deepgram TTS failed: %s", type(exc).__name__)

        return None, "application/json", "browser_speech_synthesis", spoken_text

    async def create_livekit_room_token(
        self,
        *,
        operator_id: Optional[str] = None,
        phone: Optional[str] = None,
        name: Optional[str] = None,
        consent_given: bool,
        consent_lang: str = "hinglish",
    ) -> Dict[str, Any]:
        """Start a consent-gated voice session and mint a LiveKit participant JWT."""
        settings = get_settings()
        sess = await self.start_voice_session(
            operator_id=operator_id,
            phone=phone,
            name=name,
            consent_given=consent_given,
            consent_lang=consent_lang,
        )
        if not settings.livekit_configured:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="LiveKit is not configured. Set LIVEKIT_URL, LIVEKIT_API_KEY, and LIVEKIT_API_SECRET.",
            )

        import json

        now = datetime.now(timezone.utc)
        room_name = f"okghumo-{sess['session_id'].lower()}"
        identity = sess["lead_id"]
        db = get_db()
        lead_doc = await db.leads.find_one(
            {"operator_id": sess["operator_id"], "lead_id": sess["lead_id"]},
            {"phone": 1},
        )
        lead_phone = (lead_doc or {}).get("phone") or phone or ""
        await db.voice_calls.update_one(
            {"operator_id": sess["operator_id"], "call_id": sess["session_id"]},
            {
                "$set": {
                    "room_name": room_name,
                    "voice_provider": "LIVEKIT",
                    "phone": lead_phone,
                    "status": "ACTIVE",
                    "updated_at": now,
                }
            },
            upsert=True,
        )
        metadata_json = json.dumps({
            "session_id": sess["session_id"],
            "lead_id": sess["lead_id"],
            "phone": lead_phone,
            "lang": consent_lang,
        })
        payload = {
            "iss": settings.livekit_api_key.strip(),
            "sub": identity,
            "name": name or "OkGhumo Guest",
            "nbf": int(now.timestamp()),
            "exp": int((now + timedelta(hours=2)).timestamp()),
            "metadata": metadata_json,
            "video": {
                "roomJoin": True,
                "room": room_name,
                "canPublish": True,
                "canSubscribe": True,
                "canPublishData": True,
            },
        }
        participant_token = jwt.encode(
            payload,
            settings.livekit_api_secret.strip(),
            algorithm="HS256",
        )
        return {
            **sess,
            "voice_provider": "LIVEKIT",
            "livekit_url": settings.livekit_url.strip(),
            "room_name": room_name,
            "participant_identity": identity,
            "participant_token": participant_token,
        }

    async def start_voice_session(
        self,
        *,
        operator_id: Optional[str] = None,
        phone: Optional[str] = None,
        name: Optional[str] = None,
        consent_given: bool,
        consent_lang: str = "hinglish",
    ) -> Dict[str, Any]:
        if not consent_given:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Voice recording consent is required before starting a voice session.",
            )
        db = get_db()
        sess = await session_service.create_session(
            operator_id=operator_id,
            phone=phone,
            name=name,
            channel="voice",
        )
        now = datetime.now(timezone.utc)
        await db.customer_sessions.update_one(
            {"session_id": sess["session_id"]},
            {"$set": {"consent_voice_recorded": True, "consent_lang": consent_lang}},
        )
        await db.leads.update_one(
            {"operator_id": sess["operator_id"], "lead_id": sess["lead_id"]},
            {"$set": {"consent_voice_recorded": True, "consent_recorded_at": now}},
        )
        lead_doc = await db.leads.find_one(
            {"operator_id": sess["operator_id"], "lead_id": sess["lead_id"]},
            {"phone": 1},
        )
        lead_phone = (lead_doc or {}).get("phone") or phone or ""
        await db.voice_calls.update_one(
            {"operator_id": sess["operator_id"], "call_id": sess["session_id"]},
            {
                "$set": {
                    "operator_id": sess["operator_id"],
                    "call_id": sess["session_id"],
                    "lead_id": sess["lead_id"],
                    "phone": lead_phone,
                    "status": "ACTIVE",
                    "consent_given": True,
                    "consent_lang": consent_lang,
                    "updated_at": now,
                },
                "$setOnInsert": {
                    "created_at": now,
                    "started_at": now,
                    "turn_count": 0,
                },
            },
            upsert=True,
        )
        readiness = self.get_readiness()
        return {
            **sess,
            "consent_voice_recorded": True,
            "consent_lang": consent_lang,
            "voice_mode": readiness["mode"],
        }

    async def handle_webhook_event(
        self,
        *,
        event_id: str,
        event_type: str,
        call_id: str,
        operator_id: Optional[str] = None,
        caller_phone: Optional[str] = None,
        transcript: Optional[str] = None,
        utterance: Optional[str] = None,
        consent_given: Optional[bool] = None,
        sequence_num: int = 0,
    ) -> Dict[str, Any]:
        db = get_db()
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id
        now = datetime.now(timezone.utc)

        # Idempotency check
        existing = await db.voice_events.find_one({"operator_id": op_id, "call_id": call_id, "event_id": event_id})
        if existing:
            return {"status": "duplicate_ignored", "call_id": call_id, "event_id": event_id, "result": existing.get("result")}

        if consent_given is False:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Voice consent declined; call recording and AI turn processing halted.",
            )

        # Out-of-order check
        last_event = await db.voice_events.find_one(
            {"call_id": call_id},
            sort=[("sequence_num", -1)],
        )
        out_of_order = bool(last_event and sequence_num < int(last_event.get("sequence_num", 0)))

        # Ensure voice session exists for this call_id
        sess = await db.customer_sessions.find_one({"session_id": call_id})
        if not sess:
            created = await session_service.create_session(
                operator_id=op_id,
                phone=caller_phone or "+919800000101",
                name="Voice Caller",
                channel="voice",
            )
            # Rebind session_id to call_id for webhook continuity
            await db.customer_sessions.update_one(
                {"session_id": created["session_id"]},
                {"$set": {"session_id": call_id, "consent_voice_recorded": bool(consent_given if consent_given is not None else True)}},
            )
            sess = await db.customer_sessions.find_one({"session_id": call_id})

        result: Dict[str, Any] = {"event_type": event_type, "out_of_order": out_of_order}
        text_input = utterance or transcript
        if event_type in ("call.started", "call_started"):
            await db.voice_calls.update_one(
                {"operator_id": op_id, "call_id": call_id},
                {
                    "$set": {
                        "operator_id": op_id,
                        "call_id": call_id,
                        "lead_id": sess["lead_id"],
                        "phone": caller_phone or "",
                        "status": "ACTIVE",
                        "started_at": now,
                        "updated_at": now,
                    },
                    "$setOnInsert": {"created_at": now, "turn_count": 0},
                },
                upsert=True,
            )
        elif event_type in ("call.turn", "call_turn") and text_input and not out_of_order:
            orch_res = await orchestrator.handle_message(
                operator_id=op_id,
                session_id=call_id,
                lead_id=sess["lead_id"],
                text=text_input,
                channel="voice",
                request_key=event_id,
            )
            result["orchestrator"] = orch_res
            await db.voice_calls.update_one(
                {"operator_id": op_id, "call_id": call_id},
                {
                    "$set": {"updated_at": now, "status": "ACTIVE"},
                    "$inc": {"turn_count": 1},
                    "$setOnInsert": {
                        "operator_id": op_id,
                        "call_id": call_id,
                        "lead_id": sess["lead_id"],
                        "phone": caller_phone or "",
                        "created_at": now,
                        "started_at": now,
                    },
                },
                upsert=True,
            )
        elif event_type in ("call.ended", "call_ended", "call.interrupted", "call_interrupted"):
            final_status = "INTERRUPTED" if "interrupt" in event_type else "ENDED"
            await db.voice_calls.update_one(
                {"operator_id": op_id, "call_id": call_id},
                {
                    "$set": {
                        "status": final_status,
                        "ended_at": now,
                        "updated_at": now,
                    },
                    "$setOnInsert": {
                        "operator_id": op_id,
                        "call_id": call_id,
                        "lead_id": sess["lead_id"],
                        "phone": caller_phone or "",
                        "created_at": now,
                    },
                },
                upsert=True,
            )

        await db.voice_events.insert_one({
            "operator_id": op_id,
            "call_id": call_id,
            "event_id": event_id,
            "event_type": event_type,
            "sequence_num": sequence_num,
            "out_of_order": out_of_order,
            "result": result,
            "created_at": now,
        })
        return {"status": "processed", "call_id": call_id, "event_id": event_id, "result": result}


voice_service = VoiceService()
