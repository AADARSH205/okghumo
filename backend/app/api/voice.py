from typing import Any, Dict, Optional

from fastapi import APIRouter, Body, Depends
from pydantic import BaseModel, Field

from app.core.config import get_settings
from app.core.security import verify_webhook_auth
from app.models.schemas import VoiceSessionRequest
from app.services.voice_service import voice_service

router = APIRouter(tags=["voice"])


class BolnaCallRequest(BaseModel):
    phone: str = Field(..., min_length=7, max_length=25)
    name: Optional[str] = Field(default=None, max_length=120)
    consent_given: bool = False
    consent_lang: str = "hinglish"


@router.get("/api/voice/readiness")
async def voice_readiness():
    return voice_service.get_readiness()


@router.post("/api/voice/session")
async def create_voice_session(body: VoiceSessionRequest):
    # A browser must never choose the tenant/operator it writes data into.
    settings = get_settings()
    return await voice_service.start_voice_session(
        operator_id=settings.default_operator_id,
        phone=body.phone,
        name=body.name,
        consent_given=body.consent_given,
        consent_lang=body.consent_lang,
    )


@router.post("/api/voice/call")
async def initiate_bolna_call(body: BolnaCallRequest):
    """Initiate a real Bolna outbound AI voice call (or return SIMULATED_ONLY when unconfigured)."""
    settings = get_settings()
    return await voice_service.initiate_bolna_call(
        operator_id=settings.default_operator_id,
        phone=body.phone,
        name=body.name,
        consent_given=body.consent_given,
        consent_lang=body.consent_lang,
    )


@router.post("/api/voice/livekit/token")
async def create_livekit_token(body: VoiceSessionRequest):
    settings = get_settings()
    return await voice_service.create_livekit_room_token(
        operator_id=settings.default_operator_id,
        phone=body.phone,
        name=body.name,
        consent_given=body.consent_given,
        consent_lang=body.consent_lang,
    )


@router.get("/api/voice/calls/{call_id}")
async def get_bolna_call_status(call_id: str):
    settings = get_settings()
    return await voice_service.get_bolna_call_status(
        operator_id=settings.default_operator_id,
        call_id=call_id,
    )
@router.post("/api/webhooks/voice")
async def voice_webhook(
    payload: Dict[str, Any] = Body(...),
    auth: dict = Depends(verify_webhook_auth),
):
    return await voice_service.handle_bolna_raw_webhook(
        payload=payload,
        operator_id=auth.get("operator_id"),
    )
