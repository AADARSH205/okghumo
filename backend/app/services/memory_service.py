from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from app.core.config import get_settings
from app.db.mongo import get_db


class MemoryService:
    async def assemble_context(
        self,
        *,
        operator_id: Optional[str] = None,
        lead_id: str,
        session_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        db = get_db()
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id

        # Strictly scoped to (operator_id, lead_id) — never leaks across customers
        lead = await db.leads.find_one(
            {"operator_id": op_id, "lead_id": lead_id},
            {"_id": 0},
        )
        active_holds = await db.holds.find(
            {"operator_id": op_id, "lead_id": lead_id, "status": "ACTIVE"},
            {"_id": 0},
        ).to_list(length=5)

        bookings = await db.bookings.find(
            {"operator_id": op_id, "lead_id": lead_id},
            {"_id": 0},
        ).sort("created_at", -1).limit(5).to_list(length=5)

        recent_events: List[Dict[str, Any]] = []
        if session_id:
            recent_events = await db.interactions.find(
                {"operator_id": op_id, "lead_id": lead_id, "session_id": session_id},
                {"_id": 0, "event_id": 1, "session_id": 1, "event_type": 1, "actor": 1, "content": 1, "created_at": 1},
            ).sort("created_at", -1).limit(10).to_list(length=10)
        if not recent_events:
            recent_events = await db.interactions.find(
                {"operator_id": op_id, "lead_id": lead_id},
                {"_id": 0, "event_id": 1, "session_id": 1, "event_type": 1, "actor": 1, "content": 1, "created_at": 1},
            ).sort("created_at", -1).limit(10).to_list(length=10)
        recent_events.reverse()

        now = datetime.now(timezone.utc)
        approved_faqs = await db.operator_faqs.find(
            {"operator_id": op_id, "status": "APPROVED"},
            {"_id": 0, "faq_id": 1, "question": 1, "answer": 1, "keywords": 1, "activity_scope": 1, "version": 1},
        ).to_list(length=50)

        # Exclude expired rules from verified_rules so AI never uses outdated versions
        expired_rules = {
            r["rule_id"]
            for r in await db.verified_rules.find(
                {"operator_id": op_id, "expires_at": {"$lt": now}},
                {"rule_id": 1},
            ).to_list(length=50)
        }
        if expired_rules:
            approved_faqs = [f for f in approved_faqs if f.get("faq_id") not in expired_rules]

        return {
            "operator_id": op_id,
            "lead_id": lead_id,
            "session_id": session_id,
            "customer": {
                "name": lead.get("name", "Guest") if lead else "Guest",
                "preferred_lang": lead.get("preferred_lang", "hinglish") if lead else "hinglish",
                "do_not_call": bool(lead.get("do_not_call", False)) if lead else False,
                "rolling_profile": lead.get("rolling_profile", "") if lead else "",
                "active_intent": lead.get("active_intent", {}) if lead else {},
                "latest_summaries": lead.get("latest_summaries", []) if lead else [],
                "pending_followups": lead.get("pending_followups", []) if lead else [],
            },
            "active_holds": active_holds,
            "recent_bookings": bookings,
            "recent_interactions": recent_events,
            "approved_faqs": approved_faqs,
        }

    async def update_memory(
        self,
        *,
        operator_id: Optional[str] = None,
        lead_id: str,
        summary: Optional[str] = None,
        active_intent: Optional[Dict[str, Any]] = None,
        followup: Optional[str] = None,
    ) -> None:
        db = get_db()
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id
        now = datetime.now(timezone.utc)

        update_ops: Dict[str, Any] = {"$set": {"updated_at": now}}
        if active_intent is not None:
            update_ops["$set"]["active_intent"] = active_intent
        if summary:
            update_ops["$push"] = {
                "latest_summaries": {"$each": [summary], "$slice": -5}
            }
        if followup:
            update_ops.setdefault("$addToSet", {})["pending_followups"] = followup

        await db.leads.update_one({"operator_id": op_id, "lead_id": lead_id}, update_ops)


memory_service = MemoryService()
