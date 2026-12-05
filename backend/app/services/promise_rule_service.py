import re
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from fastapi import HTTPException, status
from motor.motor_asyncio import AsyncIOMotorClientSession

from app.core.config import get_settings
from app.db.mongo import get_db, run_transaction
from app.services.triage_service import triage_service

_PROMISE_PATTERNS = (
    (
        "CALLBACK",
        re.compile(
            r"(?:\b(?:call you back|owner can personally review|reach out|callback|get back to you|"
            r"sampark|baat karenge|connect karenge|jaldi.*update|personal review)\b|"
            r"(?:संपर्क|बात करेंगे|कॉल बैक|अपडेट देंगे))",
            re.I,
        ),
    ),
    (
        "AVAILABILITY_CHECK",
        re.compile(
            r"(?:\b(?:confirm seat availability|check availability|check.*slots|slots check|seat.*check)\b|"
            r"(?:उपलब्धता|स्लॉट्स? चेक))",
            re.I,
        ),
    ),
    (
        "SAFETY_CHECK",
        re.compile(
            r"(?:\b(?:check the safety|verify.*safety|medical clearance|safety review|"
            r"verify karke|review karke|operator.*review)\b|"
            r"(?:समीक्षा|सुरक्षा\s+जांच|मेडिकल.*क्लीयरेंस|सत्यापित\s+कर(?:के|ने)))",
            re.I,
        ),
    ),
    ("BOOKING_CONFIRMATION", re.compile(r"\b(?:send.*booking confirmation|confirm.*booking)\b", re.I)),
    ("RESCHEDULE_ARRANGEMENT", re.compile(r"\b(?:arrange another batch|reschedul|move to 9 am)\b", re.I)),
)


def _iso(val: Any) -> Any:
    if isinstance(val, datetime):
        return val.isoformat()
    return val


def _clean_doc(doc: Dict[str, Any]) -> Dict[str, Any]:
    doc.pop("_id", None)
    for k, v in list(doc.items()):
        if isinstance(v, datetime):
            doc[k] = v.isoformat()
    return doc


