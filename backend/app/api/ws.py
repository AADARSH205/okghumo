import asyncio
from collections import deque
import hmac
import json
from time import monotonic
from typing import Deque, Dict, List, Optional
import uuid

from fastapi import APIRouter, HTTPException, Query, WebSocket, WebSocketDisconnect

from app.core.config import get_settings
from app.core.security import decode_owner_jwt, hash_token, parse_ws_subprotocol_token
from app.db.mongo import get_db
from app.orchestrator.receptionist import orchestrator
from app.services.session_service import session_service

router = APIRouter(tags=["websocket"])

MAX_WS_FRAME_BYTES = 16 * 1024
WS_RATE_LIMIT_MAX = 30
WS_RATE_LIMIT_WINDOW_S = 60.0


def _ws_rate_allow(bucket: Deque[float]) -> bool:
    now = monotonic()
    cutoff = now - WS_RATE_LIMIT_WINDOW_S
    while bucket and bucket[0] <= cutoff:
        bucket.popleft()
    if len(bucket) >= WS_RATE_LIMIT_MAX:
        return False
    bucket.append(now)
    return True


async def _receive_bounded_json(websocket: WebSocket) -> tuple[Optional[dict], Optional[dict]]:
    """Receive a WebSocket text frame enforcing MAX_WS_FRAME_BYTES.
    Returns (parsed_dict, error_payload). Raises WebSocketDisconnect on disconnect.
    """
    raw_text = await websocket.receive_text()
    if len(raw_text.encode("utf-8")) > MAX_WS_FRAME_BYTES:
        return None, {
            "type": "error",
            "status": 413,
            "detail": "WebSocket frame exceeds 16 KB limit.",
        }
    try:
        parsed = json.loads(raw_text)
    except json.JSONDecodeError:
        return None, {
            "type": "error",
            "status": 400,
            "detail": "Invalid JSON frame.",
        }
    if not isinstance(parsed, dict):
        return None, {
            "type": "error",
            "status": 400,
            "detail": "JSON frame must be an object.",
        }
    return parsed, None


class DashboardWSManager:
    def __init__(self) -> None:
        self.connections: List[WebSocket] = []

    async def connect(self, ws: WebSocket) -> None:
        await ws.accept()
        self.connections.append(ws)

    def disconnect(self, ws: WebSocket) -> None:
        if ws in self.connections:
            self.connections.remove(ws)

    async def broadcast(self, event: str, payload: dict) -> None:
        dead: List[WebSocket] = []
        for ws in list(self.connections):
            try:
                await ws.send_json({"event": event, "payload": payload})
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.disconnect(ws)


class SupportChatWSManager:
    def __init__(self) -> None:
        self.rooms: Dict[str, List[WebSocket]] = {}

    async def connect(self, chat_id: str, ws: WebSocket, subprotocol: Optional[str] = None) -> None:
        if subprotocol:
            await ws.accept(subprotocol=subprotocol)
        else:
            await ws.accept()
        self.rooms.setdefault(chat_id, []).append(ws)

    def disconnect(self, chat_id: str, ws: WebSocket) -> None:
        conns = self.rooms.get(chat_id, [])
        if ws in conns:
            conns.remove(ws)
        if not conns and chat_id in self.rooms:
            self.rooms.pop(chat_id, None)

    async def broadcast_to_chat(self, chat_id: str, payload: dict) -> None:
        conns = list(self.rooms.get(chat_id, []))
        dead: List[WebSocket] = []
        for ws in conns:
            try:
                await ws.send_json(payload)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.disconnect(chat_id, ws)


ws_manager = DashboardWSManager()
chat_ws_manager = SupportChatWSManager()


@router.websocket("/api/ws/dashboard")
async def dashboard_ws(websocket: WebSocket):
    # Browser WebSockets cannot carry an Authorization header. The owner JWT is
    # passed as the second negotiated subprotocol rather than in the URL, which
    # keeps it out of access logs and referrer data.
    token, accepted_proto = parse_ws_subprotocol_token(
        websocket.headers.get("sec-websocket-protocol"),
        "okghumo-owner",
    )
    try:
        decode_owner_jwt(token or "")
    except Exception:
        await websocket.close(code=4401)
        return

    await websocket.accept(subprotocol=accepted_proto)
    ws_manager.connections.append(websocket)
    rate_bucket: Deque[float] = deque()
    try:
        while True:
            raw_text = await websocket.receive_text()
            if len(raw_text.encode("utf-8")) > MAX_WS_FRAME_BYTES:
                await websocket.send_json({"type": "error", "status": 413, "detail": "WebSocket frame exceeds 16 KB limit."})
                continue
            if not _ws_rate_allow(rate_bucket):
                await websocket.send_json({"type": "error", "status": 429, "detail": "Too many WebSocket messages."})
                continue
    except WebSocketDisconnect:
        ws_manager.disconnect(websocket)
    except Exception:
        ws_manager.disconnect(websocket)


