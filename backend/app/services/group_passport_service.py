import secrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from fastapi import HTTPException, status

from app.core.config import get_settings
from app.core.logging import get_logger
from app.db.mongo import get_db
from app.services.safety_service import safety_service
from app.services.timeline_service import timeline_service
from app.services.triage_service import triage_service

logger = get_logger("okghumo.group_passport")


def _iso(val: Any) -> Any:
    if isinstance(val, datetime):
        return val.isoformat()
    return val


def _sanitize_participant_public(p: Dict[str, Any]) -> Dict[str, Any]:
    """Never expose raw medical_flags or sensitive notes on public Group Passport URLs."""
    elig = p.get("eligibility_status", "NOT_SUBMITTED")
    raw_reason = p.get("safety_reason", "")
    if elig in ("RESTRICTED", "PENDING_REVIEW") and any(
        w in raw_reason.lower() for w in ("medical", "pregnan", "heart", "epilep", "asthma", "respiratory", "injury", "mobility")
    ):
        safe_reason = "Safety review required under operator safety policy. Our adventure team will assist before launch."
    else:
        safe_reason = raw_reason

    return {
        "slot_index": p["slot_index"],
        "name": p.get("name", f"Participant {p['slot_index']}"),
        "age": p.get("age"),
        "weight_kg": p.get("weight_kg"),
        "consent_given": bool(p.get("consent_given", False)),
        "passport_status": p.get("passport_status", "NOT_SUBMITTED"),
        "eligibility_status": elig,
        "safety_reason": safe_reason,
        "rule_version": p.get("rule_version", "v1.0-concept"),
        "check_in_status": p.get("check_in_status", "NOT_CHECKED_IN"),
    }


async def _broadcast_roster(event: str, payload: Dict[str, Any]) -> None:
    try:
        from app.api.ws import ws_manager

        await ws_manager.broadcast(event, payload)
    except Exception:
        pass


