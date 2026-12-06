import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Optional

from motor.motor_asyncio import AsyncIOMotorClientSession

from app.core.config import get_settings
from app.db.mongo import get_db, run_transaction
from app.models.schemas import ModifyHoldRequest, ValidateAndHoldRequest
from app.services.availability_service import availability_service
from app.services.safety_service import safety_service


class HoldService:
    async def _ensure_lead(
        self,
        session: AsyncIOMotorClientSession,
        operator_id: str,
        phone: str,
        name: str,
    ) -> Dict[str, Any]:
        db = get_db()
        now = datetime.now(timezone.utc)
        lead = await db.leads.find_one({"operator_id": operator_id, "phone": phone}, session=session)
        if lead:
            return lead
        lead_doc = {
            "operator_id": operator_id,
            "lead_id": f"LEAD_{uuid.uuid4().hex[:8].upper()}",
            "phone": phone,
            "name": name or "Guest",
            "preferred_lang": "hinglish",
            "do_not_call": False,
            "consent_voice_recorded": False,
            "consent_recorded_at": None,
            "rolling_profile": f"New guest {name or 'Guest'}.",
            "active_intent": {},
            "latest_summaries": [],
            "pending_followups": [],
            "is_synthetic": True,
            "created_at": now,
            "updated_at": now,
        }
        await db.leads.insert_one(lead_doc, session=session)
        return lead_doc

    async def validate_and_hold(self, req: ValidateAndHoldRequest) -> Dict[str, Any]:
        db = get_db()
        settings = get_settings()
        op_id = req.operator_id or settings.default_operator_id

        # 1. Idempotency check
        existing_req = await db.tool_requests.find_one(
            {"call_id": req.call_id, "request_key": req.request_key}
        )
        if existing_req:
            return existing_req["response"]

        # Ensure lead exists for screening linkage
        lead = await db.leads.find_one({"operator_id": op_id, "phone": req.phone})
        lead_id = lead["lead_id"] if lead else f"LEAD_{uuid.uuid4().hex[:8].upper()}"

        # 2. Server-side Safety Screening before any hold
        safety = await safety_service.evaluate(
            operator_id=op_id,
            lead_id=lead_id,
            activity_id=req.activity_id,
            seats=req.seats,
            ages=req.ages,
            weights=req.weights,
            participants=req.participants,
            medical_flags=req.medical_flags,
            guardian_present=req.guardian_present,
            customer_name=req.name,
            customer_phone=req.phone,
            persist=True,
        )
        if safety["decision"] != "ALLOWED":
            resp = {
                "status": f"SAFETY_{safety['decision']}",
                "hold_created": False,
                "safety": safety,
                "message": safety["reason"],
            }
            await db.tool_requests.update_one(
                {"call_id": req.call_id, "request_key": req.request_key},
                {"$setOnInsert": {"call_id": req.call_id, "request_key": req.request_key, "response": resp, "created_at": datetime.now(timezone.utc)}},
                upsert=True,
            )
            return resp

        # 3. Transactional Hold Allocation
        async def _tx(session: AsyncIOMotorClientSession) -> Dict[str, Any]:
            now = datetime.now(timezone.utc)
            lead_doc = await self._ensure_lead(session, op_id, req.phone, req.name)
            actual_lead_id = lead_doc["lead_id"]

            await availability_service.expire_stale_holds_in_session(session, op_id, req.slot_id)

            # Check if active hold already exists for this lead + slot
            existing_hold = await db.holds.find_one(
                {"operator_id": op_id, "lead_id": actual_lead_id, "slot_id": req.slot_id, "status": "ACTIVE"},
                session=session,
            )
            if existing_hold:
                return {
                    "status": "HOLD_ACTIVE",
                    "hold_created": True,
                    "hold_id": existing_hold["hold_id"],
                    "lead_id": actual_lead_id,
                    "activity_id": existing_hold["activity_id"],
                    "slot_id": existing_hold["slot_id"],
                    "seats": existing_hold["seats"],
                    "total_price": existing_hold["total_price"],
                    "expires_at": existing_hold["expires_at"].isoformat(),
                    "safety": safety,
                    "message": "Existing active temporary hold returned.",
                }

            slot = await db.slots.find_one({"operator_id": op_id, "slot_id": req.slot_id}, session=session)
            if not slot:
                return {
                    "status": "SLOT_NOT_FOUND",
                    "hold_created": False,
                    "message": f"Slot {req.slot_id} does not exist.",
                }
            if slot["status"] != "OPEN":
                return {
                    "status": "SLOT_UNAVAILABLE",
                    "hold_created": False,
                    "slot_status": slot["status"],
                    "message": f"Slot {slot['label']} is currently {slot['status']}.",
                }
            if int(slot["available"]) < req.seats:
                return {
                    "status": "INSUFFICIENT_CAPACITY",
                    "hold_created": False,
                    "available": int(slot["available"]),
                    "requested": req.seats,
                    "message": f"Only {slot['available']} seats remain in {slot['label']}; cannot hold {req.seats} seats.",
                }

            # Atomic capacity decrement
            upd = await db.slots.update_one(
                {
                    "operator_id": op_id,
                    "slot_id": req.slot_id,
                    "status": "OPEN",
                    "available": {"$gte": req.seats},
                },
                {"$inc": {"held_seats": req.seats, "available": -req.seats, "version": 1}},
                session=session,
            )
            if upd.modified_count != 1:
                return {
                    "status": "INSUFFICIENT_CAPACITY",
                    "hold_created": False,
                    "message": "Slot capacity changed concurrently; please re-check availability.",
                }

            hold_id = f"HOLD_{uuid.uuid4().hex[:10].upper()}"
            expires_at = now + timedelta(minutes=settings.hold_ttl_minutes)
            total_price = int(slot["price_per_person"]) * req.seats

            await db.holds.insert_one(
                {
                    "operator_id": op_id,
                    "hold_id": hold_id,
                    "lead_id": actual_lead_id,
                    "slot_id": req.slot_id,
                    "activity_id": req.activity_id,
                    "call_id": req.call_id,
                    "request_key": req.request_key,
                    "seats": req.seats,
                    "total_price": total_price,
                    "status": "ACTIVE",
                    "keep_hold": req.keep_hold,
                    "created_at": now,
                    "expires_at": expires_at,
                    "updated_at": now,
                },
                session=session,
            )

            return {
                "status": "HOLD_ACTIVE",
                "hold_created": True,
                "hold_id": hold_id,
                "lead_id": actual_lead_id,
                "activity_id": req.activity_id,
                "slot_id": req.slot_id,
                "slot_label": slot["label"],
                "seats": req.seats,
                "total_price": total_price,
                "expires_at": expires_at.isoformat(),
                "is_confirmed_booking": False,
                "safety": safety,
                "message": f"Temporary hold placed for {req.seats} seats on {slot['label']} (expires in {settings.hold_ttl_minutes} min). Not yet confirmed.",
            }

        resp = await run_transaction(_tx)
        await db.tool_requests.update_one(
            {"call_id": req.call_id, "request_key": req.request_key},
            {"$setOnInsert": {"call_id": req.call_id, "request_key": req.request_key, "response": resp, "created_at": datetime.now(timezone.utc)}},
            upsert=True,
        )
        if resp.get("hold_created") and resp.get("hold_id"):
            hold_id = resp["hold_id"]
            or_clauses = [{"hold_id": hold_id}]
            if req.call_id:
                or_clauses.append({"enquiry_id": f"ENQ_{req.call_id}"})
            await db.enquiries.update_one(
                {"operator_id": op_id, "$or": or_clauses},
                {
                    "$set": {
                        "status": "HOLD_ACTIVE",
                        "intent_stage": "HOLD_PLACED",
                        "hold_id": hold_id,
                        "slot_id": resp.get("slot_id", req.slot_id),
                        "party_size": resp.get("seats", req.seats),
                        "estimated_value_inr": resp.get("total_price", 0),
                        "updated_at": datetime.now(timezone.utc),
                    }
                },
            )
        return resp

    async def modify_hold(self, req: ModifyHoldRequest) -> Dict[str, Any]:
        db = get_db()
        settings = get_settings()
        op_id = req.operator_id or settings.default_operator_id

        existing_req = await db.tool_requests.find_one(
            {"call_id": req.call_id, "request_key": req.request_key}
        )
        if existing_req:
            return existing_req["response"]

        # Locate hold first to know activity_id for safety validation
        hold_query: Dict[str, Any] = {"operator_id": op_id, "status": "ACTIVE"}
        if req.hold_id:
            hold_query["hold_id"] = req.hold_id
        elif req.phone:
            lead = await db.leads.find_one({"operator_id": op_id, "phone": req.phone})
            if not lead:
                return {"status": "HOLD_NOT_FOUND", "modified": False, "message": "Customer not found."}
            hold_query["lead_id"] = lead["lead_id"]
            if req.slot_id:
                hold_query["slot_id"] = req.slot_id

        target_hold = await db.holds.find_one(hold_query)
        if not target_hold:
            return {"status": "HOLD_NOT_FOUND", "modified": False, "message": "Active hold not found."}

        # Safety check on resize if participant/medical data provided
        if req.ages or req.weights or req.participants or req.medical_flags:
            safety = await safety_service.evaluate(
                operator_id=op_id,
                lead_id=target_hold["lead_id"],
                activity_id=target_hold["activity_id"],
                seats=req.new_party_size,
                ages=req.ages,
                weights=req.weights,
                participants=req.participants,
                medical_flags=req.medical_flags,
                guardian_present=req.guardian_present,
                persist=True,
            )
            if safety["decision"] != "ALLOWED":
                return {
                    "status": f"SAFETY_{safety['decision']}",
                    "modified": False,
                    "hold_id": target_hold["hold_id"],
                    "seats": target_hold["seats"],
                    "safety": safety,
                    "message": safety["reason"],
                }

        async def _tx(session: AsyncIOMotorClientSession) -> Dict[str, Any]:
            now = datetime.now(timezone.utc)
            await availability_service.expire_stale_holds_in_session(session, op_id, target_hold["slot_id"])

            hold = await db.holds.find_one(
                {"operator_id": op_id, "hold_id": target_hold["hold_id"], "status": "ACTIVE"},
                session=session,
            )
            if not hold:
                return {"status": "HOLD_EXPIRED_OR_INACTIVE", "modified": False, "message": "Hold is no longer active."}

            slot = await db.slots.find_one(
                {"operator_id": op_id, "slot_id": hold["slot_id"]},
                session=session,
            )
            if not slot:
                return {"status": "SLOT_NOT_FOUND", "modified": False, "message": "Slot not found."}

            old_seats = int(hold["seats"])
            delta = req.new_party_size - old_seats

            if delta > 0 and int(slot["available"]) < delta:
                return {
                    "status": "INSUFFICIENT_CAPACITY",
                    "modified": False,
                    "hold_id": hold["hold_id"],
                    "seats": old_seats,
                    "requested_seats": req.new_party_size,
                    "available_additional": int(slot["available"]),
                    "message": f"Cannot resize from {old_seats} to {req.new_party_size}: only {slot['available']} additional seats available. Original hold of {old_seats} seats preserved.",
                }

            if delta != 0:
                filter_q: Dict[str, Any] = {"operator_id": op_id, "slot_id": hold["slot_id"]}
                if delta > 0:
                    filter_q["available"] = {"$gte": delta}
                upd = await db.slots.update_one(
                    filter_q,
                    {"$inc": {"held_seats": delta, "available": -delta, "version": 1}},
                    session=session,
                )
                if upd.modified_count != 1:
                    return {
                        "status": "INSUFFICIENT_CAPACITY",
                        "modified": False,
                        "hold_id": hold["hold_id"],
                        "seats": old_seats,
                        "message": "Concurrent capacity change prevented resize; original hold preserved.",
                    }

            new_total = int(slot["price_per_person"]) * req.new_party_size
            await db.holds.update_one(
                {"_id": hold["_id"]},
                {"$set": {"seats": req.new_party_size, "total_price": new_total, "updated_at": now}},
                session=session,
            )
            return {
                "status": "HOLD_MODIFIED",
                "modified": True,
                "hold_id": hold["hold_id"],
                "slot_id": hold["slot_id"],
                "previous_seats": old_seats,
                "seats": req.new_party_size,
                "total_price": new_total,
                "expires_at": hold["expires_at"].isoformat(),
                "message": f"Hold updated from {old_seats} to {req.new_party_size} seats on {slot['label']}.",
            }

        resp = await run_transaction(_tx)
        await db.tool_requests.update_one(
            {"call_id": req.call_id, "request_key": req.request_key},
            {"$setOnInsert": {"call_id": req.call_id, "request_key": req.request_key, "response": resp, "created_at": datetime.now(timezone.utc)}},
            upsert=True,
        )
        if resp.get("modified") and resp.get("hold_id"):
            hold_id = resp["hold_id"]
            or_clauses = [{"hold_id": hold_id}]
            if req.call_id:
                or_clauses.append({"enquiry_id": f"ENQ_{req.call_id}"})
            await db.enquiries.update_one(
                {"operator_id": op_id, "$or": or_clauses},
                {
                    "$set": {
                        "party_size": resp.get("seats", req.new_party_size),
                        "estimated_value_inr": resp.get("total_price", 0),
                        "updated_at": datetime.now(timezone.utc),
                    }
                },
            )
        return resp

    async def confirm_hold(self, hold_id: str, operator_id: Optional[str] = None, attributed_to_ai: bool = True) -> Dict[str, Any]:
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id
        hold_call_id: str = ""

        async def _tx(session: AsyncIOMotorClientSession) -> Dict[str, Any]:
            nonlocal hold_call_id
            db = get_db()
            now = datetime.now(timezone.utc)
            await availability_service.expire_stale_holds_in_session(session, op_id)

            hold = await db.holds.find_one(
                {"operator_id": op_id, "hold_id": hold_id, "status": "ACTIVE"},
                session=session,
            )
            if not hold:
                return {"status": "HOLD_NOT_ACTIVE", "confirmed": False, "message": "Hold is not active or has expired."}

            hold_call_id = str(hold.get("call_id") or "")
            seats = int(hold["seats"])
            await db.holds.update_one(
                {"_id": hold["_id"]},
                {"$set": {"status": "CONFIRMED", "updated_at": now}},
                session=session,
            )
            await db.slots.update_one(
                {"operator_id": op_id, "slot_id": hold["slot_id"]},
                {"$inc": {"held_seats": -seats, "confirmed_seats": seats, "version": 1}},
                session=session,
            )
            booking_id = f"BK_{uuid.uuid4().hex[:10].upper()}"
            await db.bookings.insert_one(
                {
                    "operator_id": op_id,
                    "booking_id": booking_id,
                    "hold_id": hold_id,
                    "lead_id": hold["lead_id"],
                    "slot_id": hold["slot_id"],
                    "activity_id": hold["activity_id"],
                    "seats": seats,
                    "total_price": hold["total_price"],
                    "status": "CONFIRMED",
                    "attributed_to_ai": attributed_to_ai,
                    "created_at": now,
                    "updated_at": now,
                },
                session=session,
            )
            return {
                "status": "CONFIRMED",
                "confirmed": True,
                "booking_id": booking_id,
                "hold_id": hold_id,
                "slot_id": hold["slot_id"],
                "seats": seats,
                "total_price": hold["total_price"],
            }

        res = await run_transaction(_tx)
        if res.get("confirmed"):
            db = get_db()
            or_clauses = [{"hold_id": hold_id}]
            if hold_call_id:
                or_clauses.append({"enquiry_id": f"ENQ_{hold_call_id}"})
            await db.enquiries.update_one(
                {"operator_id": op_id, "$or": or_clauses},
                {
                    "$set": {
                        "status": "CONVERTED",
                        "intent_stage": "CONFIRMED",
                        "booking_id": res["booking_id"],
                        "hold_id": hold_id,
                        "updated_at": datetime.now(timezone.utc),
                    }
                },
            )
        return res

    async def cancel_hold(self, hold_id: str, operator_id: Optional[str] = None) -> Dict[str, Any]:
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id
        hold_call_id: str = ""

        async def _tx(session: AsyncIOMotorClientSession) -> Dict[str, Any]:
            nonlocal hold_call_id
            db = get_db()
            now = datetime.now(timezone.utc)
            hold = await db.holds.find_one(
                {"operator_id": op_id, "hold_id": hold_id, "status": "ACTIVE"},
                session=session,
            )
            if not hold:
                return {"status": "HOLD_NOT_ACTIVE", "cancelled": False}

            hold_call_id = str(hold.get("call_id") or "")
            seats = int(hold["seats"])
            await db.holds.update_one(
                {"_id": hold["_id"]},
                {"$set": {"status": "CANCELLED", "updated_at": now}},
                session=session,
            )
            await db.slots.update_one(
                {"operator_id": op_id, "slot_id": hold["slot_id"]},
                {"$inc": {"held_seats": -seats, "available": seats, "version": 1}},
                session=session,
            )
            return {
                "status": "CANCELLED",
                "cancelled": True,
                "hold_id": hold_id,
                "slot_id": hold["slot_id"],
                "released_seats": seats,
            }

        res = await run_transaction(_tx)
        if res.get("cancelled"):
            db = get_db()
            or_clauses = [{"hold_id": hold_id}]
            if hold_call_id:
                or_clauses.append({"enquiry_id": f"ENQ_{hold_call_id}"})
            await db.enquiries.update_one(
                {"operator_id": op_id, "$or": or_clauses},
                {
                    "$set": {
                        "status": "OPEN",
                        "intent_stage": "HOLD_CANCELLED",
                        "hold_id": None,
                        "updated_at": datetime.now(timezone.utc),
                    }
                },
            )
        return res


hold_service = HoldService()