@router.websocket("/api/ws/voice/{session_id}")
async def voice_ws(
    websocket: WebSocket,
    session_id: str,
    token: Optional[str] = Query(default=None),
):
    proto_token, accepted_proto = parse_ws_subprotocol_token(
        websocket.headers.get("sec-websocket-protocol"),
        "okghumo-session",
    )
    resolved_token = proto_token or token
    try:
        sess = await session_service.validate_session(session_id, resolved_token)
    except HTTPException as exc:
        await websocket.close(code=4404 if exc.status_code == 404 else 4401)
        return
    except Exception:
        await websocket.close(code=4401)
        return

    if accepted_proto:
        await websocket.accept(subprotocol=accepted_proto)
    else:
        await websocket.accept()

    settings = get_settings()
    rate_bucket: Deque[float] = deque()
    send_lock = asyncio.Lock()
    active_task: Optional[asyncio.Task] = None
    active_turn_id: Optional[str] = None

    async def _send_safe(payload: dict) -> bool:
        async with send_lock:
            try:
                await websocket.send_json(payload)
                return True
            except Exception:
                return False

    async def _cancel_active_turn() -> None:
        nonlocal active_task, active_turn_id
        if active_task and not active_task.done():
            cancelled_tid = active_turn_id
            active_task.cancel()
            try:
                await active_task
            except asyncio.CancelledError:
                pass
            except Exception:
                pass
            if cancelled_tid:
                await _send_safe({"type": "turn_cancelled", "turn_id": cancelled_tid})
        active_task = None
        active_turn_id = None

    async def _run_turn(
        turn_id: str,
        utterance: str,
        request_key: Optional[str],
        lang_override: Optional[str] = None,
    ) -> None:
        await _send_safe({"type": "turn_started", "turn_id": turn_id})

        async def _consume() -> None:
            async for frame in orchestrator.stream_message(
                operator_id=sess["operator_id"],
                session_id=session_id,
                lead_id=sess["lead_id"],
                text=utterance,
                channel="voice",
                request_key=request_key,
                lang_override=lang_override,
            ):
                if not frame.startswith("data: "):
                    continue
                payload = json.loads(frame[6:].strip())
                ptype = payload.get("type")
                if ptype == "chunk":
                    await _send_safe({"type": "text_chunk", "turn_id": turn_id, "text": payload.get("text", "")})
                elif ptype == "done":
                    await _send_safe({"type": "turn_done", "turn_id": turn_id, "result": payload.get("result", {})})
                elif ptype == "error":
                    await _send_safe({
                        "type": "error",
                        "turn_id": turn_id,
                        "status": payload.get("status", 500),
                        "detail": payload.get("detail", "Voice turn failed."),
                    })

        try:
            await asyncio.wait_for(_consume(), timeout=float(settings.voice_turn_timeout_seconds))
        except asyncio.CancelledError:
            raise
        except asyncio.TimeoutError:
            await _send_safe({"type": "error", "turn_id": turn_id, "status": 504, "detail": "Voice turn timed out."})
        except HTTPException as exc:
            await _send_safe({"type": "error", "turn_id": turn_id, "status": exc.status_code, "detail": str(exc.detail)})
        except Exception:
            await _send_safe({"type": "error", "turn_id": turn_id, "status": 500, "detail": "Internal voice turn error."})

    try:
        while True:
            msg, err = await _receive_bounded_json(websocket)
            if err is not None:
                await _send_safe(err)
                continue
            assert msg is not None

            if not _ws_rate_allow(rate_bucket):
                await _send_safe({
                    "type": "error",
                    "turn_id": msg.get("turn_id"),
                    "status": 429,
                    "detail": "Too many WebSocket messages. Please slow down.",
                })
                continue

            msg_type = msg.get("type")
            if msg_type == "ping":
                await _send_safe({"type": "pong"})
                continue

            if msg_type == "interrupt":
                req_tid = msg.get("turn_id")
                if active_task and not active_task.done() and (req_tid is None or req_tid == active_turn_id):
                    await _cancel_active_turn()
                elif req_tid:
                    await _send_safe({"type": "turn_cancelled", "turn_id": str(req_tid)})
                continue

            if msg_type == "user_utterance":
                turn_id = str(msg.get("turn_id") or f"t_{uuid.uuid4().hex[:8]}")
                raw_utterance = msg.get("text")
                utterance = raw_utterance.strip() if isinstance(raw_utterance, str) else ""
                if not utterance or len(utterance) > 2000:
                    await _send_safe({
                        "type": "error",
                        "turn_id": turn_id,
                        "status": 400,
                        "detail": "Utterance text must be 1 to 2000 characters.",
                    })
                    continue
                await _cancel_active_turn()
                active_turn_id = turn_id
                lang_override = msg.get("lang") if isinstance(msg.get("lang"), str) else None
                active_task = asyncio.create_task(_run_turn(turn_id, utterance, msg.get("request_key"), lang_override))
                continue

            await _send_safe({
                "type": "error",
                "turn_id": msg.get("turn_id"),
                "status": 400,
                "detail": f"Unsupported message type: {msg_type}",
            })
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        if active_task and not active_task.done():
            active_task.cancel()
            try:
                await active_task
            except Exception:
                pass


