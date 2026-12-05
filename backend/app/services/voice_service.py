from datetime import datetime, timezone
from typing import Any, Dict, Optional

from fastapi import HTTPException, status

from app.core.config import get_settings
from app.db.mongo import get_db
from app.orchestrator.receptionist import orchestrator
from app.services.session_service import session_service


CONSENT_PROMPTS = {
    "english": "This call may be recorded for booking accuracy and safety verification. Do you consent to continue?",
    "hinglish": "Booking accuracy aur safety verification ke liye yeh call record ho sakti hai. Kya aap continue karne ke liye consent dete hain?",
}


class VoiceService:
    def get_readiness(self) -> Dict[str, Any]:
        settings = get_settings()
        if settings.bolna_configured and settings.app_mode.upper() == "LIVE":
            mode = "LIVE"
        elif settings.app_mode.upper() == "SIMULATED":
            mode = "SIMULATED"
        else:
            mode = "NOT_CONFIGURED"

        return {
            "mode": mode,
            "bolna_configured": settings.bolna_configured,
            "app_mode": settings.app_mode,
            "consent_prompts": CONSENT_PROMPTS,
            "recorded_fallback_available": True,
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
