import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Optional

import httpx
import jwt
from fastapi import HTTPException, status

from app.core.config import get_settings
from app.core.logging import get_logger
from app.db.mongo import get_db
from app.orchestrator.receptionist import orchestrator
from app.services.session_service import session_service
from app.services.whatsapp_service import normalize_whatsapp_phone

logger = get_logger("okghumo.voice")

CONSENT_PROMPTS = {
    "english": "This call may be recorded for booking accuracy and safety verification. Do you consent to continue?",
    "hinglish": "Booking accuracy aur safety verification ke liye yeh call record ho sakti hai. Kya aap continue karne ke liye consent dete hain?",
}

_TERMINAL_CALL_STATUSES = {"completed", "failed", "no-answer", "busy", "canceled", "cancelled", "stopped"}


def _iso(val: Any) -> Any:
    if isinstance(val, datetime):
        return val.isoformat()
    return val


class VoiceService:
    def get_readiness(self) -> Dict[str, Any]:
        settings = get_settings()
        any_live_provider = settings.livekit_configured or settings.bolna_configured
        if any_live_provider and settings.app_mode.upper() == "LIVE":
            mode = "LIVE"
        elif settings.app_mode.upper() == "SIMULATED":
            mode = "SIMULATED"
        else:
            mode = "NOT_CONFIGURED"

        return {
            "mode": mode,
            "voice_provider": settings.voice_provider,
            "livekit_configured": settings.livekit_configured,
            "deepgram_configured": bool(settings.deepgram_api_key.strip()),
            "cartesia_configured": bool(settings.cartesia_api_key.strip()),
            "gemini_live_configured": bool(settings.gemini_api_key.strip()),
            "bolna_configured": settings.bolna_configured,
            "app_mode": settings.app_mode,
            "consent_prompts": CONSENT_PROMPTS,
            "recorded_fallback_available": True,
        }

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

        now = datetime.now(timezone.utc)
        room_name = f"okghumo-{sess['session_id'].lower()}"
        identity = sess["lead_id"]
        payload = {
            "iss": settings.livekit_api_key.strip(),
            "sub": identity,
            "name": name or "OkGhumo Guest",
            "nbf": int(now.timestamp()),
            "exp": int((now + timedelta(hours=2)).timestamp()),
            "metadata": f'{{"session_id":"{sess["session_id"]}","lang":"{consent_lang}"}}',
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
        readiness = self.get_readiness()
        return {
            **sess,
            "consent_voice_recorded": True,
            "consent_lang": consent_lang,
            "voice_mode": readiness["mode"],
        }

    async def initiate_bolna_call(
        self,
        *,
        operator_id: Optional[str] = None,
        phone: str,
        name: Optional[str] = None,
        consent_given: bool,
        consent_lang: str = "hinglish",
    ) -> Dict[str, Any]:
        if not consent_given:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Voice recording consent is required before initiating a Bolna call.",
            )
        norm_phone = normalize_whatsapp_phone(phone)
        if len("".join(ch for ch in norm_phone if ch.isdigit())) < 10:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid E.164 phone number is required.")

        sess = await self.start_voice_session(
            operator_id=operator_id,
            phone=norm_phone,
            name=name,
            consent_given=True,
            consent_lang=consent_lang,
        )
        db = get_db()
        settings = get_settings()
        op_id = sess["operator_id"]
        now = datetime.now(timezone.utc)
        call_id = f"CALL_{uuid.uuid4().hex[:10].upper()}"

        if not settings.bolna_configured:
            call_doc = {
                "operator_id": op_id,
                "call_id": call_id,
                "bolna_execution_id": None,
                "agent_id": None,
                "session_id": sess["session_id"],
                "lead_id": sess["lead_id"],
                "phone": norm_phone,
                "customer_name": name or "Voice Guest",
                "status": "SIMULATED_ONLY",
                "mode": "SIMULATED",
                "bolna_dispatched": False,
                "transcript": "",
                "recording_url": None,
                "error": "BOLNA_API_KEY / BOLNA_AGENT_ID not configured on this server.",
                "created_at": now,
                "updated_at": now,
            }
            await db.voice_calls.insert_one(call_doc)
            call_doc.pop("_id", None)
            call_doc["created_at"] = now.isoformat()
            call_doc["updated_at"] = now.isoformat()
            return call_doc

        base_url = settings.bolna_base_url.rstrip("/")
        payload: Dict[str, Any] = {
            "agent_id": settings.bolna_agent_id.strip(),
            "recipient_phone_number": norm_phone,
            "user_data": {
                "customer_name": name or "Explorer Guest",
                "operator_id": op_id,
                "session_id": sess["session_id"],
                "lead_id": sess["lead_id"],
                "call_id": call_id,
                "consent_lang": consent_lang,
            },
        }
        if settings.bolna_from_phone_number.strip():
            payload["from_phone_number"] = normalize_whatsapp_phone(settings.bolna_from_phone_number)
        headers = {
            "Authorization": f"Bearer {settings.bolna_api_key.strip()}",
            "Content-Type": "application/json",
        }

        last_err: Optional[str] = None
        resp_data: Optional[Dict[str, Any]] = None
        trial_limit_blocked = False
        for attempt in range(2):
            try:
                async with httpx.AsyncClient(timeout=10.0) as client:
                    resp = await client.post(f"{base_url}/call", json=payload, headers=headers)
                if resp.status_code in (200, 201, 202):
                    resp_data = resp.json() if resp.content else {}
                    break
                err_detail = ""
                try:
                    err_json = resp.json() if resp.content else {}
                    if isinstance(err_json, dict):
                        err_detail = str(
                            err_json.get("message")
                            or err_json.get("detail")
                            or err_json.get("error")
                            or ""
                        ).strip()
                except Exception:
                    err_detail = ""
                if not err_detail and getattr(resp, "text", ""):
                    err_detail = str(resp.text).strip()[:240]
                trial_limit = resp.status_code == 400 and bool(
                    err_detail and (
                        "trial account" in err_detail.lower()
                        or "verified phone" in err_detail.lower()
                        or "verified number" in err_detail.lower()
                    )
                )
                if trial_limit:
                    trial_limit_blocked = True
                    last_err = (
                        "Bolna Trial Limit: Trial accounts can only call verified phone numbers. "
                        "Verify this phone number in the Bolna dashboard or upgrade the Bolna plan."
                    )
                else:
                    last_err = (
                        f"Bolna API returned HTTP {resp.status_code}: {err_detail}"
                        if err_detail
                        else f"Bolna API returned HTTP {resp.status_code}"
                    )
                logger.warning(
                    "bolna_call_failed",
                    extra={
                        "status_code": resp.status_code,
                        "detail": err_detail or None,
                        "call_id": call_id,
                    },
                )
                if resp.status_code < 500:
                    break
            except Exception as exc:
                last_err = f"Bolna API request failed: {type(exc).__name__}"

        if resp_data is None:
            call_doc = {
                "operator_id": op_id,
                "call_id": call_id,
                "bolna_execution_id": None,
                "agent_id": settings.bolna_agent_id.strip(),
                "session_id": sess["session_id"],
                "lead_id": sess["lead_id"],
                "phone": norm_phone,
                "customer_name": name or "Voice Guest",
                "status": "TRIAL_LIMIT_BLOCKED" if trial_limit_blocked else "FAILED",
                "mode": "LIVE",
                "bolna_dispatched": False,
                "transcript": "",
                "recording_url": None,
                "error": last_err or "Bolna dispatch failed.",
                "created_at": now,
                "updated_at": now,
            }
            await db.voice_calls.insert_one(call_doc)
            if trial_limit_blocked:
                call_doc.pop("_id", None)
                call_doc["created_at"] = now.isoformat()
                call_doc["updated_at"] = now.isoformat()
                return call_doc
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=last_err or "Unable to initiate Bolna voice call.",
            )

        exec_id = resp_data.get("execution_id") or resp_data.get("call_id") or resp_data.get("id")
        call_status = str(resp_data.get("status") or "initiated").lower()
        call_doc = {
            "operator_id": op_id,
            "call_id": call_id,
            "bolna_execution_id": exec_id,
            "agent_id": settings.bolna_agent_id.strip(),
            "session_id": sess["session_id"],
            "lead_id": sess["lead_id"],
            "phone": norm_phone,
            "customer_name": name or "Voice Guest",
            "status": call_status,
            "mode": "LIVE",
            "bolna_dispatched": True,
            "transcript": "",
            "recording_url": None,
            "error": None,
            "created_at": now,
            "updated_at": now,
        }
        await db.voice_calls.insert_one(call_doc)
        call_doc.pop("_id", None)
        call_doc["created_at"] = now.isoformat()
        call_doc["updated_at"] = now.isoformat()
        return call_doc

    async def get_bolna_call_status(
        self,
        *,
        operator_id: Optional[str] = None,
        call_id: str,
    ) -> Dict[str, Any]:
        db = get_db()
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id
        doc = await db.voice_calls.find_one({"operator_id": op_id, "call_id": call_id}, {"_id": 0})
        if not doc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Voice call record not found.")

        exec_id = doc.get("bolna_execution_id")
        if settings.bolna_configured and exec_id and str(doc.get("status", "")).lower() not in _TERMINAL_CALL_STATUSES:
            try:
                base_url = settings.bolna_base_url.rstrip("/")
                async with httpx.AsyncClient(timeout=5.0) as client:
                    resp = await client.get(
                        f"{base_url}/executions/{exec_id}",
                        headers={"Authorization": f"Bearer {settings.bolna_api_key.strip()}"},
                    )
                if resp.status_code == 200:
                    data = resp.json()
                    new_status = str(data.get("status") or doc["status"]).lower()
                    transcript = data.get("transcript") or doc.get("transcript", "")
                    tele = data.get("telephony_data") or {}
                    rec_url = tele.get("recording_url") or doc.get("recording_url")
                    await db.voice_calls.update_one(
                        {"operator_id": op_id, "call_id": call_id},
                        {"$set": {"status": new_status, "transcript": transcript, "recording_url": rec_url, "updated_at": datetime.now(timezone.utc)}},
                    )
                    doc["status"] = new_status
                    doc["transcript"] = transcript
                    doc["recording_url"] = rec_url
            except Exception:
                pass

        for k in ("created_at", "updated_at"):
            doc[k] = _iso(doc.get(k))
        return doc

    async def handle_bolna_raw_webhook(
        self,
        *,
        payload: Dict[str, Any],
        operator_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Normalizes BOTH internal VoiceWebhookRequest AND official Bolna execution webhooks."""
        # Internal structured event format
        if "event_id" in payload and "call_id" in payload and "event_type" in payload:
            return await self.handle_webhook_event(
                event_id=str(payload["event_id"]),
                event_type=str(payload["event_type"]),
                call_id=str(payload["call_id"]),
                operator_id=payload.get("operator_id") or operator_id,
                caller_phone=payload.get("caller_phone"),
                transcript=payload.get("transcript"),
                utterance=payload.get("utterance"),
                consent_given=payload.get("consent_given"),
                sequence_num=int(payload.get("sequence_num", 0)),
            )

        # Official Bolna webhook format ({id / execution_id, status, user_number / recipient_phone_number, transcript, telephony_data, ...})
        db = get_db()
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id
        exec_id = str(payload.get("execution_id") or payload.get("id") or f"BOLNA_{uuid.uuid4().hex[:8].upper()}")
        bolna_status = str(payload.get("status") or "updated").lower()
        event_id = f"bolna_{exec_id}_{bolna_status}"

        telephony = payload.get("telephony_data") if isinstance(payload.get("telephony_data"), dict) else {}
        phone = payload.get("user_number") or payload.get("recipient_phone_number") or telephony.get("to_number") or "+919800000101"
        transcript = payload.get("transcript") or ""
        rec_url = telephony.get("recording_url") or payload.get("recording_url")

        user_data = payload.get("user_data") if isinstance(payload.get("user_data"), dict) else {}
        local_call_id = user_data.get("call_id")

        query = {"bolna_execution_id": exec_id} if not local_call_id else {"$or": [{"call_id": local_call_id}, {"bolna_execution_id": exec_id}]}
        call_rec = await db.voice_calls.find_one(query)
        target_call_id = call_rec["call_id"] if call_rec else exec_id

        if call_rec:
            await db.voice_calls.update_one(
                {"_id": call_rec["_id"]},
                {"$set": {"status": bolna_status, "transcript": transcript, "recording_url": rec_url, "updated_at": datetime.now(timezone.utc)}},
            )

        # Route final/active transcript into handle_webhook_event for idempotency & orchestrator sync
        ev_type = "call.turn" if (transcript and bolna_status in ("completed", "in-progress")) else f"bolna.{bolna_status}"
        return await self.handle_webhook_event(
            event_id=event_id,
            event_type=ev_type,
            call_id=target_call_id,
            operator_id=op_id,
            caller_phone=str(phone),
            transcript=str(transcript) if transcript else None,
            utterance=None,
            consent_given=True,
            sequence_num=1 if bolna_status == "completed" else 0,
        )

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
        existing = await db.voice_events.find_one({"call_id": call_id, "event_id": event_id})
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
        if event_type in ("call.turn", "call_turn") and text_input and not out_of_order:
            orch_res = await orchestrator.handle_message(
                operator_id=op_id,
                session_id=call_id,
                lead_id=sess["lead_id"],
                text=text_input,
                channel="voice",
                request_key=event_id,
            )
            result["orchestrator"] = orch_res

        await db.voice_events.insert_one({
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
