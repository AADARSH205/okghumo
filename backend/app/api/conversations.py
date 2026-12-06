from typing import Optional

from fastapi import APIRouter, Header
from fastapi.responses import StreamingResponse

from app.core.config import get_settings
from app.models.schemas import ConversationMessageRequest, CreateConversationRequest
from app.orchestrator.receptionist import orchestrator
from app.services.session_service import session_service
from app.services.timeline_service import timeline_service

router = APIRouter(prefix="/api/conversations", tags=["conversations"])


@router.post("")
async def create_conversation(body: CreateConversationRequest):
    # A public client must never choose the tenant/operator it writes data into.
    settings = get_settings()
    return await session_service.create_session(
        operator_id=settings.default_operator_id,
        phone=body.phone,
        name=body.name,
        channel=body.channel,
    )


@router.post("/{session_id}/messages")
async def post_message(
    session_id: str,
    body: ConversationMessageRequest,
    x_session_token: Optional[str] = Header(default=None, alias="X-Session-Token"),
):
    sess = await session_service.validate_session(session_id, x_session_token)
    return await orchestrator.handle_message(
        operator_id=sess["operator_id"],
        session_id=session_id,
        lead_id=sess["lead_id"],
        text=body.text,
        channel=sess.get("channel", "chat"),
        request_key=body.request_key,
    )


@router.post("/{session_id}/messages/stream")
async def stream_message(
    session_id: str,
    body: ConversationMessageRequest,
    x_session_token: Optional[str] = Header(default=None, alias="X-Session-Token"),
):
    sess = await session_service.validate_session(session_id, x_session_token)
    return StreamingResponse(
        orchestrator.stream_message(
            operator_id=sess["operator_id"],
            session_id=session_id,
            lead_id=sess["lead_id"],
            text=body.text,
            channel=sess.get("channel", "chat"),
            request_key=body.request_key,
        ),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.get("/{session_id}/timeline")
async def get_timeline(
    session_id: str,
    x_session_token: Optional[str] = Header(default=None, alias="X-Session-Token"),
):
    sess = await session_service.validate_session(session_id, x_session_token)
    events = await timeline_service.get_session_timeline(sess["operator_id"], session_id)
    return {"session_id": session_id, "lead_id": sess["lead_id"], "events": events}
