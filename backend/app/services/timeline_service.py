import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from app.core.config import get_settings
from app.db.mongo import get_db


class TimelineService:
    async def record_event(
        self,
        *,
        operator_id: Optional[str] = None,
        session_id: str,
        lead_id: str,
        channel: str,
        event_type: str,
        actor: str,
        content: str,
        metadata: Optional[Dict[str, Any]] = None,
    ) -> str:
        db = get_db()
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id
        event_id = f"EVT_{uuid.uuid4().hex[:12].upper()}"
        await db.interactions.insert_one({
            "operator_id": op_id,
            "event_id": event_id,
            "session_id": session_id,
            "lead_id": lead_id,
            "channel": channel,
            "event_type": event_type,
            "actor": actor,
            "content": content,
            "metadata": metadata or {},
            "created_at": datetime.now(timezone.utc),
        })
        return event_id

    async def get_session_timeline(self, operator_id: str, session_id: str, limit: int = 50) -> List[Dict[str, Any]]:
        db = get_db()
        docs = (
            await db.interactions.find({"operator_id": operator_id, "session_id": session_id}, {"_id": 0})
            .sort("created_at", 1)
            .limit(limit)
            .to_list(length=limit)
        )
        for d in docs:
            if isinstance(d.get("created_at"), datetime):
                d["created_at"] = d["created_at"].isoformat()
        return docs

    async def get_lead_timeline(self, operator_id: str, lead_id: str, limit: int = 50) -> List[Dict[str, Any]]:
        db = get_db()
        docs = (
            await db.interactions.find({"operator_id": operator_id, "lead_id": lead_id}, {"_id": 0})
            .sort("created_at", 1)
            .limit(limit)
            .to_list(length=limit)
        )
        for d in docs:
            if isinstance(d.get("created_at"), datetime):
                d["created_at"] = d["created_at"].isoformat()
        return docs


timeline_service = TimelineService()
