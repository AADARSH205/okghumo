import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fastapi import HTTPException, status

from app.core.config import get_settings
from app.core.logging import get_logger
from app.db.mongo import get_db
from app.services.trip_pass_service import (
    RIVER_RISE_CANCEL_MESSAGE,
    _broadcast_rescue_event,
    mask_phone,
    trip_pass_service,
)
from app.services.triage_service import triage_service

logger = get_logger("okghumo.rescue")


class RescueService:
    async def _send_rescue_whatsapp(
        self,
        *,
        op_id: str,
        lead: Optional[Dict[str, Any]],
        pass_token: str,
        slot_label: str,
        reason: str,
        nine_am_label: str,
        nine_am_avail: int,
    ) -> Dict[str, Any]:
        from app.services.whatsapp_service import whatsapp_service

        phone = (lead or {}).get("phone", "").strip()
        if not phone or not any(ch.isdigit() for ch in phone):
            return {"delivered": False, "status": "DELIVERY_FAILED", "error": "Customer has no valid WhatsApp phone number."}

        msg = (
            f"{RIVER_RISE_CANCEL_MESSAGE}\n"
            f"Original Batch: {slot_label}\n"
            f"Alternative: {nine_am_label} ({nine_am_avail} live seats)\n"
            f"Open your Live Trip Pass to move in 1 click: ?trip_pass={pass_token}"
        )
        last_err: Optional[str] = None
        for _attempt in range(2):
            try:
                res = await whatsapp_service.send_provider_message(
                    to_phone=phone,
                    body_text=msg,
                )
                return {"delivered": True, "status": "SENT", "provider": res.get("provider", "SIMULATED")}
            except Exception as exc:
                last_err = str(exc)
        return {"delivered": False, "status": "DELIVERY_FAILED", "error": last_err or "WhatsApp delivery failed."}

    async def cancel_batch_and_trigger_rescue(
        self,
        *,
        operator_id: Optional[str] = None,
        slot_id: str,
        reason: str = RIVER_RISE_CANCEL_MESSAGE,
        owner_username: str,
    ) -> Dict[str, Any]:
        db = get_db()
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id
        now = datetime.now(timezone.utc)

        slot = await db.slots.find_one({"operator_id": op_id, "slot_id": slot_id}, {"_id": 0})
        if not slot:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Batch {slot_id} not found.")

        # Idempotent guard: if already cancelled, return existing rescue ledger without duplicating notifications
        if slot.get("status") == "CANCELLED_WEATHER":
            ledger = await self.get_rescue_ledger(operator_id=op_id, slot_id=slot_id)
            return {
                "already_cancelled": True,
                "slot_id": slot_id,
                "status": "CANCELLED_WEATHER",
                "message": "Batch was already cancelled. Returning existing rescue ledger.",
                **ledger,
            }

        cancel_reason = reason.strip() or RIVER_RISE_CANCEL_MESSAGE
        await db.slots.update_one(
            {"operator_id": op_id, "slot_id": slot_id},
            {"$set": {"status": "CANCELLED_WEATHER", "cancellation_reason": cancel_reason, "updated_at": now}},
        )

        # Find 9 AM tomorrow / next open slot
        open_slots = await db.slots.find(
            {
                "operator_id": op_id,
                "activity_id": slot["activity_id"],
                "slot_id": {"$ne": slot_id},
                "status": "OPEN",
                "starts_at": {"$gt": slot["starts_at"]},
            },
            {"_id": 0},
        ).sort("starts_at", 1).to_list(length=20)
        nine_am_slot = next(
            (s for s in open_slots if "SUN_0900" in s["slot_id"] or "09:00 AM" in s.get("label", "")),
            open_slots[0] if open_slots else None,
        )
        nine_am_label = nine_am_slot["label"] if nine_am_slot else "9 AM Tomorrow"
        nine_am_avail = int(nine_am_slot.get("available", 0)) if nine_am_slot else 0

        bookings = await db.bookings.find(
            {"operator_id": op_id, "slot_id": slot_id, "status": {"$in": ["CONFIRMED", "RESCHEDULED"]}},
            {"_id": 0},
        ).to_list(length=100)

        for bk in bookings:
            existing_case = await db.rescue_cases.find_one(
                {"operator_id": op_id, "source_slot_id": slot_id, "booking_id": bk["booking_id"]}
            )
            if existing_case:
                continue

            lead = await db.leads.find_one({"operator_id": op_id, "lead_id": bk["lead_id"]}, {"_id": 0})
            pass_doc = await trip_pass_service.ensure_trip_pass(operator_id=op_id, booking_id=bk["booking_id"])
            wa_res = await self._send_rescue_whatsapp(
                op_id=op_id,
                lead=lead,
                pass_token=pass_doc["pass_token"],
                slot_label=slot["label"],
                reason=cancel_reason,
                nine_am_label=nine_am_label,
                nine_am_avail=nine_am_avail,
            )

            case_status = "PENDING_RESPONSE" if wa_res["delivered"] else "DELIVERY_FAILED"
            seats = int(bk.get("seats", 1))
            total_price = int(bk.get("total_price", seats * int(slot.get("price_per_person", 1000))))

            await db.rescue_cases.insert_one({
                "operator_id": op_id,
                "rescue_id": f"RSC_{uuid.uuid4().hex[:8].upper()}",
                "source_slot_id": slot_id,
                "source_slot_label": slot["label"],
                "booking_id": bk["booking_id"],
                "lead_id": bk["lead_id"],
                "customer_name": (lead or {}).get("name", bk["lead_id"]),
                "customer_phone": (lead or {}).get("phone", ""),
                "masked_phone": mask_phone((lead or {}).get("phone")),
                "do_not_call": bool((lead or {}).get("do_not_call", False)),
                "pass_token": pass_doc["pass_token"],
                "seats": seats,
                "revenue_inr": total_price,
                "seats_recovered": 0,
                "cancellation_reason": cancel_reason,
                "status": case_status,
                "whatsapp_status": wa_res["status"],
                "whatsapp_error": wa_res.get("error"),
                "rebooked_slot_id": None,
                "rebooked_slot_label": None,
                "created_at": now,
                "updated_at": now,
            })

        await triage_service.log_owner_action(
            operator_id=op_id,
            owner_username=owner_username,
            action_type="BATCH_CANCEL_RESCUE",
            target_id=slot_id,
            note=f"Cancelled {slot['label']} ({len(bookings)} affected bookings). Rescue workflow triggered.",
        )
        await _broadcast_rescue_event(
            "batch_rescue_update",
            {"slot_id": slot_id, "status": "CANCELLED_WEATHER", "affected_count": len(bookings)},
        )
        ledger = await self.get_rescue_ledger(operator_id=op_id, slot_id=slot_id)
        return {
            "already_cancelled": False,
            "slot_id": slot_id,
            "status": "CANCELLED_WEATHER",
            "cancellation_reason": cancel_reason,
            **ledger,
        }

    async def get_rescue_ledger(
        self,
        *,
        operator_id: Optional[str] = None,
        slot_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        db = get_db()
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id

        query: Dict[str, Any] = {"operator_id": op_id}
        if slot_id:
            query["source_slot_id"] = slot_id

        cases = await db.rescue_cases.find(query, {"_id": 0}).sort("created_at", -1).to_list(length=200)
        for c in cases:
            for k in ("created_at", "updated_at", "resolved_at"):
                if isinstance(c.get(k), datetime):
                    c[k] = c[k].isoformat()

        total_affected = len(cases)
        rebooked = sum(1 for c in cases if c["status"] == "REBOOKED")
        callbacks = sum(1 for c in cases if c["status"] == "CALLBACK_REQUESTED")
        no_response = sum(1 for c in cases if c["status"] == "PENDING_RESPONSE")
        delivery_failed = sum(1 for c in cases if c["status"] == "DELIVERY_FAILED" or c.get("whatsapp_status") == "DELIVERY_FAILED")
        seats_recovered = sum(int(c.get("seats_recovered", 0)) for c in cases if c["status"] == "REBOOKED")
        revenue_at_risk = sum(int(c.get("revenue_inr", 0)) for c in cases if c["status"] not in ("REBOOKED", "CALLBACK_COMPLETED"))
        pending_cases = sum(1 for c in cases if c["status"] in ("PENDING_RESPONSE", "CALLBACK_REQUESTED", "DELIVERY_FAILED"))

        return {
            "metrics": {
                "total_affected_bookings": total_affected,
                "rebooked_count": rebooked,
                "callback_requested_count": callbacks,
                "no_response_count": no_response,
                "delivery_failed_count": delivery_failed,
                "revenue_at_risk_inr": revenue_at_risk,
                "seats_recovered": seats_recovered,
                "pending_cases_count": pending_cases,
            },
            "cases": cases,
        }

    async def resend_whatsapp(self, *, operator_id: Optional[str], rescue_id: str, owner_username: str) -> Dict[str, Any]:
        db = get_db()
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id
        case = await db.rescue_cases.find_one({"operator_id": op_id, "rescue_id": rescue_id})
        if not case:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Rescue case not found.")

        lead = await db.leads.find_one({"operator_id": op_id, "lead_id": case["lead_id"]}, {"_id": 0})
        wa_res = await self._send_rescue_whatsapp(
            op_id=op_id,
            lead=lead,
            pass_token=case["pass_token"],
            slot_label=case["source_slot_label"],
            reason=case["cancellation_reason"],
            nine_am_label="9 AM Tomorrow",
            nine_am_avail=10,
        )
        new_status = case["status"]
        if wa_res["delivered"] and case["status"] == "DELIVERY_FAILED":
            new_status = "PENDING_RESPONSE"
        await db.rescue_cases.update_one(
            {"operator_id": op_id, "rescue_id": rescue_id},
            {
                "$set": {
                    "status": new_status,
                    "whatsapp_status": wa_res["status"],
                    "whatsapp_error": wa_res.get("error"),
                    "updated_at": datetime.now(timezone.utc),
                }
            },
        )
        await triage_service.log_owner_action(
            operator_id=op_id,
            owner_username=owner_username,
            action_type="RESCUE_RESEND_WHATSAPP",
            target_id=rescue_id,
            note=f"Resent WhatsApp rescue alert ({wa_res['status']}).",
        )
        return {"rescue_id": rescue_id, "whatsapp_status": wa_res["status"], "status": new_status}

    async def complete_callback(self, *, operator_id: Optional[str], rescue_id: str, owner_username: str) -> Dict[str, Any]:
        db = get_db()
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id
        res = await db.rescue_cases.update_one(
            {"operator_id": op_id, "rescue_id": rescue_id},
            {"$set": {"status": "CALLBACK_COMPLETED", "resolved_at": datetime.now(timezone.utc), "updated_at": datetime.now(timezone.utc)}},
        )
        if res.matched_count == 0:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Rescue case not found.")
        await triage_service.log_owner_action(
            operator_id=op_id,
            owner_username=owner_username,
            action_type="RESCUE_CALLBACK_COMPLETE",
            target_id=rescue_id,
            note="Marked rescue callback completed.",
        )
        await _broadcast_rescue_event("batch_rescue_update", {"rescue_id": rescue_id, "status": "CALLBACK_COMPLETED"})
        return {"rescue_id": rescue_id, "status": "CALLBACK_COMPLETED"}

    async def log_call_attempt(self, *, operator_id: Optional[str], rescue_id: str, owner_username: str) -> Dict[str, Any]:
        db = get_db()
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id
        case = await db.rescue_cases.find_one({"operator_id": op_id, "rescue_id": rescue_id})
        if not case:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Rescue case not found.")
        if case.get("do_not_call"):
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Customer has Do-Not-Call enabled. Use WhatsApp instead.")
        await triage_service.log_owner_action(
            operator_id=op_id,
            owner_username=owner_username,
            action_type="RESCUE_OPERATOR_CALL",
            target_id=rescue_id,
            note=f"Operator initiated callback to {case['customer_name']}.",
        )
        return {"rescue_id": rescue_id, "called": True, "phone": case["customer_phone"]}


rescue_service = RescueService()
