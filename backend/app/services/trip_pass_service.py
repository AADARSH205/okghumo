import secrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from fastapi import HTTPException, status
from motor.motor_asyncio import AsyncIOMotorClientSession

from app.core.config import get_settings
from app.core.logging import get_logger
from app.db.mongo import get_db, run_transaction
from app.services.safety_service import safety_service
from app.services.timeline_service import timeline_service
from app.services.triage_service import triage_service

logger = get_logger("okghumo.trip_pass")

RIVER_RISE_CANCEL_MESSAGE = (
    "River levels have risen, so your 3 PM adventure batch has been cancelled for your safety. "
    "You can move to 9 AM tomorrow, subject to live seat availability, or request a callback from our team."
)


def mask_phone(raw_phone: Optional[str]) -> str:
    digits = "".join(ch for ch in (raw_phone or "") if ch.isdigit())
    if len(digits) < 6:
        return "+91 ••••••0000"
    if len(digits) >= 10:
        local = digits[-10:]
        cc = digits[:-10] or "91"
        return f"+{cc} {local[:2]}••••{local[-4:]}"
    return f"+{digits[:2]}•••{digits[-3:]}"


def _sanitize_safety_reason(raw_reason: str, decision: str) -> str:
    """Never expose raw medical disclosures through public Trip Pass URLs."""
    if decision == "REVIEW":
        return "This activity requires a quick operator safety clearance before confirmation. Please request a callback or choose a gentle experience."
    if any(w in raw_reason.lower() for w in ("medical", "pregnan", "heart", "epilep", "asthma", "spinal")):
        return "Safety eligibility restriction applies under operator safety policy. Contact our team for suitable alternatives."
    return raw_reason


def _iso(val: Any) -> Optional[str]:
    if val is None:
        return None
    if isinstance(val, datetime):
        return val.isoformat()
    return str(val)


async def _broadcast_rescue_event(event: str, payload: Dict[str, Any]) -> None:
    try:
        from app.api.ws import ws_manager

        await ws_manager.broadcast(event, payload)
    except Exception:
        pass


