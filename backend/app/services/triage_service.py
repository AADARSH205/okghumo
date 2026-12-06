import re
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, Optional

from fastapi import HTTPException, status

from app.core.config import get_settings
from app.db.mongo import get_db


class TriageService:
    async def log_owner_action(
        self,
        *,
        operator_id: str,
        owner_username: str,
        action_type: str,
        target_id: str,
        note: str = "",
        is_simulated: bool = False,
        metadata: Optional[Dict[str, Any]] = None,
    ) -> str:
        db = get_db()
        action_id = f"ACTN_{uuid.uuid4().hex[:10].upper()}"
        await db.owner_actions.insert_one({
            "operator_id": operator_id,
            "action_id": action_id,
            "owner_username": owner_username,
            "action_type": action_type,
            "target_id": target_id,
            "note": note,
            "is_simulated": is_simulated,
            "metadata": metadata or {},
            "created_at": datetime.now(timezone.utc),
        })
        return action_id

    async def assign_triage(
        self,
        *,
        operator_id: Optional[str] = None,
        triage_id: str,
        assigned_to: str,
        owner_username: str,
    ) -> Dict[str, Any]:
        db = get_db()
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id
        now = datetime.now(timezone.utc)

        res = await db.triage_items.update_one(
            {"operator_id": op_id, "triage_id": triage_id},
            {"$set": {"assigned_to": assigned_to, "status": "ASSIGNED", "updated_at": now}},
        )
        if res.matched_count == 0:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Triage item not found.")

        await self.log_owner_action(
            operator_id=op_id,
            owner_username=owner_username,
            action_type="TRIAGE_ASSIGN",
            target_id=triage_id,
            note=f"Assigned to {assigned_to}",
        )
        return {"status": "ASSIGNED", "triage_id": triage_id, "assigned_to": assigned_to}

    async def resolve_triage(
        self,
        *,
        operator_id: Optional[str] = None,
        triage_id: str,
        note: str,
        action: str,
        owner_username: str,
    ) -> Dict[str, Any]:
        db = get_db()
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id
        now = datetime.now(timezone.utc)

        res = await db.triage_items.update_one(
            {"operator_id": op_id, "triage_id": triage_id},
            {"$set": {"status": "RESOLVED", "updated_at": now}},
        )
        if res.matched_count == 0:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Triage item not found.")

        await self.log_owner_action(
            operator_id=op_id,
            owner_username=owner_username,
            action_type=f"TRIAGE_RESOLVE_{action}",
            target_id=triage_id,
            note=note,
        )
        return {"status": "RESOLVED", "triage_id": triage_id}

    async def log_knowledge_gap(
        self,
        *,
        operator_id: Optional[str] = None,
        question: str,
        enquiry_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        db = get_db()
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id
        now = datetime.now(timezone.utc)
        norm_q = question.strip()

        existing = await db.knowledge_gaps.find_one(
            {"operator_id": op_id, "question": {"$regex": f"^{re.escape(norm_q[:40])}", "$options": "i"}}
        )
        if existing:
            upd: Dict[str, Any] = {
                "$inc": {"occurrence_count": 1},
                "$set": {"updated_at": now},
            }
            if enquiry_id:
                upd["$addToSet"] = {"affected_enquiries": enquiry_id}
            await db.knowledge_gaps.update_one({"_id": existing["_id"]}, upd)
            return {"gap_id": existing["gap_id"], "status": existing["status"], "deduplicated": True}

        gap_id = f"GAP_{uuid.uuid4().hex[:8].upper()}"
        await db.knowledge_gaps.insert_one({
            "operator_id": op_id,
            "gap_id": gap_id,
            "question": norm_q,
            "affected_enquiries": [enquiry_id] if enquiry_id else [],
            "occurrence_count": 1,
            "status": "PENDING",
            "draft_answer": None,
            "created_at": now,
            "updated_at": now,
        })
        return {"gap_id": gap_id, "status": "PENDING", "deduplicated": False}


triage_service = TriageService()
