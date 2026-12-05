import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fastapi import HTTPException, status
from motor.motor_asyncio import AsyncIOMotorClientSession

from app.core.config import get_settings
from app.db.mongo import get_db, run_transaction
from app.services.triage_service import triage_service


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
                        {"$set": {"slot_id": target_id, "status": "RESCHEDULED", "updated_at": datetime.now(timezone.utc)}},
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


reschedule_service = RescheduleService()
