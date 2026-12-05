from typing import Optional
from pydantic import BaseModel, Field

from fastapi import APIRouter, Depends, Header, HTTPException, Query, status
from fastapi.responses import StreamingResponse

from app.core.logging import get_logger
from app.core.security import require_owner
from app.orchestrator.receptionist import orchestrator
from app.services.support_chat_service import support_chat_service

_logger = get_logger("okghumo.support_chat_api")
router = APIRouter(tags=["support_chat"])


class SupportChatInitRequest(BaseModel):
    chat_id: Optional[str] = None
    chat_token: Optional[str] = None
    customer_name: str = Field(default="Explorer Guest", max_length=100)
    customer_phone: Optional[str] = Field(default=None, max_length=32)
    customer_email: Optional[str] = Field(default=None, max_length=120)
    operator_id: Optional[str] = None


class SupportChatMessageIn(BaseModel):
    content: str = Field(min_length=1, max_length=2000)
    client_msg_id: Optional[str] = Field(default=None, max_length=80)


class AdminChatReplyIn(BaseModel):
    content: str = Field(min_length=1, max_length=2000)
    pause_ai: bool = False


class AdminAutopilotToggleIn(BaseModel):
    ai_autopilot: bool


@router.post("/api/support_chat")
async def init_or_resume_support_chat(body: SupportChatInitRequest):
    return await support_chat_service.create_or_resume_chat(
        operator_id=body.operator_id,
        chat_id=body.chat_id,
        chat_token=body.chat_token,
        customer_name=body.customer_name,
        customer_phone=body.customer_phone,
        customer_email=body.customer_email,
    )


@router.get("/api/support_chat/{chat_id}")
async def get_support_chat(
    chat_id: str,
    x_chat_token: Optional[str] = Header(default=None, alias="X-Chat-Token"),
):
    chat = await support_chat_service.verify_user_chat(chat_id, x_chat_token)
    messages = await support_chat_service.get_chat_messages(chat["operator_id"], chat_id, limit=100)
    return {
        "id": chat_id,
        "lead_id": chat["lead_id"],
        "session_id": chat["session_id"],
        "customer_name": chat.get("customer_name", "Explorer Guest"),
        "customer_phone": chat.get("customer_phone", ""),
        "ai_autopilot": bool(chat.get("ai_autopilot", True)),
        "archived": chat.get("archived_at") is not None,
        "messages": messages,
    }


@router.post("/api/support_chat/{chat_id}/messages")
async def post_support_message(
    chat_id: str,
    body: SupportChatMessageIn,
    x_chat_token: Optional[str] = Header(default=None, alias="X-Chat-Token"),
):
    return await support_chat_service.send_user_message(
        chat_id=chat_id,
        chat_token=x_chat_token,
        content=body.content,
        client_msg_id=body.client_msg_id,
    )