class GroupPassportService:
    async def ensure_group_passport(
        self,
        *,
        operator_id: Optional[str] = None,
        booking_id: str,
        send_whatsapp: bool = True,
    ) -> Dict[str, Any]:
        db = get_db()
        op_id = operator_id or get_settings().default_operator_id
        now = datetime.now(timezone.utc)

        existing = await db.group_passports.find_one({"operator_id": op_id, "booking_id": booking_id}, {"_id": 0})
        if existing:
            return existing

        booking = await db.bookings.find_one({"operator_id": op_id, "booking_id": booking_id}, {"_id": 0})
        if not booking:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Booking not found.")

        slot = await db.slots.find_one({"operator_id": op_id, "slot_id": booking["slot_id"]}, {"_id": 0})
        lead = await db.leads.find_one({"operator_id": op_id, "lead_id": booking["lead_id"]}, {"_id": 0})
        activity_id = booking.get("activity_id") or (slot or {}).get("activity_id") or "ACT_RAFTING_16KM"
        seats = int(booking.get("seats", 1))
        token = f"gp_{secrets.token_urlsafe(18)}"

        passport_doc = {
            "operator_id": op_id,
            "passport_token": token,
            "booking_id": booking_id,
            "lead_id": booking["lead_id"],
            "activity_id": activity_id,
            "slot_id": booking["slot_id"],
            "group_size": seats,
            "expires_at": now + timedelta(days=30),
            "created_at": now,
            "updated_at": now,
        }
        await db.group_passports.insert_one(passport_doc)

        participants = [
            {
                "operator_id": op_id,
                "participant_id": f"PART_{uuid.uuid4().hex[:8].upper()}",
                "passport_token": token,
                "booking_id": booking_id,
                "lead_id": booking["lead_id"],
                "slot_index": idx,
                "is_active": True,
                "name": (lead.get("name") if idx == 1 and lead else f"Participant {idx}"),
                "age": None,
                "weight_kg": None,
                "medical_flags": [],
                "emergency_contact": "",
                "consent_given": False,
                "passport_status": "NOT_SUBMITTED",
                "eligibility_status": "NOT_SUBMITTED",
                "safety_reason": "Awaiting 20-second participant form.",
                "rule_version": "v1.0-concept",
                "check_in_status": "NOT_CHECKED_IN",
                "created_at": now,
                "updated_at": now,
            }
            for idx in range(1, seats + 1)
        ]
        if participants:
            await db.passport_participants.insert_many(participants)

        if send_whatsapp and lead and lead.get("phone"):
            from app.services.whatsapp_service import whatsapp_service

            wa_text = (
                "Your adventure booking is confirmed! Before arriving, please complete your Group Safety Passport "
                f"for all {seats} participants. This helps our team prepare safely. "
                f"Complete it here: ?group_passport={token}"
            )
            try:
                await whatsapp_service.send_provider_message(to_phone=lead["phone"], body_text=wa_text)
            except Exception as exc:
                logger.warning("Group Passport WhatsApp send failed: %s", exc)

        passport_doc.pop("_id", None)
        return passport_doc

    async def sync_group_size(
        self,
        *,
        operator_id: Optional[str] = None,
        booking_id: str,
        new_seats: int,
    ) -> None:
        """Dynamically add/deactivate participant slots while preserving existing records."""
        db = get_db()
        op_id = operator_id or get_settings().default_operator_id
        now = datetime.now(timezone.utc)

        passport = await db.group_passports.find_one({"operator_id": op_id, "booking_id": booking_id})
        if not passport:
            return

        await db.group_passports.update_one(
            {"operator_id": op_id, "booking_id": booking_id},
            {"$set": {"group_size": new_seats, "updated_at": now}},
        )

        existing = await db.passport_participants.find(
            {"operator_id": op_id, "booking_id": booking_id}
        ).to_list(length=100)
        by_idx = {int(p["slot_index"]): p for p in existing}

        for idx in range(1, new_seats + 1):
            if idx in by_idx:
                if not by_idx[idx].get("is_active", True):
                    await db.passport_participants.update_one(
                        {"_id": by_idx[idx]["_id"]},
                        {"$set": {"is_active": True, "updated_at": now}},
                    )
            else:
                await db.passport_participants.insert_one({
                    "operator_id": op_id,
                    "participant_id": f"PART_{uuid.uuid4().hex[:8].upper()}",
                    "passport_token": passport["passport_token"],
                    "booking_id": booking_id,
                    "lead_id": passport["lead_id"],
                    "slot_index": idx,
                    "is_active": True,
                    "name": f"Participant {idx}",
                    "age": None,
                    "weight_kg": None,
                    "medical_flags": [],
                    "emergency_contact": "",
                    "consent_given": False,
                    "passport_status": "NOT_SUBMITTED",
                    "eligibility_status": "NOT_SUBMITTED",
                    "safety_reason": "Awaiting 20-second participant form.",
                    "rule_version": "v1.0-concept",
                    "check_in_status": "NOT_CHECKED_IN",
                    "created_at": now,
                    "updated_at": now,
                })

        # Deactivate excess slots without deleting historical records
        await db.passport_participants.update_many(
            {"operator_id": op_id, "booking_id": booking_id, "slot_index": {"$gt": new_seats}},
            {"$set": {"is_active": False, "updated_at": now}},
        )
        await _broadcast_roster("roster_updated", {"booking_id": booking_id, "group_size": new_seats})

    async def get_passport_public(self, passport_token: str) -> Dict[str, Any]:
        db = get_db()
        now = datetime.now(timezone.utc)

        passport = await db.group_passports.find_one({"passport_token": passport_token}, {"_id": 0})
        if not passport:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Group Passport not found.")

        expires_at = passport.get("expires_at")
        if isinstance(expires_at, datetime):
            exp_aware = expires_at if expires_at.tzinfo else expires_at.replace(tzinfo=timezone.utc)
            if exp_aware < now:
                raise HTTPException(status_code=status.HTTP_410_GONE, detail="This Group Passport link has expired.")

        op_id = passport["operator_id"]
        booking = await db.bookings.find_one({"operator_id": op_id, "booking_id": passport["booking_id"]}, {"_id": 0})
        if not booking:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Booking not found.")

        slot = await db.slots.find_one({"operator_id": op_id, "slot_id": booking["slot_id"]}, {"_id": 0})
        activity = await db.activities.find_one({"operator_id": op_id, "activity_id": passport["activity_id"]}, {"_id": 0})
        participants = await db.passport_participants.find(
            {"operator_id": op_id, "booking_id": passport["booking_id"], "is_active": True},
            {"_id": 0},
        ).sort("slot_index", 1).to_list(length=100)

        submitted_count = sum(1 for p in participants if p.get("passport_status") == "SUBMITTED")
        cleared_count = sum(1 for p in participants if p.get("eligibility_status") == "CLEARED")
        pending_review_count = sum(1 for p in participants if p.get("eligibility_status") == "PENDING_REVIEW")
        restricted_count = sum(1 for p in participants if p.get("eligibility_status") == "RESTRICTED")

        return {
            "passport_token": passport_token,
            "booking_id": passport["booking_id"],
            "booking_status": booking.get("status", "CONFIRMED"),
            "activity_id": passport["activity_id"],
            "activity_name": (activity or {}).get("name", "16 KM - River Rafting"),
            "batch_label": (slot or {}).get("label", booking["slot_id"]),
            "group_size": int(booking.get("seats", passport["group_size"])),
            "submitted_count": submitted_count,
            "cleared_count": cleared_count,
            "pending_review_count": pending_review_count,
            "restricted_count": restricted_count,
            "privacy_notice": "Your safety responses are used strictly for activity eligibility & river-side safety preparation and are never shared publicly.",
            "participants": [_sanitize_participant_public(p) for p in participants],
            "expires_at": _iso(expires_at),
        }

    async def submit_participant(
        self,
        *,
        passport_token: str,
        slot_index: int,
        name: str,
        age: Optional[int],
        weight_kg: Optional[float],
        medical_flags: List[str],
        emergency_contact: str,
        consent_given: bool,
    ) -> Dict[str, Any]:
        db = get_db()
        now = datetime.now(timezone.utc)
        public_state = await self.get_passport_public(passport_token)

        if public_state["booking_status"] in ("CANCELLED", "REFUNDED"):
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This booking is cancelled or refunded.")

        if slot_index < 1 or slot_index > public_state["group_size"]:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Participant index must be between 1 and {public_state['group_size']} (confirmed booking capacity).",
            )

        if age is not None and (age < 1 or age > 105):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Please enter a valid age between 1 and 105.")
        if weight_kg is not None and (weight_kg < 10 or weight_kg > 250):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Please enter a valid weight between 10 and 250 kg.")

        passport = await db.group_passports.find_one({"passport_token": passport_token}, {"_id": 0})
        op_id = passport["operator_id"]
        lead = await db.leads.find_one({"operator_id": op_id, "lead_id": passport["lead_id"]}, {"_id": 0})
        clean_flags = [f.strip() for f in medical_flags if f and f.strip() and f.strip().lower() != "none"]

        # Deterministic Safety Engine
        safety_res = await safety_service.evaluate(
            operator_id=op_id,
            lead_id=passport["lead_id"],
            activity_id=passport["activity_id"],
            seats=1,
            ages=[age] if age is not None else [],
            weights=[weight_kg] if weight_kg is not None else [],
            medical_flags=clean_flags,
            consent_given=consent_given,
            require_complete_profile=True,
            customer_name=name,
            customer_phone=(lead or {}).get("phone", ""),
            persist=False,
        )

        # Map safety decision cleanly to Passport statuses
        if not consent_given or age is None or weight_kg is None:
            elig_status = "PENDING_REVIEW"
            reason = "Missing age, weight, or safety consent. Missing information is marked Pending Review and never auto-cleared."
        elif safety_res["decision"] == "BLOCKED":
            elig_status = "RESTRICTED"
            reason = safety_res["reason"]
        elif safety_res["decision"] == "REVIEW" or clean_flags:
            elig_status = "PENDING_REVIEW"
            reason = safety_res["reason"]
        else:
            elig_status = "CLEARED"
            reason = safety_res["reason"]

        part_doc = await db.passport_participants.find_one({
            "operator_id": op_id,
            "booking_id": passport["booking_id"],
            "slot_index": slot_index,
        })
        participant_id = part_doc["participant_id"] if part_doc else f"PART_{uuid.uuid4().hex[:8].upper()}"

        await db.passport_participants.update_one(
            {"operator_id": op_id, "booking_id": passport["booking_id"], "slot_index": slot_index},
            {
                "$set": {
                    "name": name.strip() or f"Participant {slot_index}",
                    "age": age,
                    "weight_kg": weight_kg,
                    "medical_flags": clean_flags,
                    "emergency_contact": emergency_contact.strip(),
                    "consent_given": bool(consent_given),
                    "passport_status": "SUBMITTED",
                    "eligibility_status": elig_status,
                    "safety_reason": reason,
                    "rule_version": safety_res["policy_version"],
                    "updated_at": now,
                }
            },
        )

        # Automatic Health Alarm integration whenever flagged or ineligible
        if elig_status in ("RESTRICTED", "PENDING_REVIEW"):
            alarm_id = f"SCR_{uuid.uuid4().hex[:8].upper()}"
            await db.safety_screenings.insert_one({
                "operator_id": op_id,
                "screening_id": alarm_id,
                "lead_id": passport["lead_id"],
                "booking_id": passport["booking_id"],
                "participant_id": participant_id,
                "slot_id": passport["slot_id"],
                "activity_id": passport["activity_id"],
                "party_size": 1,
                "decision": "BLOCKED" if elig_status == "RESTRICTED" else "REVIEW",
                "reason": reason,
                "rule_triggered": safety_res.get("rule_triggered") or "PASSPORT_SAFETY_FLAG",
                "policy_version": safety_res["policy_version"],
                "resolution_status": "NEEDS_REVIEW",
                "created_at": now,
            })

        await timeline_service.record_event(
            operator_id=op_id,
            session_id=f"PASSPORT_{passport['booking_id']}",
            lead_id=passport["lead_id"],
            channel="group_passport",
            event_type="passport_participant_submitted",
            actor="customer",
            content=f"Participant #{slot_index} ({name}) submitted Group Passport -> {elig_status}.",
            metadata={"booking_id": passport["booking_id"], "participant_id": participant_id, "eligibility_status": elig_status},
        )
        await _broadcast_roster("roster_updated", {"booking_id": passport["booking_id"], "participant_id": participant_id, "eligibility_status": elig_status})
        return await self.get_passport_public(passport_token)

    async def get_passport_status_for_receptionist(
        self,
        *,
        operator_id: Optional[str] = None,
        lead_id: str,
    ) -> Dict[str, Any]:
        """Voice -> WhatsApp handoff: retrieves real backend Group Passport completion status."""
        db = get_db()
        op_id = operator_id or get_settings().default_operator_id
        passport = await db.group_passports.find_one(
            {"operator_id": op_id, "lead_id": lead_id},
            {"_id": 0},
            sort=[("created_at", -1)],
        )
        if not passport:
            return {"found": False, "message": "I could not find an active Group Passport for your booking yet."}

        state = await self.get_passport_public(passport["passport_token"])
        total = state["group_size"]
        sub = state["submitted_count"]
        pending = state["pending_review_count"]
        restricted = state["restricted_count"]
        cleared = state["cleared_count"]

        if sub < total:
            msg = (
                f"Your booking ({state['booking_id']}) is confirmed for {state['batch_label']}. "
                f"Your Group Passport is submitted for {sub} of {total} participants "
                f"({cleared} cleared, {pending} pending safety review). Please complete the remaining forms via your WhatsApp link."
            )
        elif pending > 0 or restricted > 0:
            msg = (
                f"Your booking ({state['booking_id']}) is confirmed for {state['batch_label']}. "
                f"Your Group Passport is complete for {total} participants, with {pending} pending safety review "
                f"and {restricted} restricted. Our team will review before your adventure."
            )
        else:
            msg = (
                f"Your booking ({state['booking_id']}) is confirmed for {state['batch_label']}. "
                f"All {total} participants have completed their Group Passport and are cleared for launch!"
            )

        return {"found": True, "state": state, "message": msg}

    async def get_river_roster(
        self,
        *,
        operator_id: Optional[str] = None,
        slot_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        db = get_db()
        op_id = operator_id or get_settings().default_operator_id
        passports = await db.group_passports.find({"operator_id": op_id}, {"_id": 0}).to_list(length=100)
        if slot_id:
            passports = [p for p in passports if p.get("slot_id") == slot_id]

        slots = {s["slot_id"]: s for s in await db.slots.find({"operator_id": op_id}, {"_id": 0}).to_list(length=50)}
        leads = {l["lead_id"]: l for l in await db.leads.find({"operator_id": op_id}, {"_id": 0}).to_list(length=200)}

        roster_items: List[Dict[str, Any]] = []
        for pp in passports:
            parts = await db.passport_participants.find(
                {"operator_id": op_id, "booking_id": pp["booking_id"], "is_active": True},
                {"_id": 0},
            ).sort("slot_index", 1).to_list(length=50)
            slot = slots.get(pp.get("slot_id", ""), {})
            lead = leads.get(pp.get("lead_id", ""), {})
            for p in parts:
                roster_items.append({
                    "participant_id": p["participant_id"],
                    "booking_id": p["booking_id"],
                    "slot_id": pp.get("slot_id"),
                    "batch_label": slot.get("label", pp.get("slot_id")),
                    "slot_index": p["slot_index"],
                    "name": p.get("name", f"Participant {p['slot_index']}"),
                    "age": p.get("age"),
                    "weight_kg": p.get("weight_kg"),
                    "medical_flags": p.get("medical_flags", []),
                    "emergency_contact": p.get("emergency_contact", ""),
                    "consent_given": bool(p.get("consent_given", False)),
                    "passport_status": p.get("passport_status", "NOT_SUBMITTED"),
                    "eligibility_status": p.get("eligibility_status", "NOT_SUBMITTED"),
                    "safety_reason": p.get("safety_reason", ""),
                    "check_in_status": p.get("check_in_status", "NOT_CHECKED_IN"),
                    "booking_owner_name": lead.get("name", "Guest"),
                    "booking_owner_phone": lead.get("phone", ""),
                })

        return {"total": len(roster_items), "participants": roster_items}

    async def check_in_participant(
        self,
        *,
        operator_id: Optional[str] = None,
        participant_id: str,
        owner_username: str,
    ) -> Dict[str, Any]:
        db = get_db()
        op_id = operator_id or get_settings().default_operator_id
        now = datetime.now(timezone.utc)
        p = await db.passport_participants.find_one({"operator_id": op_id, "participant_id": participant_id})
        if not p:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Participant not found.")

        if p.get("eligibility_status") != "CLEARED":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Safety gate lock: cannot check in participant with status {p.get('eligibility_status')}.",
            )

        await db.passport_participants.update_one(
            {"operator_id": op_id, "participant_id": participant_id},
            {"$set": {"check_in_status": "CHECKED_IN", "checked_in_by": owner_username, "updated_at": now}},
        )
        await triage_service.log_owner_action(
            operator_id=op_id,
            owner_username=owner_username,
            action_type="ROSTER_CHECK_IN",
            target_id=participant_id,
            note=f"Checked in participant {p.get('name')} ({p.get('booking_id')}).",
        )
        return {"participant_id": participant_id, "check_in_status": "CHECKED_IN"}

    async def clear_safety_review(
        self,
        *,
        operator_id: Optional[str] = None,
        participant_id: str,
        owner_username: str,
        note: str = "",
    ) -> Dict[str, Any]:
        """Authorized operator can clear PENDING_REVIEW (never RESTRICTED/hard-ineligible)."""
        db = get_db()
        op_id = operator_id or get_settings().default_operator_id
        now = datetime.now(timezone.utc)
        p = await db.passport_participants.find_one({"operator_id": op_id, "participant_id": participant_id})
        if not p:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Participant not found.")
        if p.get("eligibility_status") == "RESTRICTED":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Ineligible (RESTRICTED) participants cannot be marked cleared.",
            )
        await db.passport_participants.update_one(
            {"operator_id": op_id, "participant_id": participant_id},
            {"$set": {"eligibility_status": "CLEARED", "safety_reason": note or f"Cleared by {owner_username}", "updated_at": now}},
        )
        await triage_service.log_owner_action(
            operator_id=op_id,
            owner_username=owner_username,
            action_type="ROSTER_CLEAR_REVIEW",
            target_id=participant_id,
            note=note or "Operator cleared safety review.",
        )
        return {"participant_id": participant_id, "eligibility_status": "CLEARED"}


group_passport_service = GroupPassportService()
