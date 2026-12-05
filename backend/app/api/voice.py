from fastapi import APIRouter, Depends

from app.core.config import get_settings
from app.core.security import verify_webhook_auth
from app.models.schemas import VoiceSessionRequest, VoiceWebhookRequest
from app.services.voice_service import voice_service

router = APIRouter(tags=["voice"])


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


@router.post("/api/webhooks/voice")
async def voice_webhook(
    body: VoiceWebhookRequest,
    auth: dict = Depends(verify_webhook_auth),
):
    return await voice_service.handle_webhook_event(
        event_id=body.event_id,
        event_type=body.event_type,
        call_id=body.call_id,
        operator_id=body.operator_id or auth.get("operator_id"),
        caller_phone=body.caller_phone,
        transcript=body.transcript,
        utterance=body.utterance,
        consent_given=body.consent_given,
        sequence_num=body.sequence_num,
    )
