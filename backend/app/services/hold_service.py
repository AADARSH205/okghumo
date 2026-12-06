import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Optional

from motor.motor_asyncio import AsyncIOMotorClientSession

from app.core.config import get_settings
from app.db.mongo import get_db, run_transaction
from app.models.schemas import ModifyHoldRequest, ValidateAndHoldRequest
from app.services.availability_service import availability_service
from app.services.pricing_service import compute_price_breakdown, localized_messages, pricing_service
from app.services.safety_service import safety_service
from app.services.session_service import normalize_customer_phone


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
        norm_phone = normalize_customer_phone(phone) or phone
        lead = await db.leads.find_one({"operator_id": operator_id, "phone": norm_phone}, session=session)
        if lead:
            return lead
        lead_doc = {
            "operator_id": operator_id,
            "lead_id": f"LEAD_{uuid.uuid4().hex[:8].upper()}",
            "phone": norm_phone,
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
        norm_req_phone = normalize_customer_phone(req.phone) or req.phone
        lead = await db.leads.find_one({"operator_id": op_id, "phone": norm_req_phone})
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
                "messages": safety.get("messages") or localized_messages(safety["reason"], safety["reason"], safety["reason"]),
            }
            await db.tool_requests.update_one(
                {"call_id": req.call_id, "request_key": req.request_key},
                {"$setOnInsert": {"operator_id": op_id, "call_id": req.call_id, "request_key": req.request_key, "response": resp, "created_at": datetime.now(timezone.utc)}},
                upsert=True,
            )
            return resp

        # 3. Transactional Hold Allocation
        async def _tx(session: AsyncIOMotorClientSession) -> Dict[str, Any]:
            now = datetime.now(timezone.utc)
            lead_doc = await self._ensure_lead(session, op_id, req.phone, req.name)
            actual_lead_id = lead_doc["lead_id"]

            await availability_service.expire_stale_holds_in_session(session, op_id, req.slot_id)

            slot = await db.slots.find_one({"operator_id": op_id, "slot_id": req.slot_id}, session=session)
            if not slot:
                return {
                    "status": "SLOT_NOT_FOUND",
                    "hold_created": False,
                    "message": f"Slot {req.slot_id} does not exist.",
                    "messages": localized_messages(
                        f"Slot {req.slot_id} does not exist in live inventory.",
                        f"Slot {req.slot_id} live inventory mein maujood nahi hai.",
                        f"स्लॉट {req.slot_id} लाइव इन्वेंट्री में मौजूद नहीं है।",
                    ),
                }
            if req.activity_id and slot.get("activity_id") != req.activity_id:
                return {
                    "status": "SLOT_ACTIVITY_MISMATCH",
                    "hold_created": False,
                    "message": f"Slot {req.slot_id} does not match activity {req.activity_id}.",
                    "messages": localized_messages(
                        f"Slot {req.slot_id} belongs to {slot.get('activity_id')}, not {req.activity_id}.",
                        f"Slot {req.slot_id} {req.activity_id} ke liye nahi hai.",
                        f"स्लॉट {req.slot_id} {req.activity_id} के लिए मान्य नहीं है।",
                    ),
                }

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

            if slot["status"] != "OPEN":
                raw_st = str(slot["status"]).upper()
                norm_st = "BLOCKED" if raw_st in ("BLOCKED", "HOLD_ONLY", "WARNING_HOLD") else "CLOSED"
                return {
                    "status": "SLOT_UNAVAILABLE",
                    "hold_created": False,
                    "slot_status": slot["status"],
                    "availability_status": norm_st,
                    "message": f"Slot {slot['label']} is currently {slot['status']}.",
                    "messages": localized_messages(
                        f"Slot {slot['label']} is currently {norm_st} ({slot['status']}).",
                        f"Slot {slot['label']} abhi {norm_st} hai ({slot['status']}).",
                        f"स्लॉट {slot['label']} अभी {norm_st} स्थिति में है ({slot['status']})।",
                    ),
                }
            avail_now = int(slot["available"])
            if avail_now < req.seats:
                return {
                    "status": "INSUFFICIENT_CAPACITY",
                    "hold_created": False,
                    "availability_status": "FULL" if avail_now == 0 else "OPEN",
                    "available": avail_now,
                    "requested": req.seats,
                    "message": f"Only {slot['available']} seats remain in {slot['label']}; cannot hold {req.seats} seats.",
                    "messages": localized_messages(
                        f"Only {avail_now} seat(s) remain in {slot['label']}; cannot lock {req.seats} seat(s).",
                        f"{slot['label']} mein sirf {avail_now} seat bachi hain; {req.seats} seats lock nahi ho sakti.",
                        f"{slot['label']} में केवल {avail_now} सीटें शेष हैं; {req.seats} सीटें लॉक नहीं की जा सकतीं।",
                    ),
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
            act_doc = await db.activities.find_one({"operator_id": op_id, "activity_id": req.activity_id}, session=session)
            pricing = compute_price_breakdown(
                unit_price_inr=int(slot["price_per_person"]),
                seats=req.seats,
                activity_doc=act_doc,
            )
            total_price = pricing["final_total_inr"]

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
                    "channel": req.channel,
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
                "pricing": pricing,
                "expires_at": expires_at.isoformat(),
                "is_confirmed_booking": False,
                "safety": safety,
                "message": f"Temporary hold placed for {req.seats} seats on {slot['label']} (expires in {settings.hold_ttl_minutes} min). Not yet confirmed.",
                "messages": localized_messages(
                    f"15-minute temporary seat lock {hold_id} created for {req.seats} seat(s) on {slot['label']} (INR {total_price:,}).",
                    f"{slot['label']} par {req.seats} seats ke liye 15-minute temporary lock {hold_id} lag gaya hai (INR {total_price:,}).",
                    f"{slot['label']} पर {req.seats} सीटों के लिए 15-मिनट का अस्थायी लॉक {hold_id} बना दिया गया है (INR {total_price:,})।",
                ),
            }

        resp = await run_transaction(_tx)
        await db.tool_requests.update_one(
            {"call_id": req.call_id, "request_key": req.request_key},
            {"$setOnInsert": {"operator_id": op_id, "call_id": req.call_id, "request_key": req.request_key, "response": resp, "created_at": datetime.now(timezone.utc)}},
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

    async def modify_hold(self, req: ModifyHoldRequest, *, lead_id: Optional[str] = None) -> Dict[str, Any]:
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
            if not lead or (lead_id and lead["lead_id"] != lead_id):
                return {"status": "HOLD_NOT_FOUND", "modified": False, "message": "Customer not found."}
            hold_query["lead_id"] = lead["lead_id"]
            if req.slot_id:
                hold_query["slot_id"] = req.slot_id

        if lead_id:
            hold_query["lead_id"] = lead_id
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
                {**hold_query, "hold_id": target_hold["hold_id"]},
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

    async def confirm_hold(
        self,
        hold_id: str,
        operator_id: Optional[str] = None,
        attributed_to_ai: bool = True,
        channel: Optional[str] = None,
    ) -> Dict[str, Any]:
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
                any_hold = await db.holds.find_one({"operator_id": op_id, "hold_id": hold_id}, session=session)
                if any_hold and any_hold.get("status") == "CONFIRMED":
                    existing_bk = await db.bookings.find_one(
                        {"operator_id": op_id, "hold_id": hold_id}, session=session
                    )
                    if existing_bk:
                        return {
                            "status": "CONFIRMED",
                            "confirmed": True,
                            "idempotent_replay": True,
                            "booking_id": existing_bk["booking_id"],
                            "hold_id": hold_id,
                            "slot_id": existing_bk["slot_id"],
                            "seats": int(existing_bk["seats"]),
                            "total_price": int(existing_bk["total_price"]),
                        }
                is_expired = bool(any_hold and any_hold.get("status") == "EXPIRED")
                return {
                    "status": "HOLD_NOT_ACTIVE",
                    "reason_code": "HOLD_EXPIRED" if is_expired else "HOLD_NOT_FOUND_OR_INACTIVE",
                    "confirmed": False,
                    "message": "Hold has expired after 15 minutes; please re-check live availability." if is_expired else "Hold is not active or has expired.",
                    "messages": localized_messages(
                        "Seat lock has expired or is inactive; please create a new lock from live slots.",
                        "Seat lock expire ho chuka hai ya active nahi hai; kripya naya live slot chunein.",
                        "सीट लॉक समाप्त हो चुका है या सक्रिय नहीं है; कृपया नया लाइव स्लॉट चुनें।",
                    ),
                }

            hold_call_id = str(hold.get("call_id") or "")
            seats = int(hold["seats"])

            # Revalidate live slot status & held capacity immediately before booking confirmation
            slot = await db.slots.find_one({"operator_id": op_id, "slot_id": hold["slot_id"]}, session=session)
            if not slot or slot.get("status") != "OPEN":
                return {
                    "status": "SLOT_UNAVAILABLE",
                    "confirmed": False,
                    "message": f"Slot {hold['slot_id']} is no longer OPEN for confirmation.",
                    "messages": localized_messages(
                        f"Slot {hold['slot_id']} is no longer OPEN and cannot be confirmed.",
                        f"Slot {hold['slot_id']} ab OPEN nahi hai, isliye confirm nahi ho sakta.",
                        f"स्लॉट {hold['slot_id']} अब खुला नहीं है, इसलिए बुकिंग कन्फर्म नहीं हो सकती।",
                    ),
                }
            if int(slot.get("held_seats", 0)) < seats:
                return {
                    "status": "STALE_INVENTORY",
                    "confirmed": False,
                    "message": "Slot held inventory is stale; please re-validate availability.",
                    "messages": localized_messages(
                        "Slot inventory changed before confirmation; please re-check live slots.",
                        "Confirmation se pehle slot inventory badal gayi; kripya dubara check karein.",
                        "पुष्टि से पहले स्लॉट इन्वेंट्री बदल गई है; कृपया दोबारा जांचें।",
                    ),
                }

            # Revalidate latest safety screening & activity compliance rules
            latest_scr = await db.safety_screenings.find_one(
                {"operator_id": op_id, "lead_id": hold["lead_id"], "activity_id": hold["activity_id"]},
                sort=[("created_at", -1)],
                session=session,
            )
            if latest_scr and latest_scr.get("decision") in ("BLOCKED", "REVIEW"):
                return {
                    "status": f"SAFETY_{latest_scr['decision']}",
                    "confirmed": False,
                    "message": latest_scr.get("reason", "Safety compliance blocks automatic booking confirmation."),
                    "messages": localized_messages(
                        "Booking cannot be confirmed due to a safety restriction or pending operator review.",
                        "Safety restriction ya operator review ke kaaran booking confirm nahi ho sakti.",
                        "सुरक्षा प्रतिबंध या ऑपरेटर समीक्षा के कारण बुकिंग की पुष्टि नहीं की जा सकती।",
                    ),
                }

            act_doc = await db.activities.find_one(
                {"operator_id": op_id, "activity_id": hold["activity_id"]}, session=session
            )
            pricing = compute_price_breakdown(
                unit_price_inr=int(slot["price_per_person"]),
                seats=seats,
                activity_doc=act_doc,
            )
            verified_total = pricing["final_total_inr"]

            hold_upd = await db.holds.update_one(
                {"_id": hold["_id"], "status": "ACTIVE"},
                {"$set": {"status": "CONFIRMED", "total_price": verified_total, "updated_at": now}},
                session=session,
            )
            if hold_upd.modified_count != 1:
                return {"status": "HOLD_NOT_ACTIVE", "confirmed": False, "message": "Hold was concurrently modified."}

            slot_upd = await db.slots.update_one(
                {"operator_id": op_id, "slot_id": hold["slot_id"], "status": "OPEN", "held_seats": {"$gte": seats}},
                {"$inc": {"held_seats": -seats, "confirmed_seats": seats, "version": 1}},
                session=session,
            )
            if slot_upd.modified_count != 1:
                raise RuntimeError("Concurrent slot state change aborted confirmation transaction.")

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
                    "total_price": verified_total,
                    "status": "CONFIRMED",
                    "conversion_channel": channel or hold.get("channel") or "web_chat",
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
                "total_price": verified_total,
                "pricing": pricing,
                "messages": localized_messages(
                    f"Booking {booking_id} confirmed for {seats} seat(s) on {slot['label']} (INR {verified_total:,}).",
                    f"Booking {booking_id} {slot['label']} ke {seats} seats ke liye confirm ho gayi hai (INR {verified_total:,}).",
                    f"बुकिंग {booking_id} {slot['label']} की {seats} सीटों के लिए कन्फर्म हो गई है (INR {verified_total:,})।",
                ),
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
            if not res.get("idempotent_replay"):
                try:
                    from app.services.group_passport_service import group_passport_service
                    from app.services.trip_pass_service import trip_pass_service

                    gp = await group_passport_service.ensure_group_passport(
                        operator_id=op_id, booking_id=res["booking_id"], send_whatsapp=False
                    )
                    tp = await trip_pass_service.ensure_trip_pass(
                        operator_id=op_id, booking_id=res["booking_id"]
                    )
                    res["passport_token"] = gp.get("passport_token")
                    res["pass_token"] = tp.get("pass_token")
                except Exception:
                    pass
                try:
                    from app.api.ws import ws_manager

                    await ws_manager.broadcast(
                        "manifest_updated",
                        {"booking_id": res["booking_id"], "slot_id": res["slot_id"], "seats": res["seats"]},
                    )
                except Exception:
                    pass
        return res

    async def cancel_hold(
        self, hold_id: str, operator_id: Optional[str] = None, *, lead_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id
        hold_call_id: str = ""
        query = {"operator_id": op_id, "hold_id": hold_id, "status": "ACTIVE"}
        if lead_id:
            query["lead_id"] = lead_id

        async def _tx(session: AsyncIOMotorClientSession) -> Dict[str, Any]:
            nonlocal hold_call_id
            db = get_db()
            now = datetime.now(timezone.utc)
            hold = await db.holds.find_one(query, session=session)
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

    async def validate_booking(
        self,
        *,
        operator_id: Optional[str] = None,
        activity_id: str,
        slot_id: str,
        seats: int = 1,
        ages: Optional[list[int]] = None,
        weights: Optional[list[float]] = None,
        participants: Optional[list] = None,
        medical_flags: Optional[list[str]] = None,
        guardian_present: Optional[bool] = None,
        coupon_code: Optional[str] = None,
        claimed_price_inr: Optional[int] = None,
    ) -> Dict[str, Any]:
        """Dry-run deterministic pre-booking validation (inventory + Single Window safety + verified pricing)."""
        db = get_db()
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id

        await availability_service.expire_stale_holds(op_id, slot_id)

        slot = await db.slots.find_one({"operator_id": op_id, "slot_id": slot_id})
        if not slot:
            return {
                "valid": False,
                "can_book": False,
                "status": "SLOT_NOT_FOUND",
                "availability_status": "UNKNOWN",
                "available_seats": 0,
                "messages": localized_messages(
                    f"Slot {slot_id} does not exist in live inventory.",
                    f"Slot {slot_id} live inventory mein maujood nahi hai.",
                    f"स्लॉट {slot_id} लाइव इन्वेंट्री में उपलब्ध नहीं है।",
                ),
            }
        if activity_id and slot.get("activity_id") != activity_id:
            return {
                "valid": False,
                "can_book": False,
                "status": "SLOT_ACTIVITY_MISMATCH",
                "availability_status": "CLOSED",
                "available_seats": 0,
                "messages": localized_messages(
                    f"Slot {slot_id} belongs to {slot.get('activity_id')}, not {activity_id}.",
                    f"Slot {slot_id} {activity_id} ke liye nahi hai.",
                    f"स्लॉट {slot_id} {activity_id} के लिए मान्य नहीं है।",
                ),
            }

        avail = max(0, int(slot["capacity"]) - int(slot["confirmed_seats"]) - int(slot["held_seats"]))
        raw_st = str(slot["status"]).upper()
        if raw_st == "OPEN":
            avail_st = "FULL" if avail == 0 else "OPEN"
        elif raw_st in ("BLOCKED", "HOLD_ONLY", "WARNING_HOLD"):
            avail_st = "BLOCKED"
        else:
            avail_st = "CLOSED"

        safety = await safety_service.evaluate(
            operator_id=op_id,
            lead_id=None,
            activity_id=activity_id,
            seats=seats,
            ages=ages or [],
            weights=weights or [],
            participants=participants or [],
            medical_flags=medical_flags or [],
            guardian_present=guardian_present,
            persist=False,
        )
        pricing = await pricing_service.calculate_trip_price(
            operator_id=op_id,
            activity_id=activity_id,
            slot_id=slot_id,
            seats=seats,
            coupon_code=coupon_code,
            claimed_price_inr=claimed_price_inr,
        )

        if safety["decision"] != "ALLOWED":
            return {
                "valid": False,
                "can_book": False,
                "status": f"SAFETY_{safety['decision']}",
                "availability_status": avail_st,
                "available_seats": avail,
                "safety": safety,
                "pricing": pricing,
                "messages": safety["messages"],
            }
        if avail_st != "OPEN":
            return {
                "valid": False,
                "can_book": False,
                "status": "SLOT_FULL" if avail_st == "FULL" else "SLOT_UNAVAILABLE",
                "availability_status": avail_st,
                "available_seats": avail,
                "safety": safety,
                "pricing": pricing,
                "messages": localized_messages(
                    f"Slot {slot['label']} is {avail_st} ({avail} seats left).",
                    f"Slot {slot['label']} abhi {avail_st} hai ({avail} seats bachi hain).",
                    f"स्लॉट {slot['label']} अभी {avail_st} है ({avail} सीटें शेष हैं)।",
                ),
            }
        if avail < seats:
            return {
                "valid": False,
                "can_book": False,
                "status": "INSUFFICIENT_CAPACITY",
                "availability_status": avail_st,
                "available_seats": avail,
                "safety": safety,
                "pricing": pricing,
                "messages": localized_messages(
                    f"Only {avail} seat(s) remain in {slot['label']}; requested {seats}.",
                    f"{slot['label']} mein sirf {avail} seat bachi hain; {seats} maangi gayi hain.",
                    f"{slot['label']} में केवल {avail} सीटें शेष हैं; {seats} मांगी गई हैं।",
                ),
            }

        return {
            "valid": True,
            "can_book": True,
            "status": "READY_TO_LOCK",
            "availability_status": "OPEN",
            "available_seats": avail,
            "safety": safety,
            "pricing": pricing,
            "messages": pricing["messages"],
        }


hold_service = HoldService()