class PromiseRuleService:
    async def record_promise(
        self,
        *,
        operator_id: Optional[str] = None,
        lead_id: str,
        customer_name: str,
        customer_phone: str,
        category: str,
        promise_text: str,
        activity_name: str = "16 KM - River Rafting",
        booking_id: Optional[str] = None,
        source_ref: str = "chat",
        priority: str = "MEDIUM",
        owner_name: str = "Base Camp Operator",
        deadline_hours: int = 2,
    ) -> Dict[str, Any]:
        db = get_db()
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id
        now = datetime.now(timezone.utc)
        dedupe_key = f"{lead_id}:{category}:{booking_id or source_ref}"

        existing = await db.promises.find_one({"operator_id": op_id, "dedupe_key": dedupe_key}, {"_id": 0})
        if existing:
            return {**existing, "deduplicated": True}

        promise_id = f"PRM_{uuid.uuid4().hex[:8].upper()}"
        doc = {
            "operator_id": op_id,
            "promise_id": promise_id,
            "dedupe_key": dedupe_key,
            "lead_id": lead_id,
            "customer_name": customer_name,
            "customer_phone": customer_phone,
            "activity_name": activity_name,
            "booking_id": booking_id,
            "category": category,
            "promise_text": promise_text[:280],
            "priority": priority,
            "promise_owner": owner_name,
            "status": "PENDING",
            "deadline_at": now + timedelta(hours=deadline_hours),
            "created_at": now,
            "updated_at": now,
        }
        await db.promises.insert_one(doc)
        return {**_clean_doc(doc), "deduplicated": False}

    async def extract_and_record_promises(
        self,
        *,
        operator_id: Optional[str] = None,
        lead_id: str,
        customer_name: str,
        customer_phone: str,
        reply_text: str,
        activity_name: str = "16 KM - River Rafting",
        booking_id: Optional[str] = None,
        channel: str = "chat",
    ) -> List[Dict[str, Any]]:
        recorded: List[Dict[str, Any]] = []
        for cat, rx in _PROMISE_PATTERNS:
            if rx.search(reply_text):
                res = await self.record_promise(
                    operator_id=operator_id,
                    lead_id=lead_id,
                    customer_name=customer_name,
                    customer_phone=customer_phone,
                    category=cat,
                    promise_text=reply_text,
                    activity_name=activity_name,
                    booking_id=booking_id,
                    source_ref=channel,
                    priority="HIGH" if cat in ("SAFETY_CHECK", "CALLBACK") else "MEDIUM",
                )
                recorded.append(res)
        return recorded

    async def get_promise_board(
        self,
        *,
        operator_id: Optional[str] = None,
        filter_type: str = "all",
    ) -> Dict[str, Any]:
        db = get_db()
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id
        now = datetime.now(timezone.utc)

        leads = await db.leads.find({"operator_id": op_id}, {"_id": 0}).to_list(length=300)
        lead_map = {l["lead_id"]: l for l in leads}
        slots = await db.slots.find({"operator_id": op_id}, {"_id": 0}).to_list(length=100)
        slot_map = {s["slot_id"]: s for s in slots}
        activities = await db.activities.find({"operator_id": op_id}, {"_id": 0}).to_list(length=100)
        act_map = {a["activity_id"]: a for a in activities}

        # 1. Pending Callbacks (triage NEEDS_OWNER_CALL + rescue CALLBACK_REQUESTED + promise CALLBACK)
        triage_items = await db.triage_items.find({"operator_id": op_id}).sort("created_at", -1).to_list(length=150)
        rescue_cases = await db.rescue_cases.find({"operator_id": op_id}).to_list(length=150)
        promises = await db.promises.find({"operator_id": op_id}).sort("created_at", -1).to_list(length=200)

        callbacks: List[Dict[str, Any]] = []
        seen_cb_leads = set()
        for t in triage_items:
            if t.get("group") == "NEEDS_OWNER_CALL" and t.get("status") != "RESOLVED":
                seen_cb_leads.add(t["lead_id"])
                callbacks.append({
                    "id": t["triage_id"],
                    "source": "triage",
                    "lead_id": t["lead_id"],
                    "customer_name": t.get("customer_name", "Guest"),
                    "phone": t.get("customer_phone", ""),
                    "activity": t.get("requested_activity", "16 KM - River Rafting"),
                    "booking_id": None,
                    "reason": t.get("why_human_needed") or t.get("ai_summary", "Operator callback required"),
                    "deadline": _iso(t.get("updated_at")),
                    "promise_owner": t.get("assigned_to") or "Base Camp Operator",
                    "status": t.get("status", "OPEN"),
                    "priority": "HIGH",
                })
        for p in promises:
            if p.get("category") == "CALLBACK" and p.get("status") != "COMPLETED" and p["lead_id"] not in seen_cb_leads:
                callbacks.append({
                    "id": p["promise_id"],
                    "source": "promise",
                    "lead_id": p["lead_id"],
                    "customer_name": p.get("customer_name", "Guest"),
                    "phone": p.get("customer_phone", ""),
                    "activity": p.get("activity_name", "Adventure"),
                    "booking_id": p.get("booking_id"),
                    "reason": p.get("promise_text", "Callback promised"),
                    "deadline": _iso(p.get("deadline_at")),
                    "promise_owner": p.get("promise_owner", "Base Camp Operator"),
                    "status": p.get("status", "PENDING"),
                    "priority": p.get("priority", "HIGH"),
                })

        # 2. Group-Size Holds (ACTIVE temporary holds — never treated as confirmed bookings)
        active_holds = await db.holds.find({"operator_id": op_id, "status": "ACTIVE"}).sort("created_at", -1).to_list(length=100)
        holds_board: List[Dict[str, Any]] = []
        for h in active_holds:
            lead = lead_map.get(h["lead_id"], {})
            slot = slot_map.get(h["slot_id"], {})
            act = act_map.get(h.get("activity_id") or slot.get("activity_id", ""), {})
            seats = int(h.get("seats", 1))
            price_per = int(slot.get("price_per_person") or act.get("price_per_person") or 1000)
            holds_board.append({
                "hold_id": h["hold_id"],
                "lead_id": h["lead_id"],
                "customer_name": lead.get("name", "Guest"),
                "phone": lead.get("phone", ""),
                "current_group_size": seats,
                "requested_group_size": lead.get("active_intent", {}).get("party_size", seats),
                "activity": act.get("name", "16 KM - River Rafting"),
                "slot_id": h["slot_id"],
                "batch_label": slot.get("label", h["slot_id"]),
                "available_seats": int(slot.get("available", 0)),
                "expires_at": _iso(h.get("expires_at")),
                "estimated_revenue_inr": int(h.get("total_price", seats * price_per)),
                "is_confirmed_booking": False,
            })

        # 3. Health & Safety Alarms (RBAC owner-protected)
        screenings = await db.safety_screenings.find(
            {"operator_id": op_id, "decision": {"$in": ["REVIEW", "BLOCKED"]}}
        ).sort("created_at", -1).to_list(length=100)
        safety_alarms: List[Dict[str, Any]] = []
        for s in screenings:
            lead = lead_map.get(s["lead_id"], {})
            act = act_map.get(s.get("activity_id", ""), {})
            dec = s.get("decision", "REVIEW")
            safety_alarms.append({
                "screening_id": s["screening_id"],
                "lead_id": s["lead_id"],
                "customer_name": lead.get("name", "Guest"),
                "phone": lead.get("phone", ""),
                "activity": act.get("name", s.get("activity_id", "")),
                "booking_id": s.get("booking_id"),
                "issue_category": s.get("rule_triggered") or "SAFETY_POLICY",
                "missing_info": "Medical / Weight clearance" if dec == "REVIEW" else "Eligibility criteria unmet",
                "severity": "HIGH" if dec == "REVIEW" else "MEDIUM",
                "verification_status": s.get("resolution_status") or ("NEEDS_REVIEW" if dec == "REVIEW" else "BLOCKED"),
                "reason": s.get("reason", ""),
            })

        # 4. Revenue at Risk (Deduplicated using booking_id / hold_id sets)
        bookings = await db.bookings.find({"operator_id": op_id}).to_list(length=300)
        confirmed_revenue = 0
        pending_booking_value = 0
        cancelled_awaiting_value = 0
        recovery_value = 0

        rescue_by_bk = {c["booking_id"]: c for c in rescue_cases}
        for bk in bookings:
            bk_id = bk["booking_id"]
            val = int(bk.get("total_price", 0))
            st = bk.get("status", "CONFIRMED")
            rc = rescue_by_bk.get(bk_id)
            if rc:
                if rc["status"] == "REBOOKED":
                    recovery_value += val
                    confirmed_revenue += val
                elif rc["status"] not in ("CALLBACK_COMPLETED", "REFUNDED"):
                    cancelled_awaiting_value += val
            elif st in ("CONFIRMED", "RESCHEDULED"):
                if bk.get("payment_status") == "PAID_FULL":
                    confirmed_revenue += val
                else:
                    # 10% deposit paid -> remaining 90% pending collection at desk
                    paid_part = round(val * 0.1)
                    confirmed_revenue += paid_part
                    pending_booking_value += (val - paid_part)

        unconfirmed_hold_value = sum(h["estimated_revenue_inr"] for h in holds_board)
        total_revenue_at_risk = pending_booking_value + cancelled_awaiting_value + unconfirmed_hold_value

        # 5. Unresolved Knowledge Gaps & Verified Rules
        gaps = [_clean_doc(g) for g in await db.knowledge_gaps.find({"operator_id": op_id}).sort("created_at", -1).to_list(length=100)]
        rules = [_clean_doc(r) for r in await db.verified_rules.find({"operator_id": op_id}).sort("updated_at", -1).to_list(length=100)]
        unresolved_safety_q = sum(1 for g in gaps if g.get("status") == "PENDING")

        clean_promises = [_clean_doc(p) for p in promises]
        promises_completed = sum(1 for p in clean_promises if p.get("status") == "COMPLETED")

        # Apply dashboard filter
        ft = (filter_type or "all").lower()
        filtered_callbacks = callbacks
        filtered_holds = holds_board
        filtered_safety = safety_alarms
        filtered_promises = clean_promises

        if ft == "pending":
            filtered_callbacks = [c for c in callbacks if c["status"] != "RESOLVED"]
            filtered_promises = [p for p in clean_promises if p["status"] != "COMPLETED"]
        elif ft == "high_risk":
            filtered_callbacks = [c for c in callbacks if c["priority"] == "HIGH"]
            filtered_safety = [s for s in safety_alarms if s["severity"] == "HIGH"]
            filtered_promises = [p for p in clean_promises if p["priority"] == "HIGH" and p["status"] != "COMPLETED"]
        elif ft == "callbacks":
            filtered_holds = []
            filtered_safety = []
        elif ft == "safety":
            filtered_callbacks = []
            filtered_holds = []
        elif ft == "holds":
            filtered_callbacks = []
            filtered_safety = []
        elif ft == "resolved":
            filtered_promises = [p for p in clean_promises if p["status"] == "COMPLETED"]
            filtered_safety = [s for s in safety_alarms if s["verification_status"] == "RESOLVED"]
            filtered_callbacks = []
            filtered_holds = []

        return {
            "summary": {
                "promises_created": len(clean_promises),
                "promises_completed": promises_completed,
                "pending_callbacks": len(callbacks),
                "group_size_holds": len(holds_board),
                "unresolved_safety_questions": unresolved_safety_q,
                "estimated_revenue_at_risk_inr": total_revenue_at_risk,
            },
            "revenue": {
                "total_revenue_at_risk_inr": total_revenue_at_risk,
                "pending_booking_value_inr": pending_booking_value,
                "cancelled_awaiting_resolution_inr": cancelled_awaiting_value,
                "recovery_value_inr": recovery_value,
                "unconfirmed_hold_value_inr": unconfirmed_hold_value,
                "confirmed_revenue_inr": confirmed_revenue,
            },
            "pending_callbacks": filtered_callbacks,
            "group_size_holds": filtered_holds,
            "safety_alarms": filtered_safety,
            "promises": filtered_promises,
            "knowledge_gaps": gaps,
            "verified_rules": rules,
            "generated_at": now.isoformat(),
        }

    async def complete_promise(self, *, operator_id: Optional[str], promise_id: str, owner_username: str) -> Dict[str, Any]:
        db = get_db()
        op_id = operator_id or get_settings().default_operator_id
        now = datetime.now(timezone.utc)
        res = await db.promises.update_one(
            {"operator_id": op_id, "promise_id": promise_id},
            {"$set": {"status": "COMPLETED", "completed_by": owner_username, "updated_at": now}},
        )
        if res.matched_count == 0:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Promise not found.")
        await triage_service.log_owner_action(
            operator_id=op_id,
            owner_username=owner_username,
            action_type="PROMISE_COMPLETE",
            target_id=promise_id,
            note="Marked customer promise completed.",
        )
        return {"promise_id": promise_id, "status": "COMPLETED"}

    async def confirm_hold_to_booking(self, *, operator_id: Optional[str], hold_id: str, owner_username: str) -> Dict[str, Any]:
        db = get_db()
        op_id = operator_id or get_settings().default_operator_id
        now = datetime.now(timezone.utc)
        hold = await db.holds.find_one({"operator_id": op_id, "hold_id": hold_id, "status": "ACTIVE"})
        if not hold:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Active hold not found.")

        booking_id = f"BK_{uuid.uuid4().hex[:8].upper()}"

        async def _txn(session: AsyncIOMotorClientSession) -> Dict[str, Any]:
            seats = int(hold["seats"])
            await db.holds.update_one(
                {"operator_id": op_id, "hold_id": hold_id},
                {"$set": {"status": "CONVERTED", "updated_at": now}},
                session=session,
            )
            await db.slots.update_one(
                {"operator_id": op_id, "slot_id": hold["slot_id"]},
                {"$inc": {"held_seats": -seats, "confirmed_seats": seats, "version": 1}},
                session=session,
            )
            await db.bookings.insert_one({
                "operator_id": op_id,
                "booking_id": booking_id,
                "lead_id": hold["lead_id"],
                "slot_id": hold["slot_id"],
                "activity_id": hold["activity_id"],
                "seats": seats,
                "total_price": int(hold["total_price"]),
                "status": "CONFIRMED",
                "payment_status": "PAID_10_PERCENT",
                "created_at": now,
                "updated_at": now,
            }, session=session)
            return {"booking_id": booking_id, "seats": seats}

        res = await run_transaction(_txn)
        call_id = str(hold.get("call_id") or "")
        or_clauses: List[Dict[str, Any]] = [{"hold_id": hold_id}]
        if call_id:
            or_clauses.append({"enquiry_id": f"ENQ_{call_id}"})
        await db.enquiries.update_one(
            {"operator_id": op_id, "$or": or_clauses},
            {
                "$set": {
                    "status": "CONVERTED",
                    "intent_stage": "CONFIRMED",
                    "booking_id": booking_id,
                    "hold_id": hold_id,
                    "updated_at": datetime.now(timezone.utc),
                }
            },
        )
        from app.services.group_passport_service import group_passport_service

        passport = await group_passport_service.ensure_group_passport(
            operator_id=op_id,
            booking_id=booking_id,
            send_whatsapp=True,
        )
        await triage_service.log_owner_action(
            operator_id=op_id,
            owner_username=owner_username,
            action_type="HOLD_CONFIRMED",
            target_id=hold_id,
            note=f"Converted hold {hold_id} into confirmed booking {booking_id}.",
        )
        return {"hold_id": hold_id, "status": "CONFIRMED", "passport_token": passport["passport_token"], **res}

    async def release_hold(self, *, operator_id: Optional[str], hold_id: str, owner_username: str) -> Dict[str, Any]:
        db = get_db()
        op_id = operator_id or get_settings().default_operator_id
        now = datetime.now(timezone.utc)
        hold = await db.holds.find_one({"operator_id": op_id, "hold_id": hold_id, "status": "ACTIVE"})
        if not hold:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Active hold not found.")

        async def _txn(session: AsyncIOMotorClientSession) -> None:
            seats = int(hold["seats"])
            await db.holds.update_one(
                {"operator_id": op_id, "hold_id": hold_id},
                {"$set": {"status": "RELEASED", "updated_at": now}},
                session=session,
            )
            await db.slots.update_one(
                {"operator_id": op_id, "slot_id": hold["slot_id"]},
                {"$inc": {"held_seats": -seats, "available": seats, "version": 1}},
                session=session,
            )

        await run_transaction(_txn)
        await triage_service.log_owner_action(
            operator_id=op_id,
            owner_username=owner_username,
            action_type="HOLD_RELEASED",
            target_id=hold_id,
            note=f"Released hold {hold_id} seats back to open inventory.",
        )
        return {"hold_id": hold_id, "status": "RELEASED"}

    async def handle_safety_alarm(
        self,
        *,
        operator_id: Optional[str],
        screening_id: str,
        action: str,
        owner_username: str,
        note: str = "",
    ) -> Dict[str, Any]:
        db = get_db()
        op_id = operator_id or get_settings().default_operator_id
        now = datetime.now(timezone.utc)
        status_map = {"REVIEW": "IN_REVIEW", "RESOLVE": "RESOLVED", "ESCALATE": "ESCALATED"}
        next_status = status_map.get(action.upper(), "IN_REVIEW")
        res = await db.safety_screenings.update_one(
            {"operator_id": op_id, "screening_id": screening_id},
            {"$set": {"resolution_status": next_status, "reviewed_by": owner_username, "review_note": note, "updated_at": now}},
        )
        if res.matched_count == 0:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Safety alarm not found.")
        await triage_service.log_owner_action(
            operator_id=op_id,
            owner_username=owner_username,
            action_type=f"SAFETY_ALARM_{action.upper()}",
            target_id=screening_id,
            note=note or f"Updated safety alarm to {next_status}.",
        )
        return {"screening_id": screening_id, "verification_status": next_status}

    async def teach_rule(
        self,
        *,
        operator_id: Optional[str] = None,
        gap_id: Optional[str] = None,
        rule_id: Optional[str] = None,
        title: str,
        content: str,
        category: str = "operations",
        activity_scope: str = "ALL",
        business_scope: str = "ALL",
        action: str = "APPROVE",
        owner_username: str,
        is_ai_generated: bool = False,
        overwrite_conflict: bool = False,
        expected_version: Optional[int] = None,
        expires_days: Optional[int] = None,
    ) -> Dict[str, Any]:
        """1-Tap Rule Teaching with governance, conflict detection, versioning & safety lock."""
        db = get_db()
        op_id = operator_id or get_settings().default_operator_id
        now = datetime.now(timezone.utc)
        act_upper = action.upper()

        # Critical safety rules cannot be auto-approved by AI
        if is_ai_generated and category.lower() == "safety" and act_upper == "APPROVE":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Safety rules drafted by AI require explicit human owner approval and cannot be auto-approved.",
            )

        if act_upper == "REJECT":
            if gap_id:
                await db.knowledge_gaps.update_one(
                    {"operator_id": op_id, "gap_id": gap_id},
                    {"$set": {"status": "REJECTED", "updated_at": now}},
                )
            if rule_id:
                await db.verified_rules.update_one(
                    {"operator_id": op_id, "rule_id": rule_id},
                    {"$set": {"status": "REJECTED", "updated_at": now}},
                )
            return {"status": "REJECTED", "gap_id": gap_id, "rule_id": rule_id}

        if act_upper == "EXPERT_REVIEW":
            if gap_id:
                await db.knowledge_gaps.update_one(
                    {"operator_id": op_id, "gap_id": gap_id},
                    {"$set": {"status": "EXPERT_REVIEW", "updated_at": now}},
                )
            return {"status": "EXPERT_REVIEW", "gap_id": gap_id}

        # Conflict check before approving a new rule
        if not overwrite_conflict:
            conflict = await db.verified_rules.find_one({
                "operator_id": op_id,
                "status": "APPROVED",
                "category": category,
                "activity_scope": activity_scope,
                "rule_id": {"$ne": rule_id},
            })
            if conflict:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=(
                        f"Conflicting verified rule {conflict['rule_id']} (v{conflict['version']}) exists for "
                        f"{activity_scope}/{category}. Pass overwrite_conflict=true to archive the older rule."
                    ),
                )

        if overwrite_conflict:
            await db.verified_rules.update_many(
                {
                    "operator_id": op_id,
                    "status": "APPROVED",
                    "category": category,
                    "activity_scope": activity_scope,
                    "rule_id": {"$ne": rule_id},
                },
                {"$set": {"status": "ARCHIVED", "updated_at": now}},
            )

        if rule_id:
            existing = await db.verified_rules.find_one({"operator_id": op_id, "rule_id": rule_id})
            if not existing:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Rule not found.")
            if expected_version is not None and int(existing["version"]) != int(expected_version):
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Another owner updated this rule concurrently; reload and review the latest version.",
                )
            new_ver = int(existing["version"]) + 1
            await db.verified_rules.update_one(
                {"operator_id": op_id, "rule_id": rule_id},
                {
                    "$set": {
                        "title": title,
                        "content": content,
                        "category": category,
                        "activity_scope": activity_scope,
                        "business_scope": business_scope,
                        "status": "APPROVED",
                        "version": new_ver,
                        "approved_by": owner_username,
                        "approved_at": now,
                        "expires_at": now + timedelta(days=expires_days) if expires_days else None,
                        "updated_at": now,
                    }
                },
            )
            final_rule_id = rule_id
            version = new_ver
        else:
            final_rule_id = f"RULE_{uuid.uuid4().hex[:8].upper()}"
            version = 1
            await db.verified_rules.insert_one({
                "operator_id": op_id,
                "rule_id": final_rule_id,
                "title": title,
                "content": content,
                "category": category,
                "activity_scope": activity_scope,
                "business_scope": business_scope,
                "status": "APPROVED",
                "version": version,
                "created_by": owner_username,
                "approved_by": owner_username,
                "approved_at": now,
                "expires_at": now + timedelta(days=expires_days) if expires_days else None,
                "created_at": now,
                "updated_at": now,
            })

        # Sync into operator_faqs & mark knowledge gap APPROVED so AI Receptionist & WhatsApp retrieve it immediately
        keywords = [w for w in re.findall(r"[a-z0-9]+", title.lower()) if len(w) > 3][:8]
        await db.operator_faqs.update_one(
            {"operator_id": op_id, "faq_id": final_rule_id},
            {
                "$set": {
                    "operator_id": op_id,
                    "faq_id": final_rule_id,
                    "question": title,
                    "answer": content,
                    "keywords": keywords,
                    "category": category,
                    "activity_scope": activity_scope,
                    "version": version,
                    "status": "APPROVED",
                    "approved_by": owner_username,
                    "approved_at": now,
                }
            },
            upsert=True,
        )
        if gap_id:
            await db.knowledge_gaps.update_one(
                {"operator_id": op_id, "gap_id": gap_id},
                {
                    "$set": {
                        "status": "APPROVED",
                        "draft_answer": content,
                        "rule_id": final_rule_id,
                        "approved_by": owner_username,
                        "approved_at": now,
                        "updated_at": now,
                    }
                },
            )

        await triage_service.log_owner_action(
            operator_id=op_id,
            owner_username=owner_username,
            action_type="RULE_APPROVED",
            target_id=final_rule_id,
            note=f"Approved v{version} rule for {activity_scope}/{category}: {title[:60]}",
        )
        return {
            "rule_id": final_rule_id,
            "version": version,
            "status": "APPROVED",
            "approved_by": owner_username,
            "activity_scope": activity_scope,
            "category": category,
        }


promise_rule_service = PromiseRuleService()
