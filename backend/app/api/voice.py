import json
from typing import Any, Dict, Optional

from fastapi import APIRouter, Body, Depends, File, Form, Header, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse, Response
from pymongo.errors import PyMongoError

from app.core.config import get_settings
from app.core.security import verify_webhook_auth
from app.models.schemas import VapiVoiceSessionRequest, VoiceSessionRequest, VoiceTTSRequest, VoiceWebhookRequest
from app.services.language_service import list_languages
from app.services.session_service import session_service
from app.services import vapi_service
from app.services.voice_service import voice_service

router = APIRouter(tags=["voice"])


@router.get("/api/voice/readiness")
async def voice_readiness():
    return {**voice_service.get_readiness(), "vapi_configured": get_settings().vapi_configured}


@router.get("/api/voice/languages")
async def voice_languages():
    return {"languages": list_languages()}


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


@router.post("/api/voice/vapi/session")
async def create_vapi_voice_session(body: VapiVoiceSessionRequest, request: Request):
    try:
        response = await vapi_service.start_call(body, request.headers.get("origin", ""))
    except PyMongoError:
        raise HTTPException(503, "Voice calling is temporarily unavailable. Please try again later.") from None
    return JSONResponse(response, headers={"Cache-Control": "no-store"})


@router.get("/api/voice/vapi/session/{session_id}")
async def get_voice_session(
    session_id: str,
    response: Response,
    x_session_token: Optional[str] = Header(default=None, alias="X-Session-Token"),
):
    response.headers["Cache-Control"] = "no-store"
    try:
        return await vapi_service.call_details(session_id, x_session_token)
    except PyMongoError:
        raise HTTPException(503, "The saved transcript is temporarily unavailable.") from None


@router.post("/api/voice/stt")
async def voice_stt(
    audio: UploadFile = File(...),
    lang: str = Form(default="hinglish"),
    session_id: Optional[str] = Form(default=None),
    x_session_token: Optional[str] = Header(default=None, alias="X-Session-Token"),
):
    settings = get_settings()
    if session_id and session_id.strip():
        await session_service.validate_session(session_id.strip(), x_session_token)
    data = await audio.read(settings.max_audio_upload_bytes + 1)
    return await voice_service.transcribe_audio(
        data=data,
        content_type=audio.content_type,
        filename=audio.filename,
        lang=lang,
    )


@router.post("/api/voice/tts")
async def voice_tts(body: VoiceTTSRequest):
    audio_bytes, media_type, provider, spoken_text = await voice_service.synthesize_speech(
        text=body.text,
        lang=body.lang,
        speed=body.speed,
        voice_id=body.voice_id,
    )
    if audio_bytes is None:
        return JSONResponse(
            status_code=503,
            content={
                "detail": "Server TTS unavailable",
                "fallback": "browser_speech_synthesis",
                "spoken_text": spoken_text,
            },
        )
    return Response(
        content=audio_bytes,
        media_type=media_type,
        headers={"X-TTS-Provider": provider},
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


@router.post("/api/webhooks/vapi")
async def vapi_voice_webhook(
    payload: Dict[str, Any] = Body(...),
    auth: dict = Depends(verify_webhook_auth),
):
    """Vapi AI Voice Assistant webhook adapter routing into the shared voice session & manifest orchestrator."""
    msg = payload.get("message") if isinstance(payload.get("message"), dict) else payload
    call_obj = msg.get("call") if isinstance(msg.get("call"), dict) else {}
    cust_obj = call_obj.get("customer") if isinstance(call_obj.get("customer"), dict) else {}
    call_id = str(call_obj.get("id") or msg.get("call_id") or "VAPI_CALL_DEFAULT")
    caller_phone = cust_obj.get("number") or msg.get("caller_phone")
    raw_type = str(msg.get("type") or msg.get("event_type") or "call.turn")
    if raw_type in ("status-update", "assistant-request"):
        event_type = "call.started"
    elif raw_type in ("end-of-call-report", "hang"):
        event_type = "call.ended"
    else:
        event_type = "call.turn"
    utterance = msg.get("transcript") or msg.get("utterance")
    event_id = str(msg.get("id") or payload.get("event_id") or f"vapi_{call_id}_{msg.get('sequence_num', 1)}")
    return await voice_service.handle_webhook_event(
        event_id=event_id,
        event_type=event_type,
        call_id=call_id,
        operator_id=auth.get("operator_id"),
        caller_phone=caller_phone,
        transcript=utterance,
        utterance=utterance,
        consent_given=msg.get("consent_given", True),
        sequence_num=int(msg.get("sequence_num") or 1),
    )


@router.post("/api/webhooks/vapi/browser")
async def vapi_webhook(request: Request):
    raw = bytearray()
    async for chunk in request.stream():
        if len(raw) + len(chunk) > 2 * 1024 * 1024:
            raise HTTPException(413, "Vapi webhook payload is too large.")
        raw.extend(chunk)
    vapi_service.verify_signature(bytes(raw), request.headers.get("x-timestamp", ""), request.headers.get("x-signature", ""))
    try:
        envelope = json.loads(raw)
    except ValueError as exc:
        raise HTTPException(422, "Invalid Vapi JSON.") from exc
    if not isinstance(envelope, dict) or not isinstance(envelope.get("message"), dict):
        raise HTTPException(422, "Vapi webhook message required.")
    try:
        return await vapi_service.handle_event(envelope["message"])
    except PyMongoError:
        raise HTTPException(503, "Voice callback storage is temporarily unavailable.") from None