class TripPassService:
    async def ensure_trip_pass(
        self,
        *,
        operator_id: Optional[str] = None,
        booking_id: str,
        ttl_days: int = 30,
    ) -> Dict[str, Any]:
        db = get_db()
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id
        now = datetime.now(timezone.utc)

        existing = await db.trip_passes.find_one({"operator_id": op_id, "booking_id": booking_id}, {"_id": 0})
        if existing:
            return existing

        booking = await db.bookings.find_one({"operator_id": op_id, "booking_id": booking_id}, {"_id": 0})
        if not booking:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Booking {booking_id} not found.")

        pass_doc = {
            "operator_id": op_id,
            "pass_token": f"tp_{secrets.token_urlsafe(18)}",
            "booking_id": booking_id,
            "lead_id": booking["lead_id"],
            "expires_at": now + timedelta(days=ttl_days),
            "created_at": now,
            "updated_at": now,
        }
        await db.trip_passes.insert_one(pass_doc)
        pass_doc.pop("_id", None)
        return pass_doc

    async def _evaluate_booking_safety(
        self,
        *,
        op_id: str,
        booking: Dict[str, Any],
        lead: Optional[Dict[str, Any]],
        activity_id: str,
    ) -> Dict[str, Any]:
        profile = (lead or {}).get("safety_profile") or {}
        ages = list(profile.get("ages") or [])
        weights = list(profile.get("weights") or [])
        medical_flags = list(profile.get("medical_flags") or [])
        consent_given = profile.get("consent_given")

        # Fall back to latest persisted safety screening if lead profile is empty
        if not ages and not weights and not medical_flags:
            latest_scr = await get_db().safety_screenings.find_one(
                {"operator_id": op_id, "lead_id": booking["lead_id"], "activity_id": activity_id},
                sort=[("created_at", -1)],
            )
            if latest_scr:
                dec = latest_scr.get("decision", "ALLOWED")
                elig = "LOCKED" if dec in ("BLOCKED", "REVIEW") else "ELIGIBLE"
                return {
                    "eligibility_status": elig,
                    "decision": dec,
                    "reason": _sanitize_safety_reason(latest_scr.get("reason", ""), dec),
                    "rule_version": latest_scr.get("policy_version", "v1.0-concept"),
                    "rule_triggered": latest_scr.get("rule_triggered"),
                }

        res = await safety_service.evaluate(
            operator_id=op_id,
            lead_id=booking["lead_id"],
            activity_id=activity_id,
            seats=int(booking.get("seats", 1)),
            ages=ages,
            weights=weights,
            medical_flags=medical_flags,
            consent_given=consent_given,
            require_complete_profile=bool(profile),
            customer_name=(lead or {}).get("name", "Guest"),
            customer_phone=(lead or {}).get("phone", ""),
            persist=False,
        )
        return {
            "eligibility_status": res["eligibility_status"],
            "decision": res["decision"],
            "reason": _sanitize_safety_reason(res["reason"], res["decision"]),
            "rule_version": res["policy_version"],
            "rule_triggered": res.get("rule_triggered"),
        }

    async def get_trip_pass_public(self, pass_token: str) -> Dict[str, Any]:
        db = get_db()
        now = datetime.now(timezone.utc)

        pass_doc = await db.trip_passes.find_one({"pass_token": pass_token}, {"_id": 0})
        if not pass_doc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Trip Pass not found.")

        expires_at = pass_doc.get("expires_at")
        if isinstance(expires_at, datetime):
            exp_aware = expires_at if expires_at.tzinfo else expires_at.replace(tzinfo=timezone.utc)
            if exp_aware < now:
                raise HTTPException(status_code=status.HTTP_410_GONE, detail="This Trip Pass link has expired. Please request a fresh link via WhatsApp.")

        op_id = pass_doc["operator_id"]
        booking = await db.bookings.find_one({"operator_id": op_id, "booking_id": pass_doc["booking_id"]}, {"_id": 0})
        if not booking:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Booking not found.")

        lead = await db.leads.find_one({"operator_id": op_id, "lead_id": booking["lead_id"]}, {"_id": 0})
        slot = await db.slots.find_one({"operator_id": op_id, "slot_id": booking["slot_id"]}, {"_id": 0})
        activity_id = (slot or {}).get("activity_id") or booking.get("activity_id") or "ACT_RAFTING_16KM"
        activity = await db.activities.find_one({"operator_id": op_id, "activity_id": activity_id}, {"_id": 0})
        operator = await db.operators.find_one({"operator_id": op_id}, {"_id": 0})

        rescue_case = await db.rescue_cases.find_one(
            {"operator_id": op_id, "booking_id": booking["booking_id"]},
            {"_id": 0},
            sort=[("created_at", -1)],
        )

        # Find alternative open batches (prioritizing 9 AM tomorrow / Sun 09:00 AM)
        slot_query: Dict[str, Any] = {
            "operator_id": op_id,
            "activity_id": activity_id,
            "slot_id": {"$ne": booking["slot_id"]},
            "status": "OPEN",
        }
        if slot and slot.get("starts_at") is not None:
            slot_query["starts_at"] = {"$gt": slot["starts_at"]}
        open_slots = await db.slots.find(slot_query, {"_id": 0}).sort("starts_at", 1).to_list(length=20)

        nine_am_slot = next(
            (s for s in open_slots if "SUN_0900" in s["slot_id"] or "09:00 AM" in s.get("label", "")),
            open_slots[0] if open_slots else None,
        )

        safety = await self._evaluate_booking_safety(op_id=op_id, booking=booking, lead=lead, activity_id=activity_id)
        is_cancelled_batch = bool((slot and slot.get("status") == "CANCELLED_WEATHER") or (rescue_case and booking["status"] == "CONFIRMED"))
        is_refunded = booking.get("status") == "REFUNDED"
        seats = int(booking.get("seats", 1))
        can_rebook = (
            not is_refunded
            and safety["eligibility_status"] == "ELIGIBLE"
            and nine_am_slot is not None
            and int(nine_am_slot.get("available", 0)) >= seats
        )

        def _fmt_slot(s: Dict[str, Any]) -> Dict[str, Any]:
            return {
                "slot_id": s["slot_id"],
                "label": s["label"],
                "starts_at": _iso(s.get("starts_at")),
                "available": int(s.get("available", 0)),
                "capacity": int(s.get("capacity", 0)),
                "price_per_person": int(s.get("price_per_person", 0)),
                "fits_group": int(s.get("available", 0)) >= seats,
            }

        return {
            "pass_token": pass_token,
            "booking_id": booking["booking_id"],
            "customer_name": (lead or {}).get("name", "Explorer Guest"),
            "masked_phone": mask_phone((lead or {}).get("phone")),
            "activity_id": activity_id,
            "activity_name": (activity or {}).get("name", "16 KM - River Rafting (Shivpuri to NIM Beach)"),
            "booking_date": _iso((slot or {}).get("starts_at")) or _iso(booking.get("created_at")),
            "batch_time": (slot or {}).get("label", booking["slot_id"]),
            "slot_id": booking["slot_id"],
            "seats": seats,
            "total_price_inr": int(booking.get("total_price", seats * 1000)),
            "booking_status": booking.get("status", "CONFIRMED"),
            "payment_status": booking.get("payment_status", "PAID_10_PERCENT"),
            "safety": safety,
            "batch_cancelled": is_cancelled_batch,
            "cancellation_reason": (
                (rescue_case or {}).get("cancellation_reason")
                or (slot or {}).get("cancellation_reason")
                or (RIVER_RISE_CANCEL_MESSAGE if is_cancelled_batch else None)
            ),
            "original_batch_time": (rescue_case or {}).get("source_slot_label") or (slot or {}).get("label"),
            "rescue_status": (rescue_case or {}).get("status"),
            "recommended_alternative": _fmt_slot(nine_am_slot) if nine_am_slot else None,
            "alternative_batches": [_fmt_slot(s) for s in open_slots],
            "can_rebook": can_rebook,
            "operator_name": (operator or {}).get("name", "Ganga Rapids Adventure Co."),
            "operator_whatsapp": "+918511838237",
            "expires_at": _iso(expires_at),
        }

    async def sync_party_size(
        self,
        *,
        operator_id: Optional[str] = None,
        lead_id: str,
        new_seats: int,
        channel: str,
        session_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Database-backed shared booking memory across Voice, WhatsApp, and Trip Pass."""
        if new_seats < 1 or new_seats > 50:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Party size must be between 1 and 50.")

        db = get_db()
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id
        now = datetime.now(timezone.utc)

        booking = await db.bookings.find_one(
            {"operator_id": op_id, "lead_id": lead_id, "status": {"$in": ["CONFIRMED", "RESCHEDULED"]}},
            sort=[("updated_at", -1)],
        )
        if not booking:
            await db.leads.update_one(
                {"operator_id": op_id, "lead_id": lead_id},
                {"$set": {"active_intent.party_size": new_seats, "updated_at": now}},
            )
            return {"updated": True, "entity": "intent", "seats": new_seats, "message": f"Updated party size to {new_seats}."}

        old_seats = int(booking["seats"])
        delta = new_seats - old_seats
        slot_id = booking["slot_id"]

        async def _txn(session: AsyncIOMotorClientSession) -> Dict[str, Any]:
            slot = await db.slots.find_one({"operator_id": op_id, "slot_id": slot_id}, session=session)
            if not slot:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Booking slot not found.")
            if delta > 0:
                upd = await db.slots.update_one(
                    {"operator_id": op_id, "slot_id": slot_id, "available": {"$gte": delta}},
                    {"$inc": {"confirmed_seats": delta, "available": -delta, "version": 1}},
                    session=session,
                )
                if upd.modified_count != 1:
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail=f"Only {slot['available']} extra seats left on {slot['label']}; cannot expand from {old_seats} to {new_seats}.",
                    )
            elif delta < 0:
                await db.slots.update_one(
                    {"operator_id": op_id, "slot_id": slot_id},
                    {"$inc": {"confirmed_seats": delta, "available": -delta, "version": 1}},
                    session=session,
                )

            price_per = int(slot.get("price_per_person", 1000))
            new_total = new_seats * price_per
            await db.bookings.update_one(
                {"operator_id": op_id, "booking_id": booking["booking_id"]},
                {"$set": {"seats": new_seats, "total_price": new_total, "updated_at": now}},
                session=session,
            )
            await db.leads.update_one(
                {"operator_id": op_id, "lead_id": lead_id},
                {"$set": {"active_intent.party_size": new_seats, "updated_at": now}},
                session=session,
            )
            return {
                "updated": True,
                "entity": "booking",
                "booking_id": booking["booking_id"],
                "slot_id": slot_id,
                "slot_label": slot["label"],
                "old_seats": old_seats,
                "seats": new_seats,
                "total_price": new_total,
            }

        res = await run_transaction(_txn)
        pass_doc = await self.ensure_trip_pass(operator_id=op_id, booking_id=booking["booking_id"])
        from app.services.group_passport_service import group_passport_service

        await group_passport_service.sync_group_size(
            operator_id=op_id,
            booking_id=booking["booking_id"],
            new_seats=new_seats,
        )
        await timeline_service.record_event(
            operator_id=op_id,
            session_id=session_id or f"SYNC_{booking['booking_id']}",
            lead_id=lead_id,
            channel=channel,
            event_type="booking_party_size_synced",
            actor="backend",
            content=f"Group size synced from {old_seats} to {new_seats} via {channel} (Booking {booking['booking_id']}).",
            metadata={"booking_id": booking["booking_id"], "seats": new_seats, "pass_token": pass_doc["pass_token"]},
        )
        await _broadcast_rescue_event("trip_pass_updated", {"booking_id": booking["booking_id"], "seats": new_seats})
        res["pass_token"] = pass_doc["pass_token"]
        res["message"] = (
            f"Updated your booking ({booking['booking_id']}) from {old_seats} to {new_seats} participants "
            f"(Total: INR {res['total_price']:,}). Your Live Trip Pass, Voice, and WhatsApp are all synchronized."
        )
        return res

    async def rebook_via_trip_pass(
        self,
        *,
        pass_token: str,
        target_slot_id: str,
        seats_override: Optional[int] = None,
    ) -> Dict[str, Any]:
        db = get_db()
        now = datetime.now(timezone.utc)
        public_state = await self.get_trip_pass_public(pass_token)

        pass_doc = await db.trip_passes.find_one({"pass_token": pass_token}, {"_id": 0})
        op_id = pass_doc["operator_id"]
        booking = await db.bookings.find_one({"operator_id": op_id, "booking_id": pass_doc["booking_id"]}, {"_id": 0})
        if not booking:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Booking not found.")
        if booking.get("status") == "REFUNDED":
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This booking has already been refunded and cannot be rebooked.")

        target_seats = int(seats_override or booking["seats"])
        lead = await db.leads.find_one({"operator_id": op_id, "lead_id": booking["lead_id"]}, {"_id": 0})
        target_slot = await db.slots.find_one({"operator_id": op_id, "slot_id": target_slot_id}, {"_id": 0})
        if not target_slot:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Selected batch does not exist.")
        if target_slot.get("status") != "OPEN":
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This batch is no longer open. Please choose another available batch or request a callback.")

        safety = await self._evaluate_booking_safety(
            op_id=op_id,
            booking={**booking, "seats": target_seats},
            lead=lead,
            activity_id=target_slot["activity_id"],
        )
        if safety["eligibility_status"] != "ELIGIBLE":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Safety gate ({safety['eligibility_status']}): {safety['reason']}",
            )

        old_slot_id = booking["slot_id"]
        old_seats = int(booking["seats"])

        async def _atomic_rebook(session: AsyncIOMotorClientSession) -> Dict[str, Any]:
            upd = await db.slots.update_one(
                {
                    "operator_id": op_id,
                    "slot_id": target_slot_id,
                    "status": "OPEN",
                    "available": {"$gte": target_seats},
                },
                {"$inc": {"confirmed_seats": target_seats, "available": -target_seats, "version": 1}},
                session=session,
            )
            if upd.modified_count != 1:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="This batch is now full. Please choose another available batch or request a callback.",
                )

            if old_slot_id != target_slot_id:
                await db.slots.update_one(
                    {"operator_id": op_id, "slot_id": old_slot_id, "confirmed_seats": {"$gte": old_seats}},
                    {"$inc": {"confirmed_seats": -old_seats, "version": 1}},
                    session=session,
                )

            new_total = target_seats * int(target_slot.get("price_per_person", 1000))
            await db.bookings.update_one(
                {"operator_id": op_id, "booking_id": booking["booking_id"]},
                {
                    "$set": {
                        "slot_id": target_slot_id,
                        "seats": target_seats,
                        "total_price": new_total,
                        "status": "RESCHEDULED",
                        "updated_at": now,
                    }
                },
                session=session,
            )
            await db.leads.update_one(
                {"operator_id": op_id, "lead_id": booking["lead_id"]},
                {
                    "$set": {
                        "active_intent.slot_id": target_slot_id,
                        "active_intent.party_size": target_seats,
                        "updated_at": now,
                    }
                },
                session=session,
            )
            await db.rescue_cases.update_one(
                {"operator_id": op_id, "booking_id": booking["booking_id"]},
                {
                    "$set": {
                        "status": "REBOOKED",
                        "rebooked_slot_id": target_slot_id,
                        "rebooked_slot_label": target_slot["label"],
                        "seats_recovered": target_seats,
                        "resolved_at": now,
                        "updated_at": now,
                    }
                },
                session=session,
            )
            return {"new_total": new_total}

        txn_res = await run_transaction(_atomic_rebook)

        # Send WhatsApp confirmation (best effort; never fails the rebooking)
        from app.services.whatsapp_service import whatsapp_service

        wa_msg = (
            f"Confirmed! Your booking {booking['booking_id']} ({target_seats} seats) has been moved to "
            f"{target_slot['label']}. Total: INR {txn_res['new_total']:,}."
        )
        if lead and lead.get("phone"):
            try:
                await whatsapp_service.send_provider_message(
                    to_phone=lead["phone"],
                    body_text=wa_msg,
                )
            except Exception as exc:
                logger.warning("WhatsApp rebook confirmation delivery error: %s", exc)

        await timeline_service.record_event(
            operator_id=op_id,
            session_id=f"TRIP_PASS_{booking['booking_id']}",
            lead_id=booking["lead_id"],
            channel="trip_pass",
            event_type="one_click_rebook",
            actor="customer",
            content=wa_msg,
            metadata={"booking_id": booking["booking_id"], "target_slot_id": target_slot_id, "seats": target_seats},
        )
        await _broadcast_rescue_event(
            "batch_rescue_update",
            {"booking_id": booking["booking_id"], "status": "REBOOKED", "target_slot_id": target_slot_id, "seats": target_seats},
        )
        return await self.get_trip_pass_public(pass_token)

    async def request_callback_via_trip_pass(
        self,
        *,
        pass_token: str,
        note: Optional[str] = None,
    ) -> Dict[str, Any]:
        db = get_db()
        now = datetime.now(timezone.utc)
        public_state = await self.get_trip_pass_public(pass_token)
        pass_doc = await db.trip_passes.find_one({"pass_token": pass_token}, {"_id": 0})
        op_id = pass_doc["operator_id"]
        booking_id = pass_doc["booking_id"]

        existing_case = await db.rescue_cases.find_one({"operator_id": op_id, "booking_id": booking_id})
        if existing_case and existing_case.get("status") == "CALLBACK_REQUESTED":
            return {"status": "CALLBACK_REQUESTED", "already_requested": True, "trip_pass": public_state}

        lead = await db.leads.find_one({"operator_id": op_id, "lead_id": pass_doc["lead_id"]}, {"_id": 0})
        dnc = bool((lead or {}).get("do_not_call", False))

        await db.rescue_cases.update_one(
            {"operator_id": op_id, "booking_id": booking_id},
            {
                "$set": {
                    "status": "CALLBACK_REQUESTED",
                    "callback_note": note or "Customer requested operator callback from Trip Pass.",
                    "updated_at": now,
                }
            },
        )

        # Idempotent triage creation for operator callback
        existing_trg = await db.triage_items.find_one({
            "operator_id": op_id,
            "lead_id": pass_doc["lead_id"],
            "reason_code": "TRIP_PASS_CALLBACK",
            "status": "OPEN",
        })
        if not existing_trg:
            await db.triage_items.insert_one({
                "operator_id": op_id,
                "triage_id": f"TRG_{uuid.uuid4().hex[:10].upper()}",
                "lead_id": pass_doc["lead_id"],
                "customer_name": (lead or {}).get("name", "Guest"),
                "customer_phone": (lead or {}).get("phone", ""),
                "requested_activity": public_state["activity_name"],
                "original_enquiry": f"Trip Pass callback request for {booking_id} ({public_state['seats']} seats).",
                "ai_summary": note or "Customer requested callback from cancelled batch Trip Pass.",
                "what_was_promised": "Operator team will reach out shortly." + (" (DNC: WhatsApp only)" if dnc else ""),
                "what_remains_unresolved": "Customer needs manual rebooking or refund assistance.",
                "why_human_needed": "Customer clicked Request Callback on Trip Pass.",
                "group": "NEEDS_OWNER_CALL",
                "reason_code": "TRIP_PASS_CALLBACK",
                "status": "OPEN",
                "assigned_to": None,
                "estimated_value_inr": public_state["total_price_inr"],
                "revenue_recovered_inr": 0,
                "hold_id": None,
                "session_id": None,
                "created_at": now,
                "updated_at": now,
            })

        await _broadcast_rescue_event(
            "batch_rescue_update",
            {"booking_id": booking_id, "status": "CALLBACK_REQUESTED"},
        )
        updated_pass = await self.get_trip_pass_public(pass_token)
        return {"status": "CALLBACK_REQUESTED", "already_requested": False, "trip_pass": updated_pass}


trip_pass_service = TripPassService()