@router.post("/api/support_chat/{chat_id}/messages/stream")
async def stream_support_message(
    chat_id: str,
    body: SupportChatMessageIn,
    x_chat_token: Optional[str] = Header(default=None, alias="X-Chat-Token"),
):
    import json
    import uuid
    from datetime import datetime, timezone
    from app.db.mongo import get_db
    from app.services.support_chat_service import _serialize_message

    chat = await support_chat_service.verify_user_chat(chat_id, x_chat_token)
    db = get_db()
    op_id = chat["operator_id"]
    text = (body.content or "").strip()
    if not text:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Message content cannot be empty.")
    now = datetime.now(timezone.utc)

    if body.client_msg_id:
        existing_msg = await db.support_messages.find_one(
            {"operator_id": op_id, "chat_id": chat_id, "client_msg_id": body.client_msg_id}
        )
        if existing_msg:
            async def _dedup_stream():
                yield f"data: {json.dumps({'type': 'done', 'result': {'reply': '', 'tools_used': [], 'deduplicated': True, 'user_message_id': existing_msg['message_id']}})}\n\n"
            return StreamingResponse(_dedup_stream(), media_type="text/event-stream")

    user_msg_id = f"SMSG_{uuid.uuid4().hex[:12].upper()}"
    user_doc = {
        "operator_id": op_id,
        "message_id": user_msg_id,
        "chat_id": chat_id,
        "client_msg_id": body.client_msg_id or f"c_{uuid.uuid4().hex[:10]}",
        "content": text,
        "sender_type": "user",
        "tools_used": [],
        "hold_info": None,
        "read_at": None,
        "created_at": now,
        "updated_at": now,
    }
    await db.support_messages.insert_one(user_doc)
    await db.support_chats.update_one(
        {"_id": chat["_id"]},
        {"$set": {"last_message_at": now, "archived_at": None, "updated_at": now}},
    )
    await support_chat_service._broadcast_chat_event(op_id, chat_id, _serialize_message(user_doc), chat)

    wants_human = any(
        phrase in text.lower()
        for phrase in ("talk to human", "human agent", "live agent", "speak to owner", "call me")
    )

    async def _persisted_stream():
        if wants_human:
            handoff_text = (
                "I have alerted our live Base Camp operator in the Saturday Command Center! "
                "An admin can reply right here in real time, or you can tap WhatsApp (+91 85118 38237) for instant call/chat."
            )
            reply_now = datetime.now(timezone.utc)
            asst_id = f"SMSG_{uuid.uuid4().hex[:12].upper()}"
            asst_doc = {
                "operator_id": op_id,
                "message_id": asst_id,
                "chat_id": chat_id,
                "client_msg_id": f"ai_{uuid.uuid4().hex[:10]}",
                "reply_to_client_msg_id": user_doc["client_msg_id"],
                "content": handoff_text,
                "sender_type": "assistant",
                "tools_used": ["human_handoff"],
                "hold_info": None,
                "read_at": None,
                "created_at": reply_now,
                "updated_at": reply_now,
            }
            await db.support_messages.insert_one(asst_doc)
            await db.support_chats.update_one(
                {"_id": chat["_id"]},
                {"$set": {"last_message_at": reply_now, "updated_at": reply_now}},
            )
            await support_chat_service._broadcast_chat_event(op_id, chat_id, _serialize_message(asst_doc), chat)
            yield f"data: {json.dumps({'type': 'chunk', 'text': handoff_text})}\n\n"
            yield f"data: {json.dumps({'type': 'done', 'result': {'reply': handoff_text, 'tools_used': ['human_handoff'], 'user_message_id': user_msg_id, 'assistant_message_id': asst_id}})}\n\n"
            return

        if not chat.get("ai_autopilot", True):
            yield f"data: {json.dumps({'type': 'done', 'result': {'reply': '', 'tools_used': [], 'ai_paused': True, 'user_message_id': user_msg_id}})}\n\n"
            return

        async for frame in orchestrator.stream_message(
            operator_id=op_id,
            session_id=chat["session_id"],
            lead_id=chat["lead_id"],
            text=text,
            channel="widget",
            request_key=body.client_msg_id,
        ):
            if frame.startswith("data: "):
                try:
                    payload = json.loads(frame[6:].strip())
                    if payload.get("type") == "done" and payload.get("result"):
                        final_result = payload["result"]
                        asst_id = f"SMSG_{uuid.uuid4().hex[:12].upper()}"
                        hold = (final_result.get("action_result") or {}).get("hold")
                        hold_info = hold if (hold and (hold.get("hold_created") or hold.get("modified"))) else None
                        reply_now = datetime.now(timezone.utc)
                        asst_doc = {
                            "operator_id": op_id,
                            "message_id": asst_id,
                            "chat_id": chat_id,
                            "client_msg_id": f"ai_{uuid.uuid4().hex[:10]}",
                            "reply_to_client_msg_id": user_doc["client_msg_id"],
                            "content": final_result.get("reply", ""),
                            "sender_type": "assistant",
                            "tools_used": final_result.get("tools_used", []),
                            "hold_info": hold_info,
                            "read_at": None,
                            "created_at": reply_now,
                            "updated_at": reply_now,
                        }
                        await db.support_messages.insert_one(asst_doc)
                        await db.support_chats.update_one(
                            {"_id": chat["_id"]},
                            {"$set": {"last_message_at": reply_now, "updated_at": reply_now}},
                        )
                        await support_chat_service._broadcast_chat_event(op_id, chat_id, _serialize_message(asst_doc), chat)
                        payload["result"]["user_message_id"] = user_msg_id
                        payload["result"]["assistant_message_id"] = asst_id
                        yield f"data: {json.dumps(payload)}\n\n"
                        continue
                except Exception as exc:
                    _logger.warning("Failed to persist streamed assistant message: %s", exc)
            yield frame

    return StreamingResponse(_persisted_stream(), media_type="text/event-stream")