@router.websocket("/api/ws/support/{chat_id}")
async def support_chat_ws(
    websocket: WebSocket,
    chat_id: str,
    token: Optional[str] = Query(default=None),
    owner_token: Optional[str] = Query(default=None),
):
    db = get_db()
    chat = await db.support_chats.find_one({"chat_id": chat_id})
    if not chat:
        await websocket.close(code=4404)
        return

    proto_header = websocket.headers.get("sec-websocket-protocol")
    proto_chat_tok, proto_chat_sub = parse_ws_subprotocol_token(proto_header, "okghumo-chat")
    proto_owner_tok, proto_owner_sub = parse_ws_subprotocol_token(proto_header, "okghumo-owner")

    resolved_chat_token = proto_chat_tok or token
    resolved_owner_token = proto_owner_tok or owner_token
    accepted_sub = proto_chat_sub or proto_owner_sub

    authorized = False
    is_admin = False
    if resolved_chat_token and hmac.compare_digest(chat.get("token_hash", ""), hash_token(resolved_chat_token)):
        authorized = True
    elif resolved_owner_token:
        try:
            decode_owner_jwt(resolved_owner_token)
            authorized = True
            is_admin = True
        except Exception:
            authorized = False

    if not authorized:
        await websocket.close(code=4401)
        return

    await chat_ws_manager.connect(chat_id, websocket, subprotocol=accepted_sub)
    rate_bucket: Deque[float] = deque()
    try:
        while True:
            raw, err = await _receive_bounded_json(websocket)
            if err is not None:
                await websocket.send_json(err)
                continue
            assert raw is not None
            if not _ws_rate_allow(rate_bucket):
                await websocket.send_json({"type": "error", "status": 429, "detail": "Too many WebSocket messages."})
                continue

            action = raw.get("action")
            content = str(raw.get("content") or "").strip()
            if action == "send_message":
                if not content or len(content) > 2000:
                    await websocket.send_json({
                        "type": "error",
                        "status": 400,
                        "detail": "Message content must be 1 to 2000 characters.",
                    })
                    continue
                from app.services.support_chat_service import support_chat_service

                if is_admin:
                    payload = decode_owner_jwt(resolved_owner_token or "")
                    await support_chat_service.send_admin_reply(
                        operator_id=payload.get("operator_id"),
                        owner_username=payload["sub"],
                        chat_id=chat_id,
                        content=content,
                    )
                else:
                    await support_chat_service.send_user_message(
                        chat_id=chat_id,
                        chat_token=resolved_chat_token,
                        content=content,
                        client_msg_id=raw.get("client_msg_id"),
                    )
    except WebSocketDisconnect:
        chat_ws_manager.disconnect(chat_id, websocket)
    except Exception:
        chat_ws_manager.disconnect(chat_id, websocket)
