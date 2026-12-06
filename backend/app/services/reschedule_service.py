import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional
from zoneinfo import ZoneInfo

from fastapi import HTTPException, status
from motor.motor_asyncio import AsyncIOMotorClientSession

from app.core.config import get_settings
from app.db.mongo import get_db, run_transaction
from app.services.triage_service import triage_service

IST = ZoneInfo("Asia/Kolkata")
APPROVED_RIVER_TRIGGER_SOURCES = {
    "CWC_GAUGE_VERIFIED",
    "OPERATOR_FIELD_VERIFIED",
    "SINGLE_WINDOW_ALERT",
}


class RescheduleService:
    async def preview_cancellation(
        self,
        *,
        operator_id: Optional[str] = None,
        slot_id: str,
        reason: str,
        owner_username: str,
    ) -> Dict[str, Any]:
        db = get_db()
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id
        now = datetime.now(timezone.utc)

        source_slot = await db.slots.find_one({"operator_id": op_id, "slot_id": slot_id}, {"_id": 0})
        if not source_slot:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Slot {slot_id} not found.")

        bookings = await db.bookings.find(
            {"operator_id": op_id, "slot_id": slot_id, "status": "CONFIRMED"},
            {"_id": 0},
        ).sort("seats", -1).to_list(length=50)

        candidate_slots = await db.slots.find(
            {
                "operator_id": op_id,
                "activity_id": source_slot["activity_id"],
                "slot_id": {"$ne": slot_id},
                "status": "OPEN",
                "starts_at": {"$gt": source_slot["starts_at"]},
            },
            {"_id": 0},
        ).sort("starts_at", 1).to_list(length=50)

        # Simulate whole-group allocation without mutating DB
        simulated_avail = {s["slot_id"]: int(s["available"]) for s in candidate_slots}
        slot_labels = {s["slot_id"]: s["label"] for s in candidate_slots}

        plan_items: List[Dict[str, Any]] = []
        for bk in bookings:
            lead = await db.leads.find_one({"operator_id": op_id, "lead_id": bk["lead_id"]}, {"_id": 0})
            seats = int(bk["seats"])
            target_id: Optional[str] = None
            for cand in candidate_slots:
                cid = cand["slot_id"]
                if simulated_avail[cid] >= seats:
                    target_id = cid
                    simulated_avail[cid] -= seats
                    break

            if target_id:
                plan_items.append({
                    "booking_id": bk["booking_id"],
                    "lead_id": bk["lead_id"],
                    "customer_name": lead["name"] if lead else bk["lead_id"],
                    "do_not_call": bool(lead.get("do_not_call", False)) if lead else False,
                    "seats": seats,
                    "action": "MOVE_WHOLE_GROUP",
                    "target_slot_id": target_id,
                    "target_slot_label": slot_labels[target_id],
                    "reason": f"Fits {seats} seats in {slot_labels[target_id]}.",
                })
            else:
                plan_items.append({
                    "booking_id": bk["booking_id"],
                    "lead_id": bk["lead_id"],
                    "customer_name": lead["name"] if lead else bk["lead_id"],
                    "do_not_call": bool(lead.get("do_not_call", False)) if lead else False,
                    "seats": seats,
                    "action": "NEEDS_OWNER_CALL",
                    "target_slot_id": None,
                    "target_slot_label": None,
                    "reason": f"No remaining slot has {seats} contiguous seats available.",
                })

        job_id = f"RSCH_{uuid.uuid4().hex[:8].upper()}"
        preview_version = 1
        phrase = f"CONFIRM CANCEL {slot_id} V{preview_version}"

        job_doc = {
            "operator_id": op_id,
            "job_id": job_id,
            "source_slot_id": slot_id,
            "source_slot_label": source_slot["label"],
            "reason": reason,
            "preview_version": preview_version,
            "exact_confirmation_phrase": phrase,
            "status": "PREVIEWED",
            "plan": plan_items,
            "results": [],
            "created_by": owner_username,
            "created_at": now,
            "updated_at": now,
        }
        await db.reschedule_jobs.insert_one(job_doc)
        job_doc.pop("_id", None)
        job_doc["created_at"] = now.isoformat()
        job_doc["updated_at"] = now.isoformat()
        return job_doc

    async def execute_cancellation(
        self,
        *,
        operator_id: Optional[str] = None,
        job_id: str,
        confirmation_text: str,
        preview_version: int,
        owner_username: str,
    ) -> Dict[str, Any]:
        db = get_db()
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id

        job = await db.reschedule_jobs.find_one({"operator_id": op_id, "job_id": job_id})
        if not job:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Reschedule job not found.")

        if job["status"] == "COMPLETED":
            job.pop("_id", None)
            return job

        if int(preview_version) != int(job["preview_version"]):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Preview version mismatch; re-preview before executing.",
            )
        if confirmation_text.strip() != job["exact_confirmation_phrase"]:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Exact confirmation phrase required: '{job['exact_confirmation_phrase']}'",
            )

        now = datetime.now(timezone.utc)
        await db.reschedule_jobs.update_one(
            {"_id": job["_id"]},
            {"$set": {"status": "RUNNING", "updated_at": now}},
        )

        # Mark source slot as CANCELLED_WEATHER
        await db.slots.update_one(
            {"operator_id": op_id, "slot_id": job["source_slot_id"]},
            {"$set": {"status": "CANCELLED_WEATHER"}},
        )

        results: List[Dict[str, Any]] = list(job.get("results", []))
        processed_bks = {r["booking_id"] for r in results}

        for item in job["plan"]:
            # Check stop flag between group transactions
            fresh_job = await db.reschedule_jobs.find_one({"operator_id": op_id, "job_id": job_id})
            if fresh_job and fresh_job["status"] == "STOPPED":
                return {
                    "job_id": job_id,
                    "status": "STOPPED",
                    "results": results,
                    "message": "Batch execution stopped cleanly between group transactions.",
                }

            bk_id = item["booking_id"]
            if bk_id in processed_bks:
                continue

            if item["action"] == "MOVE_WHOLE_GROUP" and item["target_slot_id"]:
                async def _move_group(session: AsyncIOMotorClientSession) -> Dict[str, Any]:
                    seats = int(item["seats"])
                    target_id = item["target_slot_id"]
                    upd = await db.slots.update_one(
                        {"operator_id": op_id, "slot_id": target_id, "status": "OPEN", "available": {"$gte": seats}},
                        {"$inc": {"confirmed_seats": seats, "available": -seats, "version": 1}},
                        session=session,
                    )
                    if upd.modified_count != 1:
                        return {"booking_id": bk_id, "outcome": "NEEDS_OWNER_CALL", "reason": "Target slot capacity changed concurrently."}

                    await db.slots.update_one(
                        {"operator_id": op_id, "slot_id": job["source_slot_id"]},
                        {"$inc": {"confirmed_seats": -seats, "version": 1}},
                        session=session,
                    )
                    await db.bookings.update_one(
                        {"operator_id": op_id, "booking_id": bk_id},
                        {
                            "$set": {
                                "slot_id": target_id,
                                "rescheduled_from_slot_id": job["source_slot_id"],
                                "status": "RESCHEDULED",
                                "updated_at": datetime.now(timezone.utc),
                            }
                        },
                        session=session,
                    )
                    await db.group_passports.update_many(
                        {"operator_id": op_id, "booking_id": bk_id},
                        {"$set": {"slot_id": target_id, "updated_at": datetime.now(timezone.utc)}},
                        session=session,
                    )
                    await db.passport_participants.update_many(
                        {"operator_id": op_id, "booking_id": bk_id},
                        {"$set": {"slot_id": target_id, "updated_at": datetime.now(timezone.utc)}},
                        session=session,
                    )
                    return {
                        "booking_id": bk_id,
                        "lead_id": item["lead_id"],
                        "customer_name": item["customer_name"],
                        "seats": seats,
                        "outcome": "RESCHEDULED",
                        "target_slot_id": target_id,
                        "target_slot_label": item["target_slot_label"],
                    }

                res = await run_transaction(_move_group)
                if res["outcome"] == "RESCHEDULED":
                    lead_doc = await db.leads.find_one({"operator_id": op_id, "lead_id": item["lead_id"]})
                    phone = (lead_doc or {}).get("phone", "")
                    if phone and not item.get("do_not_call"):
                        try:
                            from app.services.whatsapp_service import whatsapp_service

                            wa_res = await whatsapp_service.send_provider_message(
                                to_phone=phone,
                                body_text=(
                                    f"Operator-approved safety update ({job['reason']}): your booking {bk_id} "
                                    f"({item['seats']} seats) has been moved to {item['target_slot_label']}."
                                ),
                            )
                            res["notification_status"] = "SENT" if wa_res.get("delivered") else "FAILED"
                        except Exception:
                            res["notification_status"] = "FAILED"
                    else:
                        res["notification_status"] = "SKIPPED_DNC_OR_NO_PHONE"
                results.append(res)
                if res["outcome"] == "NEEDS_OWNER_CALL":
                    await self._create_unmovable_triage(op_id, item, res["reason"])
            else:
                await self._create_unmovable_triage(op_id, item, item["reason"])
                results.append({
                    "booking_id": bk_id,
                    "lead_id": item["lead_id"],
                    "customer_name": item["customer_name"],
                    "seats": item["seats"],
                    "outcome": "NEEDS_OWNER_CALL",
                    "reason": item["reason"],
                })

            await db.reschedule_jobs.update_one(
                {"operator_id": op_id, "job_id": job_id},
                {"$set": {"results": results, "updated_at": datetime.now(timezone.utc)}},
            )

        await db.reschedule_jobs.update_one(
            {"operator_id": op_id, "job_id": job_id},
            {"$set": {"status": "COMPLETED", "results": results, "updated_at": datetime.now(timezone.utc)}},
        )
        await triage_service.log_owner_action(
            operator_id=op_id,
            owner_username=owner_username,
            action_type="BATCH_RESCHEDULE_EXECUTE",
            target_id=job_id,
            note=f"Cancelled {job['source_slot_id']}: {len(results)} groups processed.",
        )
        try:
            from app.api.ws import ws_manager

            await ws_manager.broadcast(
                "manifest_updated",
                {"job_id": job_id, "source_slot_id": job["source_slot_id"], "results_count": len(results)},
            )
        except Exception:
            pass

        return {
            "job_id": job_id,
            "source_slot_id": job["source_slot_id"],
            "status": "COMPLETED",
            "results": results,
        }

    async def _create_unmovable_triage(self, op_id: str, item: Dict[str, Any], reason: str) -> None:
        db = get_db()
        now = datetime.now(timezone.utc)
        lead = await db.leads.find_one({"operator_id": op_id, "lead_id": item["lead_id"]})
        dnc_note = " (DNC: message only, do not call)" if item.get("do_not_call") else ""
        await db.triage_items.insert_one({
            "operator_id": op_id,
            "triage_id": f"TRG_{uuid.uuid4().hex[:10].upper()}",
            "lead_id": item["lead_id"],
            "customer_name": item["customer_name"],
            "customer_phone": lead["phone"] if lead else "",
            "requested_activity": "16 KM - River Rafting (Shivpuri to NIM Beach)",
            "original_enquiry": f"Cancelled 3 PM batch booking {item['booking_id']} ({item['seats']} seats).",
            "ai_summary": f"Unmovable group from 3 PM cancellation: {reason}{dnc_note}",
            "what_was_promised": "Pending owner outreach for manual reschedule or refund.",
            "what_remains_unresolved": reason,
            "why_human_needed": f"No contiguous {item['seats']}-seat slot available.{dnc_note}",
            "group": "NEEDS_OWNER_CALL",
            "reason_code": "BATCH_CANCEL_UNMOVABLE",
            "status": "OPEN",
            "assigned_to": None,
            "estimated_value_inr": int(item["seats"]) * 1000,
            "revenue_recovered_inr": 0,
            "hold_id": None,
            "session_id": None,
            "created_at": now,
            "updated_at": now,
        })

    async def stop_cancellation(self, *, operator_id: Optional[str] = None, job_id: str, owner_username: str) -> Dict[str, Any]:
        db = get_db()
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id
        res = await db.reschedule_jobs.update_one(
            {"operator_id": op_id, "job_id": job_id},
            {"$set": {"status": "STOPPED", "updated_at": datetime.now(timezone.utc)}},
        )
        if res.matched_count == 0:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Reschedule job not found.")
        await triage_service.log_owner_action(
            operator_id=op_id,
            owner_username=owner_username,
            action_type="BATCH_RESCHEDULE_STOP",
            target_id=job_id,
            note="Stopped batch reschedule between transactions.",
        )
        return {"job_id": job_id, "status": "STOPPED"}

    async def evaluate_river_rise_workflow(
        self,
        *,
        operator_id: Optional[str] = None,
        trigger_source: str,
        verified_trigger: bool,
        reason: str = "Verified river-rise safety alert",
        workflow_time: Optional[str] = None,
        slot_ids: Optional[List[str]] = None,
        owner_username: str,
    ) -> Dict[str, Any]:
        """Evaluate river-rise impact at the operator's configured workflow time (default 15:00 IST).
        Never auto-executes or reschedules on unverified environmental information.
        """
        db = get_db()
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id
        now = datetime.now(timezone.utc)

        operator = await db.operators.find_one({"operator_id": op_id}, {"_id": 0})
        configured_time = (workflow_time or (operator or {}).get("river_rise_workflow_time") or "15:00").strip()

        norm_source = (trigger_source or "").strip().upper()
        if not verified_trigger or norm_source not in APPROVED_RIVER_TRIGGER_SOURCES:
            await triage_service.log_owner_action(
                operator_id=op_id,
                owner_username=owner_username,
                action_type="RIVER_RISE_UNVERIFIED_REJECTED",
                target_id=op_id,
                note=f"Rejected unverified trigger source '{trigger_source}'.",
            )
            return {
                "status": "UNVERIFIED_TRIGGER_REJECTED",
                "approved_trigger": False,
                "auto_executed": False,
                "requires_operator_approval": True,
                "configured_workflow_time": configured_time,
                "trigger_source": trigger_source,
                "reason": "Unverified environmental information cannot trigger rescheduling; verified gauge/operator/Single Window source required.",
                "recommendations": [],
            }

        try:
            hh, mm = [int(x) for x in configured_time.split(":", 1)]
        except ValueError:
            hh, mm = 15, 0
        cutoff_minutes = hh * 60 + mm

        # Identify open river/rafting slots matching explicit slot_ids or >= configured workflow time on current day
        query: Dict[str, Any] = {"operator_id": op_id, "status": "OPEN"}
        if slot_ids:
            query["slot_id"] = {"$in": slot_ids}
        else:
            query["activity_id"] = {"$regex": "^ACT_RAFTING"}

        open_slots = await db.slots.find(query, {"_id": 0}).sort("starts_at", 1).to_list(length=50)
        affected_slots: List[Dict[str, Any]] = []
        for s in open_slots:
            if slot_ids:
                affected_slots.append(s)
                continue
            st = s.get("starts_at")
            if isinstance(st, datetime):
                st_ist = st.astimezone(IST) if st.tzinfo else st.replace(tzinfo=timezone.utc).astimezone(IST)
                if s.get("day_label", "Saturday") == "Saturday" and (st_ist.hour * 60 + st_ist.minute) >= cutoff_minutes:
                    affected_slots.append(s)
            elif "03:00 PM" in str(s.get("label", "")) or "15:00" in str(s.get("label", "")):
                affected_slots.append(s)

        recommendations: List[Dict[str, Any]] = []
        impacted_bookings_total = 0
        for s in affected_slots:
            preview = await self.preview_cancellation(
                operator_id=op_id,
                slot_id=s["slot_id"],
                reason=f"{reason} (source: {norm_source}, workflow_time: {configured_time})",
                owner_username=owner_username,
            )
            impacted_bookings_total += len(preview["plan"])
            recommendations.append(preview)

        # Notify operator on dashboard triage queue without mutating live bookings until operator approves
        alert_id = f"TRG_{uuid.uuid4().hex[:10].upper()}"
        await db.triage_items.insert_one({
            "operator_id": op_id,
            "triage_id": alert_id,
            "lead_id": "SYSTEM_RIVER_ALERT",
            "customer_name": "River Safety Workflow",
            "customer_phone": "",
            "requested_activity": "River Rafting",
            "original_enquiry": f"Verified {norm_source} alert at configured {configured_time} workflow.",
            "ai_summary": f"{len(affected_slots)} slot(s) and {impacted_bookings_total} booking(s) evaluated for operator-approved rescheduling.",
            "what_was_promised": "No automatic rescheduling executed; awaiting operator confirmation.",
            "what_remains_unresolved": "Review recommendations and execute approved reschedule jobs.",
            "why_human_needed": "Safety-related batch rescheduling requires explicit operator approval.",
            "group": "NEEDS_OWNER_CALL",
            "reason_code": "RIVER_RISE_WORKFLOW_REVIEW",
            "status": "OPEN",
            "assigned_to": owner_username,
            "estimated_value_inr": 0,
            "revenue_recovered_inr": 0,
            "hold_id": None,
            "session_id": None,
            "created_at": now,
            "updated_at": now,
        })

        return {
            "status": "RECOMMENDATIONS_READY",
            "approved_trigger": True,
            "auto_executed": False,
            "requires_operator_approval": True,
            "configured_workflow_time": configured_time,
            "trigger_source": norm_source,
            "operator_alert_triage_id": alert_id,
            "affected_slots_count": len(affected_slots),
            "impacted_bookings_count": impacted_bookings_total,
            "recommendations": recommendations,
        }


reschedule_service = RescheduleService()
