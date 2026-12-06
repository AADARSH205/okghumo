import hmac
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fastapi import HTTPException, status

from app.core.config import get_settings
from app.core.security import generate_session_token, hash_token
from app.db.mongo import get_db
from app.orchestrator.guardrails import check_rate_limit
from app.orchestrator.receptionist import orchestrator


def _iso(val: Any) -> Optional[str]:
    if val is None:
        return None
    if isinstance(val, datetime):
        return val.isoformat()
    return str(val)


def _serialize_message(doc: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "id": doc["message_id"],
        "chat_id": doc["chat_id"],
        "content": doc["content"],
        "sender_type": doc["sender_type"],  # user | assistant | admin
        "tools_used": doc.get("tools_used", []),
        "hold_info": doc.get("hold_info"),
        "client_msg_id": doc.get("client_msg_id"),
        "reply_to_client_msg_id": doc.get("reply_to_client_msg_id"),
        "read_at": _iso(doc.get("read_at")),
        "created_at": _iso(doc.get("created_at")) or datetime.now(timezone.utc).isoformat(),
    }


class SupportChatService:
    async def create_or_resume_chat(
        self,
        *,
        operator_id: Optional[str] = None,
        chat_id: Optional[str] = None,
        chat_token: Optional[str] = None,
        customer_name: str = "Explorer Guest",
        customer_phone: Optional[str] = None,
        customer_email: Optional[str] = None,
    ) -> Dict[str, Any]:
        db = get_db()
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id
        now = datetime.now(timezone.utc)

        if chat_id and chat_token:
            existing = await db.support_chats.find_one({"operator_id": op_id, "chat_id": chat_id})
            if existing and hmac.compare_digest(existing.get("token_hash", ""), hash_token(chat_token)):
                messages = await self.get_chat_messages(op_id, chat_id, limit=100)
                return {
                    "id": chat_id,
                    "chat_token": chat_token,
                    "operator_id": op_id,
                    "lead_id": existing["lead_id"],
                    "session_id": existing["session_id"],
                    "customer_name": existing.get("customer_name", customer_name),
                    "customer_phone": existing.get("customer_phone", ""),
                    "ai_autopilot": bool(existing.get("ai_autopilot", True)),
                    "archived": existing.get("archived_at") is not None,
                    "messages": messages,
                }

        clean_phone = (customer_phone or "").strip() or f"+9197{uuid.uuid4().hex[:8]}"
        lead = await db.leads.find_one({"operator_id": op_id, "phone": clean_phone})
        if not lead:
            lead_id = f"LEAD_{uuid.uuid4().hex[:8].upper()}"
            lead = {
                "operator_id": op_id,
                "lead_id": lead_id,
                "phone": clean_phone,
                "name": customer_name or "Explorer Guest",
                "preferred_lang": "hinglish",
                "do_not_call": False,
                "consent_voice_recorded": False,
                "consent_recorded_at": None,
                "rolling_profile": f"Widget visitor {customer_name or 'Explorer Guest'}.",
                "active_intent": {},
                "latest_summaries": [],
                "pending_followups": [],
                "is_synthetic": False,
                "created_at": now,
                "updated_at": now,
            }
            await db.leads.insert_one(lead)

        new_chat_id = f"SCHAT_{uuid.uuid4().hex[:10].upper()}"
        new_session_id = f"SES_WGT_{uuid.uuid4().hex[:10].upper()}"
        raw_token = generate_session_token()
        tok_hash = hash_token(raw_token)

        await db.customer_sessions.insert_one({
            "operator_id": op_id,
            "session_id": new_session_id,
            "lead_id": lead["lead_id"],
            "token_hash": tok_hash,
            "channel": "widget",
            "consent_voice_recorded": False,
            "consent_lang": "hinglish",
            "created_at": now,
            "last_active_at": now,
        })

        chat_doc = {
            "operator_id": op_id,
            "chat_id": new_chat_id,
            "lead_id": lead["lead_id"],
            "session_id": new_session_id,
            "token_hash": tok_hash,
            "customer_name": lead.get("name", customer_name or "Explorer Guest"),
            "customer_phone": clean_phone,
            "customer_email": (customer_email or "").strip() or f"{lead['lead_id'].lower()}@guest.bucketlistt",
            "ai_autopilot": True,
            "last_message_at": now,
            "admin_viewed_at": None,
            "archived_at": None,
            "created_at": now,
            "updated_at": now,
        }
        await db.support_chats.insert_one(chat_doc)

        welcome_msg = {
            "operator_id": op_id,
            "message_id": f"SMSG_{uuid.uuid4().hex[:12].upper()}",
            "chat_id": new_chat_id,
            "client_msg_id": "welcome",
            "content": (
                "Hey! I'm Oki, your personal travel companion at OkGhumo across all 9 destinations "
                "(Rishikesh, Mussoorie, Jaipur, Tehri, Jim Corbett, Goa, Manali, Mount Abu & Bir Billing). "
                "Ask for prices, safety rules, or lock a live 15-minute seat hold—or request a human operator anytime!"
            ),
            "sender_type": "assistant",
            "tools_used": [],
            "hold_info": None,
            "read_at": now,
            "created_at": now,
            "updated_at": now,
        }
        await db.support_messages.insert_one(welcome_msg)

        return {
            "id": new_chat_id,
            "chat_token": raw_token,
            "operator_id": op_id,
            "lead_id": lead["lead_id"],
            "session_id": new_session_id,
            "customer_name": chat_doc["customer_name"],
            "customer_phone": clean_phone,
            "ai_autopilot": True,
            "archived": False,
            "messages": [_serialize_message(welcome_msg)],
        }

    async def verify_user_chat(self, chat_id: str, chat_token: Optional[str]) -> Dict[str, Any]:
        if not chat_token:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Support chat token required.",
            )
        db = get_db()
        chat = await db.support_chats.find_one({"chat_id": chat_id})
        if not chat:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Support chat not found.")
        if not hmac.compare_digest(chat.get("token_hash", ""), hash_token(chat_token)):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid support chat token.")
        return chat

    async def get_chat_messages(self, operator_id: str, chat_id: str, limit: int = 100) -> List[Dict[str, Any]]:
        db = get_db()
        docs = (
            await db.support_messages.find({"operator_id": operator_id, "chat_id": chat_id})
            .sort("created_at", 1)
            .limit(limit)
            .to_list(length=limit)
        )
        return [_serialize_message(d) for d in docs]

    async def mark_read_by_user(self, chat_id: str, chat_token: Optional[str]) -> Dict[str, Any]:
        chat = await self.verify_user_chat(chat_id, chat_token)
        db = get_db()
        now = datetime.now(timezone.utc)
        res = await db.support_messages.update_many(
            {
                "operator_id": chat["operator_id"],
                "chat_id": chat_id,
                "sender_type": {"$in": ["admin", "assistant"]},
                "read_at": None,
            },
            {"$set": {"read_at": now, "updated_at": now}},
        )
        return {"chat_id": chat_id, "marked_read": res.modified_count, "read_at": now.isoformat()}

    async def send_user_message(
        self,
        *,
        chat_id: str,
        chat_token: Optional[str],
        content: str,
        client_msg_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        chat = await self.verify_user_chat(chat_id, chat_token)
        text = (content or "").strip()
        if not text:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Message content cannot be empty.")
        if len(text) > 2000:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Message exceeds 2000 characters.")

        db = get_db()
        op_id = chat["operator_id"]
        now = datetime.now(timezone.utc)

        # Deduplicate client retries
        if client_msg_id:
            existing_msg = await db.support_messages.find_one(
                {"operator_id": op_id, "chat_id": chat_id, "client_msg_id": client_msg_id}
            )
            if existing_msg:
                return {"user_message": _serialize_message(existing_msg), "assistant_message": None, "deduplicated": True}

        user_msg = {
            "operator_id": op_id,
            "message_id": f"SMSG_{uuid.uuid4().hex[:12].upper()}",
            "chat_id": chat_id,
            "client_msg_id": client_msg_id or f"c_{uuid.uuid4().hex[:10]}",
            "content": text,
            "sender_type": "user",
            "tools_used": [],
            "hold_info": None,
            "read_at": None,
            "created_at": now,
            "updated_at": now,
        }
        await db.support_messages.insert_one(user_msg)

        # Auto-unarchive on new user message & touch last_message_at
        await db.support_chats.update_one(
            {"_id": chat["_id"]},
            {"$set": {"last_message_at": now, "archived_at": None, "updated_at": now}},
        )

        serialized_user = _serialize_message(user_msg)
        await self._broadcast_chat_event(op_id, chat_id, serialized_user, chat)

        # Run grounded AI Receptionist if autopilot is active (unless guest explicitly asks for human only)
        wants_human = any(
            phrase in text.lower()
            for phrase in ("talk to human", "human agent", "live agent", "speak to owner", "call me")
        )

        serialized_assistant = None
        if wants_human:
            check_rate_limit(chat["session_id"])
            reply_now = datetime.now(timezone.utc)
            handoff_msg = {
                "operator_id": op_id,
                "message_id": f"SMSG_{uuid.uuid4().hex[:12].upper()}",
                "chat_id": chat_id,
                "client_msg_id": f"ai_{uuid.uuid4().hex[:10]}",
                "reply_to_client_msg_id": user_msg["client_msg_id"],
                "content": (
                    "I have alerted our live Base Camp operator in the Saturday Command Center! "
                    "An admin can reply right here in real time, or you can tap WhatsApp (+91 85118 38237) for instant call/chat."
                ),
                "sender_type": "assistant",
                "tools_used": ["human_handoff"],
                "hold_info": None,
                "read_at": None,
                "created_at": reply_now,
                "updated_at": reply_now,
            }
            await db.support_messages.insert_one(handoff_msg)
            await db.support_chats.update_one(
                {"_id": chat["_id"]},
                {"$set": {"last_message_at": reply_now, "updated_at": reply_now}},
            )
            serialized_assistant = _serialize_message(handoff_msg)
            await self._broadcast_chat_event(op_id, chat_id, serialized_assistant, chat)
        elif chat.get("ai_autopilot", True):
            orch = await orchestrator.handle_message(
                operator_id=op_id,
                session_id=chat["session_id"],
                lead_id=chat["lead_id"],
                text=text,
                channel="widget",
                request_key=user_msg["message_id"],
            )
            reply_now = datetime.now(timezone.utc)
            hold_info = (orch.get("action_result") or {}).get("hold")
            ai_msg = {
                "operator_id": op_id,
                "message_id": f"SMSG_{uuid.uuid4().hex[:12].upper()}",
                "chat_id": chat_id,
                "client_msg_id": f"ai_{uuid.uuid4().hex[:10]}",
                "reply_to_client_msg_id": user_msg["client_msg_id"],
                "content": orch["reply"],
                "sender_type": "assistant",
                "tools_used": orch.get("tools_used", []),
                "hold_info": hold_info if (hold_info and (hold_info.get("hold_created") or hold_info.get("modified"))) else None,
                "read_at": None,
                "created_at": reply_now,
                "updated_at": reply_now,
            }
            await db.support_messages.insert_one(ai_msg)
            await db.support_chats.update_one(
                {"_id": chat["_id"]},
                {"$set": {"last_message_at": reply_now, "updated_at": reply_now}},
            )
            serialized_assistant = _serialize_message(ai_msg)
            await self._broadcast_chat_event(op_id, chat_id, serialized_assistant, chat)

        return {
            "user_message": serialized_user,
            "assistant_message": serialized_assistant,
            "deduplicated": False,
        }

    async def send_admin_reply(
        self,
        *,
        operator_id: Optional[str],
        owner_username: str,
        chat_id: str,
        content: str,
        pause_ai: bool = False,
    ) -> Dict[str, Any]:
        db = get_db()
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id
        chat = await db.support_chats.find_one({"operator_id": op_id, "chat_id": chat_id})
        if not chat:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Support chat not found.")

        text = (content or "").strip()
        if not text:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Reply cannot be empty.")
        if len(text) > 2000:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Reply exceeds 2000 characters.")

        now = datetime.now(timezone.utc)
        admin_msg = {
            "operator_id": op_id,
            "message_id": f"SMSG_{uuid.uuid4().hex[:12].upper()}",
            "chat_id": chat_id,
            "client_msg_id": f"adm_{uuid.uuid4().hex[:10]}",
            "content": text,
            "sender_type": "admin",
            "admin_username": owner_username,
            "tools_used": [],
            "hold_info": None,
            "read_at": None,
            "created_at": now,
            "updated_at": now,
        }
        await db.support_messages.insert_one(admin_msg)

        upd: Dict[str, Any] = {
            "last_message_at": now,
            "admin_viewed_at": now,
            "updated_at": now,
        }
        if pause_ai:
            upd["ai_autopilot"] = False
        await db.support_chats.update_one({"_id": chat["_id"]}, {"$set": upd})

        serialized = _serialize_message(admin_msg)
        await self._broadcast_chat_event(op_id, chat_id, serialized, chat)
        return serialized

    async def list_admin_chats(
        self,
        *,
        operator_id: Optional[str] = None,
        archived: bool = False,
    ) -> List[Dict[str, Any]]:
        db = get_db()
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id
        query: Dict[str, Any] = {"operator_id": op_id}
        if archived:
            query["archived_at"] = {"$ne": None}
        else:
            query["archived_at"] = None

        chats = await db.support_chats.find(query).sort("last_message_at", -1).limit(50).to_list(length=50)
        if not chats:
            return []

        chat_ids = [c["chat_id"] for c in chats]
        pipeline = [
            {"$match": {"operator_id": op_id, "chat_id": {"$in": chat_ids}}},
            {"$sort": {"created_at": 1}},
            {
                "$group": {
                    "_id": "$chat_id",
                    "last_content": {"$last": "$content"},
                    "last_sender": {"$last": "$sender_type"},
                    "message_count": {"$sum": 1},
                    "latest_user_msg_at": {
                        "$max": {
                            "$cond": [
                                {"$eq": ["$sender_type", "user"]},
                                "$created_at",
                                None,
                            ]
                        }
                    },
                }
            },
        ]
        agg_docs = await db.support_messages.aggregate(pipeline).to_list(length=len(chat_ids))
        stats_by_chat: Dict[str, Dict[str, Any]] = {d["_id"]: d for d in agg_docs}

        def _as_utc(dt: Any) -> Optional[datetime]:
            if not isinstance(dt, datetime):
                return None
            return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt

        items: List[Dict[str, Any]] = []
        for c in chats:
            cid = c["chat_id"]
            stats = stats_by_chat.get(cid, {})
            last_content = stats.get("last_content")
            last_sender = stats.get("last_sender")
            msg_count = int(stats.get("message_count", 0))
            admin_viewed_dt = _as_utc(c.get("admin_viewed_at"))
            latest_user_dt = _as_utc(stats.get("latest_user_msg_at"))
            unread = bool(
                latest_user_dt is not None
                and (admin_viewed_dt is None or latest_user_dt > admin_viewed_dt)
            )

            items.append({
                "id": cid,
                "lead_id": c["lead_id"],
                "customer_name": c.get("customer_name", "Guest"),
                "customer_phone": c.get("customer_phone", ""),
                "user_email": c.get("customer_email", ""),
                "ai_autopilot": bool(c.get("ai_autopilot", True)),
                "last_message_at": _iso(c.get("last_message_at")),
                "last_message_preview": (str(last_content)[:100] if last_content is not None else None),
                "last_message_sender": (last_sender if last_sender is not None else None),
                "message_count": msg_count,
                "unread": unread,
                "archived": c.get("archived_at") is not None,
            })
        return items

    async def get_admin_chat_detail(self, *, operator_id: Optional[str], chat_id: str) -> Dict[str, Any]:
        db = get_db()
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id
        chat = await db.support_chats.find_one({"operator_id": op_id, "chat_id": chat_id})
        if not chat:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Support chat not found.")

        now = datetime.now(timezone.utc)
        await db.support_chats.update_one(
            {"_id": chat["_id"]},
            {"$set": {"admin_viewed_at": now, "updated_at": now}},
        )
        messages = await self.get_chat_messages(op_id, chat_id, limit=200)
        return {
            "id": chat_id,
            "lead_id": chat["lead_id"],
            "customer_name": chat.get("customer_name", "Guest"),
            "customer_phone": chat.get("customer_phone", ""),
            "user_email": chat.get("customer_email", ""),
            "ai_autopilot": bool(chat.get("ai_autopilot", True)),
            "archived": chat.get("archived_at") is not None,
            "messages": messages,
        }

    async def set_archive_state(
        self,
        *,
        operator_id: Optional[str],
        chat_id: str,
        archive: bool,
    ) -> Dict[str, Any]:
        db = get_db()
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id
        now = datetime.now(timezone.utc) if archive else None
        res = await db.support_chats.update_one(
            {"operator_id": op_id, "chat_id": chat_id},
            {"$set": {"archived_at": now, "updated_at": datetime.now(timezone.utc)}},
        )
        if res.matched_count == 0:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Support chat not found.")
        return {"id": chat_id, "archived": archive}

    async def toggle_autopilot(
        self,
        *,
        operator_id: Optional[str],
        chat_id: str,
        ai_autopilot: bool,
    ) -> Dict[str, Any]:
        db = get_db()
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id
        res = await db.support_chats.update_one(
            {"operator_id": op_id, "chat_id": chat_id},
            {"$set": {"ai_autopilot": ai_autopilot, "updated_at": datetime.now(timezone.utc)}},
        )
        if res.matched_count == 0:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Support chat not found.")
        return {"id": chat_id, "ai_autopilot": ai_autopilot}

    async def _broadcast_chat_event(
        self,
        operator_id: str,
        chat_id: str,
        message_data: Dict[str, Any],
        chat_doc: Dict[str, Any],
    ) -> None:
        try:
            from app.api.ws import chat_ws_manager, ws_manager

            await chat_ws_manager.broadcast_to_chat(
                chat_id,
                {"type": "new_message", "chat_id": chat_id, "message": message_data},
            )
            if message_data["sender_type"] == "user":
                await ws_manager.broadcast(
                    "new_user_message",
                    {
                        "chat_id": chat_id,
                        "customer_name": chat_doc.get("customer_name", "Guest"),
                        "customer_phone": chat_doc.get("customer_phone", ""),
                        "message": message_data,
                    },
                )
        except Exception:
            pass


support_chat_service = SupportChatService()
