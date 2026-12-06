import hmac
from typing import Dict, List, Optional

from fastapi import APIRouter, Query, WebSocket, WebSocketDisconnect

from app.core.security import decode_owner_jwt, hash_token
from app.db.mongo import get_db

router = APIRouter(tags=["websocket"])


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
        for ws in self.connections:
            try:
                await ws.send_json({"event": event, "payload": payload})
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.disconnect(ws)


class SupportChatWSManager:
    def __init__(self) -> None:
        self.rooms: Dict[str, List[WebSocket]] = {}

    async def connect(self, chat_id: str, ws: WebSocket) -> None:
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
    protocols = [p.strip() for p in websocket.headers.get("sec-websocket-protocol", "").split(",")]
    token = protocols[1] if len(protocols) == 2 and protocols[0] == "okghumo-owner" else ""
    try:
        decode_owner_jwt(token)
    except Exception:
        await websocket.close(code=4401)
        return

    await websocket.accept(subprotocol="okghumo-owner")
    ws_manager.connections.append(websocket)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        ws_manager.disconnect(websocket)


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

    authorized = False
    is_admin = False
    if token and hmac.compare_digest(chat.get("token_hash", ""), hash_token(token)):
        authorized = True
    elif owner_token:
        try:
            decode_owner_jwt(owner_token)
            authorized = True
            is_admin = True
        except Exception:
            authorized = False

    if not authorized:
        await websocket.close(code=4401)
        return

    await chat_ws_manager.connect(chat_id, websocket)
    try:
        while True:
            raw = await websocket.receive_json()
            action = raw.get("action")
            content = str(raw.get("content") or "").strip()
            if action == "send_message" and content:
                from app.services.support_chat_service import support_chat_service

                if is_admin:
                    payload = decode_owner_jwt(owner_token or "")
                    await support_chat_service.send_admin_reply(
                        operator_id=payload.get("operator_id"),
                        owner_username=payload["sub"],
                        chat_id=chat_id,
                        content=content,
                    )
                else:
                    await support_chat_service.send_user_message(
                        chat_id=chat_id,
                        chat_token=token,
                        content=content,
                        client_msg_id=raw.get("client_msg_id"),
                    )
    except WebSocketDisconnect:
        chat_ws_manager.disconnect(chat_id, websocket)
    except Exception:
        chat_ws_manager.disconnect(chat_id, websocket)
