import asyncio
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from app.core.config import get_settings
from app.db.mongo import get_db
from app.services.availability_service import availability_service
from app.services.trip_pass_service import mask_phone


def _iso(val: Any) -> Any:
    if isinstance(val, datetime):
        return val.isoformat()
    return val


class ManifestService:
    async def get_live_manifest(
        self,
        *,
        operator_id: Optional[str] = None,
        slot_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Build unified real-time Operator Manifest from live MongoDB inventory, locks, bookings, and check-ins."""
        db = get_db()
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id

        await availability_service.expire_stale_holds(op_id, slot_id)

        slot_query: Dict[str, Any] = {"operator_id": op_id}
        if slot_id:
            slot_query["slot_id"] = slot_id

        (
            operator,
            raw_activities,
            raw_slots,
            raw_bookings,
            raw_holds,
            raw_participants,
            raw_leads,
        ) = await asyncio.gather(
            db.operators.find_one({"operator_id": op_id}, {"_id": 0}),
            db.activities.find({"operator_id": op_id}, {"_id": 0}).to_list(length=None),
            db.slots.find(slot_query, {"_id": 0}).sort("starts_at", 1).to_list(length=None),
            db.bookings.find(
                {"operator_id": op_id, "status": {"$in": ["CONFIRMED", "RESCHEDULED"]}},
                {"_id": 0},
            ).to_list(length=None),
            db.holds.find({"operator_id": op_id, "status": "ACTIVE"}, {"_id": 0}).to_list(length=None),
            db.passport_participants.find({"operator_id": op_id}, {"_id": 0}).to_list(length=None),
            db.leads.find({"operator_id": op_id}, {"_id": 0, "lead_id": 1, "name": 1, "phone": 1}).to_list(length=None),
        )

        act_map = {a["activity_id"]: a for a in raw_activities if "activity_id" in a}
        lead_map = {l["lead_id"]: l for l in raw_leads if "lead_id" in l}

        # Deduplicate superseded rescheduled bookings
        superseded_ids = {
            str(b.get("rescheduled_from_booking_id"))
            for b in raw_bookings
            if b.get("rescheduled_from_booking_id")
        } | {
            str(b.get("booking_id"))
            for b in raw_bookings
            if b.get("superseded_by_booking_id")
        }
        active_bookings = [b for b in raw_bookings if str(b.get("booking_id")) not in superseded_ids]
        booking_slot_map = {str(b["booking_id"]): str(b.get("slot_id") or "") for b in active_bookings if b.get("booking_id")}

        participants_by_booking: Dict[str, List[Dict[str, Any]]] = {}
        participants_by_slot: Dict[str, List[Dict[str, Any]]] = {}
        for p in raw_participants:
            p_clean = {
                "participant_id": p.get("participant_id"),
                "booking_id": p.get("booking_id"),
                "slot_index": p.get("slot_index"),
                "name": p.get("name"),
                "eligibility_status": p.get("eligibility_status", "NOT_SUBMITTED"),
                "check_in_status": p.get("check_in_status", "NOT_CHECKED_IN"),
                "checked_in_at": _iso(p.get("checked_in_at")),
            }
            bid_str = str(p.get("booking_id") or "")
            if bid_str:
                participants_by_booking.setdefault(bid_str, []).append(p_clean)
            resolved_sid = booking_slot_map.get(bid_str) or str(p.get("slot_id") or "")
            if resolved_sid:
                participants_by_slot.setdefault(resolved_sid, []).append(p_clean)

        bookings_by_slot: Dict[str, List[Dict[str, Any]]] = {}
        for bk in active_bookings:
            sid = str(bk.get("slot_id") or "")
            lead = lead_map.get(bk.get("lead_id", ""), {})
            bk_parts = participants_by_booking.get(str(bk["booking_id"]), [])
            checked_in_n = sum(1 for x in bk_parts if x["check_in_status"] == "CHECKED_IN")
            seats = int(bk.get("seats") or 0)
            bookings_by_slot.setdefault(sid, []).append({
                "booking_id": bk["booking_id"],
                "lead_id": bk.get("lead_id"),
                "customer_name": lead.get("name", "Guest"),
                "masked_phone": mask_phone(lead.get("phone")),
                "seats": seats,
                "total_price": int(bk.get("total_price") or 0),
                "status": bk.get("status"),
                "conversion_channel": bk.get("conversion_channel") or bk.get("channel") or "direct",
                "created_at": _iso(bk.get("created_at")),
                "check_in_summary": {
                    "checked_in": checked_in_n,
                    "total_seats": seats,
                    "all_checked_in": seats > 0 and checked_in_n >= seats,
                },
            })

        holds_by_slot: Dict[str, List[Dict[str, Any]]] = {}
        for h in raw_holds:
            sid = str(h.get("slot_id") or "")
            lead = lead_map.get(h.get("lead_id", ""), {})
            holds_by_slot.setdefault(sid, []).append({
                "hold_id": h["hold_id"],
                "lead_id": h.get("lead_id"),
                "customer_name": lead.get("name", "Guest"),
                "masked_phone": mask_phone(lead.get("phone")),
                "seats": int(h.get("seats") or 0),
                "total_price": int(h.get("total_price") or 0),
                "status": h.get("status", "ACTIVE"),
                "expires_at": _iso(h.get("expires_at")),
            })

        manifest_slots: List[Dict[str, Any]] = []
        total_cap = 0
        total_conf = 0
        total_held = 0
        total_avail = 0
        total_checked_in = 0
        total_pending_checkin = 0

        for s in raw_slots:
            sid = s["slot_id"]
            cap = int(s.get("capacity") or 0)
            conf = int(s.get("confirmed_seats") or 0)
            held = int(s.get("held_seats") or 0)
            avail = max(0, cap - conf - held)
            raw_st = str(s.get("status") or "OPEN").upper()
            if raw_st == "OPEN":
                avail_st = "FULL" if avail == 0 else "OPEN"
            elif raw_st in ("BLOCKED", "HOLD_ONLY", "WARNING_HOLD"):
                avail_st = "BLOCKED"
            else:
                avail_st = "CLOSED"

            slot_parts = participants_by_slot.get(sid, [])
            checked_in = sum(1 for p in slot_parts if p["check_in_status"] == "CHECKED_IN")
            restricted = sum(1 for p in slot_parts if p["eligibility_status"] in ("RESTRICTED", "PENDING_REVIEW"))
            pending_ci = max(0, conf - checked_in)

            total_cap += cap
            total_conf += conf
            total_held += held
            total_avail += avail
            total_checked_in += checked_in
            total_pending_checkin += pending_ci

            act = act_map.get(s.get("activity_id", ""), {})
            alloc_pct = round(((conf + held) / cap) * 100.0, 1) if cap > 0 else 0.0
            manifest_slots.append({
                "slot_id": sid,
                "activity_id": s.get("activity_id"),
                "activity_name": act.get("name", s.get("activity_id")),
                "label": s.get("label"),
                "day_label": s.get("day_label", "Saturday"),
                "starts_at": _iso(s.get("starts_at")),
                "status": s.get("status"),
                "availability_status": avail_st,
                "price_per_person": int(s.get("price_per_person") or 0),
                "capacity": cap,
                "confirmed_seats": conf,
                "held_seats": held,
                "available_seats": avail,
                "seat_allocation_pct": alloc_pct,
                "confirmed_bookings": bookings_by_slot.get(sid, []),
                "pending_reservations": holds_by_slot.get(sid, []),
                "check_ins": {
                    "checked_in_count": checked_in,
                    "pending_check_in_count": pending_ci,
                    "restricted_count": restricted,
                    "participants": slot_parts,
                },
            })

        op_info = {
            "operator_id": op_id,
            "name": (operator or {}).get("name", op_id),
            "hub_city": (operator or {}).get("hub_city", "Rishikesh"),
            "river_status": (operator or {}).get("river_status", "OPEN"),
            "river_rise_workflow_time": (operator or {}).get("river_rise_workflow_time", "15:00"),
        }
        activities_out = [
            {
                "activity_id": a.get("activity_id"),
                "name": a.get("name"),
                "price_per_person": a.get("price_per_person"),
                "min_age": a.get("min_age"),
                "max_age": a.get("max_age"),
                "min_weight_kg": a.get("min_weight_kg"),
                "max_weight_kg": a.get("max_weight_kg"),
            }
            for a in raw_activities
        ]

        return {
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "data_provenance": {
                "data_source": "okghumo_hackathon_seed" if (operator or {}).get("is_concept_demo", True) else "live_operator",
                "data_classification": "SYNTHETIC_DEMO" if (operator or {}).get("is_concept_demo", True) else "PRODUCTION",
                "is_synthetic": bool((operator or {}).get("is_concept_demo", True)),
                "dataset_version": (operator or {}).get("dataset_version", "2026.12.06-synthetic-v1"),
                "research_classification": "REAL_WORLD_RESEARCH",
                "note": (
                    "All operator catalogs, slot counts, and booking records are synthetic demo data; "
                    "problem discovery and Single Window compliance rules reflect real-world research."
                ),
            },
            "operator": op_info,
            "activities": activities_out,
            "slots": manifest_slots,
            "summary": {
                "total_capacity": total_cap,
                "total_confirmed_seats": total_conf,
                "total_held_seats": total_held,
                "total_available_seats": total_avail,
                "confirmed_bookings_count": sum(len(s["confirmed_bookings"]) for s in manifest_slots),
                "active_soft_locks_count": sum(len(s["pending_reservations"]) for s in manifest_slots),
                "total_checked_in_participants": total_checked_in,
                "total_pending_check_in_participants": total_pending_checkin,
            },
        }


manifest_service = ManifestService()
