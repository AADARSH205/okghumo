import hmac
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, Optional

from fastapi import HTTPException, status

from app.core.config import get_settings
from app.core.security import generate_session_token, hash_token
from app.db.mongo import get_db


def normalize_customer_phone(raw: Optional[str]) -> str:
    s = (raw or "").strip()
    if s.lower().startswith("whatsapp:"):
        s = s[9:].strip()
    digits = "".join(ch for ch in s if ch.isdigit())
    if len(digits) < 7:
        return s
    if len(digits) == 10:
        return f"+91{digits}"
    if len(digits) == 12 and digits.startswith("91"):
        return f"+{digits}"
    return f"+{digits}"


class SessionService:
    async def create_session(
        self,
        *,
        operator_id: Optional[str] = None,
        phone: Optional[str] = None,
        name: Optional[str] = None,
        channel: str = "chat",
    ) -> Dict[str, Any]:
        db = get_db()
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id
        now = datetime.now(timezone.utc)

        norm = normalize_customer_phone(phone)
        clean_phone = norm or f"+9199{uuid.uuid4().hex[:8]}"
        lead = await db.leads.find_one({"operator_id": op_id, "phone": clean_phone})
        if not lead:
            lead_id = f"LEAD_{uuid.uuid4().hex[:8].upper()}"
            lead = {
                "operator_id": op_id,
                "lead_id": lead_id,
                "phone": clean_phone,
                "name": name or "Guest",
                "preferred_lang": "hinglish",
                "do_not_call": False,
                "consent_voice_recorded": False,
                "consent_recorded_at": None,
                "rolling_profile": f"New guest {name or 'Guest'}.",
                "active_intent": {},
                "latest_summaries": [],
                "pending_followups": [],
                "is_synthetic": True,
                "created_at": now,
                "updated_at": now,
            }
            await db.leads.insert_one(lead)

        session_id = f"SES_{uuid.uuid4().hex[:12].upper()}"
        token = generate_session_token()
        token_hash = hash_token(token)

        await db.customer_sessions.insert_one({
            "operator_id": op_id,
            "session_id": session_id,
            "lead_id": lead["lead_id"],
            "token_hash": token_hash,
            "channel": channel,
            "consent_voice_recorded": bool(lead.get("consent_voice_recorded", False)),
            "consent_lang": lead.get("preferred_lang", "hinglish"),
            "created_at": now,
            "last_active_at": now,
        })

        return {
            "session_id": session_id,
            "session_token": token,
            "lead_id": lead["lead_id"],
            "operator_id": op_id,
            "customer_name": lead.get("name", "Guest"),
            "channel": channel,
        }

    async def validate_session(self, session_id: str, session_token: Optional[str]) -> Dict[str, Any]:
        if not session_token:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Customer session token required.",
            )
        db = get_db()
        token_hash = hash_token(session_token)
        sess = await db.customer_sessions.find_one({"session_id": session_id})
        if not sess:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Customer session not found.",
            )
        if not hmac.compare_digest(sess.get("token_hash", ""), token_hash):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Session token does not match this customer session.",
            )
        await db.customer_sessions.update_one(
            {"session_id": session_id},
            {"$set": {"last_active_at": datetime.now(timezone.utc)}},
        )
        return sess


session_service = SessionService()