@router.patch("/api/support_chat/{chat_id}/mark_read")
async def mark_support_chat_read(
    chat_id: str,
    x_chat_token: Optional[str] = Header(default=None, alias="X-Chat-Token"),
):
    return await support_chat_service.mark_read_by_user(chat_id, x_chat_token)


# --- Admin Support Chat Endpoints (Owner Bearer Required) ---


@router.get("/api/admin/chats")
async def admin_list_chats(
    archived: bool = Query(default=False),
    owner: dict = Depends(require_owner),
):
    chats = await support_chat_service.list_admin_chats(
        operator_id=owner.get("operator_id"),
        archived=archived,
    )
    return {"chats": chats}


@router.get("/api/admin/chats/{chat_id}")
async def admin_get_chat(
    chat_id: str,
    owner: dict = Depends(require_owner),
):
    return await support_chat_service.get_admin_chat_detail(
        operator_id=owner.get("operator_id"),
        chat_id=chat_id,
    )


@router.post("/api/admin/chats/{chat_id}/messages")
async def admin_reply_chat(
    chat_id: str,
    body: AdminChatReplyIn,
    owner: dict = Depends(require_owner),
):
    msg = await support_chat_service.send_admin_reply(
        operator_id=owner.get("operator_id"),
        owner_username=owner["sub"],
        chat_id=chat_id,
        content=body.content,
        pause_ai=body.pause_ai,
    )
    return {"message": msg}


@router.post("/api/admin/chats/{chat_id}/archive")
async def admin_archive_chat(
    chat_id: str,
    owner: dict = Depends(require_owner),
):
    return await support_chat_service.set_archive_state(
        operator_id=owner.get("operator_id"),
        chat_id=chat_id,
        archive=True,
    )


@router.post("/api/admin/chats/{chat_id}/unarchive")
async def admin_unarchive_chat(
    chat_id: str,
    owner: dict = Depends(require_owner),
):
    return await support_chat_service.set_archive_state(
        operator_id=owner.get("operator_id"),
        chat_id=chat_id,
        archive=False,
    )


@router.patch("/api/admin/chats/{chat_id}/autopilot")
async def admin_toggle_autopilot(
    chat_id: str,
    body: AdminAutopilotToggleIn,
    owner: dict = Depends(require_owner),
):
    return await support_chat_service.toggle_autopilot(
        operator_id=owner.get("operator_id"),
        chat_id=chat_id,
        ai_autopilot=body.ai_autopilot,
    )


@router.post("/api/admin/chats/{chat_id}/suggest-reply")
async def admin_suggest_reply(
    chat_id: str,
    owner: dict = Depends(require_owner),
):
    detail = await support_chat_service.get_admin_chat_detail(
        operator_id=owner.get("operator_id"),
        chat_id=chat_id,
    )
    msgs = detail.get("messages") or []
    last_user = next((m for m in reversed(msgs) if m.get("sender_type") == "user"), None)
    name = detail.get("customer_name") or "Guest"
    if not last_user:
        return {"suggested_reply": f"Namaste {name}! How can we help with your Rishikesh trip today?"}
    txt = str(last_user.get("content", "")).lower()
    if "price" in txt or "cost" in txt or "kitna" in txt:
        reply = f"Namaste {name}! 16km Shivpuri Rafting is ₹1,000/person and 83m OG Bungee is ₹4,300/person (including video). Would you like me to hold seats for you?"
    elif "safe" in txt or "weight" in txt or "age" in txt or "pregnan" in txt:
        reply = f"Namaste {name}! All trips include certified guides & safety gear. For bungee, weight must be 40–110 kg (age 12–55). Let us know your group details and we'll confirm eligibility right away."
    else:
        reply = f"Namaste {name}! Thank you for reaching out to Ganga Rapids. We have live Saturday slots open—let us know your preferred time and group size and we'll reserve it for you."
    return {"suggested_reply": reply}
