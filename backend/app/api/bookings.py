import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from motor.motor_asyncio import AsyncIOMotorClientSession
from pydantic import BaseModel, Field

from app.core.config import get_settings
from app.core.security import require_owner
from app.db.mongo import get_db, run_transaction
from app.services.availability_service import availability_service

router = APIRouter(prefix="/api", tags=["bookings"])


class ModifyBookingIn(BaseModel):
    new_seats: int = Field(ge=1, le=50)
    note: Optional[str] = Field(default=None, max_length=300)


class CancelBookingIn(BaseModel):
    reason: Optional[str] = Field(default="Operator cancelled", max_length=300)
    confirmed: bool = False


def _iso(val: Any) -> Any:
    if isinstance(val, datetime):
        return val.isoformat()
    return val


def _clean_list(docs: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    for d in docs:
        d.pop("_id", None)
        for k, v in list(d.items()):
            if isinstance(v, datetime):
                d[k] = v.isoformat()
    return docs


@router.get("/bookings")
async def list_bookings(
    q: str = Query(default=""),
    activity_id: str = Query(default=""),
    slot_id: str = Query(default=""),
    status_filter: str = Query(default="", alias="status"),
    owner: dict = Depends(require_owner),
):
    db = get_db()
    settings = get_settings()
    op_id = owner.get("operator_id") or settings.default_operator_id
    await availability_service.expire_stale_holds(op_id)

    slots = _clean_list(await db.slots.find({"operator_id": op_id}).sort("starts_at", 1).to_list(length=50))
    acts = _clean_list(await db.activities.find({"operator_id": op_id}).to_list(length=50))
    leads = _clean_list(await db.leads.find({"operator_id": op_id}).to_list(length=500))
    bookings = _clean_list(await db.bookings.find({"operator_id": op_id}).sort("created_at", -1).to_list(length=200))
    holds = _clean_list(await db.holds.find({"operator_id": op_id, "status": "ACTIVE"}).sort("created_at", -1).to_list(length=100))

    slot_map = {s["slot_id"]: s for s in slots}
    act_map = {a["activity_id"]: a for a in acts}
    lead_map = {l["lead_id"]: l for l in leads}

    ql = q.strip().lower()

    def _enrich(item: Dict[str, Any], kind: str) -> Optional[Dict[str, Any]]:
        s = slot_map.get(item.get("slot_id", ""), {})
        act_id = item.get("activity_id") or s.get("activity_id", "")
        a = act_map.get(act_id, {})
        l = lead_map.get(item.get("lead_id", ""), {})
        cname = item.get("customer_name") or l.get("name") or "Guest"
        cphone = item.get("customer_phone") or l.get("phone") or ""
        st = item.get("status", "CONFIRMED" if kind == "booking" else "ACTIVE")

        if activity_id and act_id != activity_id:
            return None
        if slot_id and item.get("slot_id") != slot_id:
            return None
        if status_filter and st.upper() != status_filter.upper():
            return None
        if ql and ql not in cname.lower() and ql not in cphone.lower() and ql not in str(item.get("booking_id") or item.get("hold_id") or "").lower():
            return None

        return {
            "id": item.get("booking_id") or item.get("hold_id"),
            "kind": kind,
            "lead_id": item.get("lead_id"),
            "customer_name": cname,
            "customer_phone": cphone,
            "do_not_call": bool(l.get("do_not_call", False)),
            "do_not_whatsapp": bool(l.get("do_not_whatsapp", False)),
            "activity_id": act_id,
            "activity_name": a.get("name", act_id),
            "slot_id": item.get("slot_id"),
            "slot_label": s.get("label", item.get("slot_id")),
            "starts_at": _iso(s.get("starts_at")),
            "seats": int(item.get("seats", 0)),
            "status": st,
            "total_price": item.get("total_price", 0),
            "created_at": _iso(item.get("created_at")),
            "expires_at": _iso(item.get("expires_at")),
        }

    enriched_bookings = [x for b in bookings if (x := _enrich(b, "booking")) is not None]
    enriched_holds = [x for h in holds if (x := _enrich(h, "hold")) is not None]

    return {
        "bookings": enriched_bookings,
        "active_holds": enriched_holds,
        "summary": {
            "total_capacity": sum(int(s.get("capacity", 0)) for s in slots),
            "confirmed_seats": sum(int(s.get("confirmed_seats", 0)) for s in slots),
            "held_seats": sum(int(s.get("held_seats", 0)) for s in slots),
            "available_seats": sum(int(s.get("available", 0)) for s in slots),
        },
    }


@router.post("/bookings/{booking_id}/modify")
async def modify_booking(
    booking_id: str,
    body: ModifyBookingIn,
    owner: dict = Depends(require_owner),
):
    db = get_db()
    settings = get_settings()
    op_id = owner.get("operator_id") or settings.default_operator_id

    async def _tx(session: AsyncIOMotorClientSession) -> Dict[str, Any]:
        bk = await db.bookings.find_one({"operator_id": op_id, "booking_id": booking_id}, session=session)
        if not bk:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Booking not found.")
        if bk.get("status") == "CANCELLED":
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Cannot modify a cancelled booking.")

        old_seats = int(bk.get("seats", 1))
        delta = body.new_seats - old_seats
        if delta == 0:
            return {"status": "UNCHANGED", "booking_id": booking_id, "seats": old_seats}

        slot = await db.slots.find_one({"operator_id": op_id, "slot_id": bk["slot_id"]}, session=session)
        if not slot:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Slot not found.")
        if delta > 0 and int(slot.get("available", 0)) < delta:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Only {slot.get('available', 0)} additional seats available in {slot.get('label', bk['slot_id'])}.",
            )

        now = datetime.now(timezone.utc)
        price_per_person = int(slot.get("price_per_person", 1000))
        new_total = body.new_seats * price_per_person

        await db.slots.update_one(
            {"operator_id": op_id, "slot_id": bk["slot_id"]},
            {"$inc": {"confirmed_seats": delta, "available": -delta}, "$set": {"updated_at": now}},
            session=session,
        )
        await db.bookings.update_one(
            {"operator_id": op_id, "booking_id": booking_id},
            {"$set": {"seats": body.new_seats, "total_price": new_total, "updated_at": now}},
            session=session,
        )
        await db.owner_actions.insert_one(
            {
                "action_id": f"ACT_{uuid.uuid4().hex[:8].upper()}",
                "operator_id": op_id,
                "actor": owner.get("sub", "owner"),
                "action_type": "MODIFY_BOOKING",
                "target_id": booking_id,
                "details": {"old_seats": old_seats, "new_seats": body.new_seats, "note": body.note},
                "created_at": now,
            },
            session=session,
        )
        return {
            "status": "MODIFIED",
            "booking_id": booking_id,
            "old_seats": old_seats,
            "new_seats": body.new_seats,
            "total_price": new_total,
        }

    return await run_transaction(_tx)


@router.post("/bookings/{booking_id}/cancel")
async def cancel_booking(
    booking_id: str,
    body: CancelBookingIn,
    owner: dict = Depends(require_owner),
):
    if not body.confirmed:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Explicit confirmation is required before cancelling a booking.",
        )

    db = get_db()
    settings = get_settings()
    op_id = owner.get("operator_id") or settings.default_operator_id

    async def _tx(session: AsyncIOMotorClientSession) -> Dict[str, Any]:
        bk = await db.bookings.find_one({"operator_id": op_id, "booking_id": booking_id}, session=session)
        if not bk:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Booking not found.")
        if bk.get("status") == "CANCELLED":
            return {"status": "ALREADY_CANCELLED", "booking_id": booking_id}

        seats = int(bk.get("seats", 0))
        now = datetime.now(timezone.utc)
        await db.slots.update_one(
            {"operator_id": op_id, "slot_id": bk["slot_id"]},
            {"$inc": {"confirmed_seats": -seats, "available": seats}, "$set": {"updated_at": now}},
            session=session,
        )
        await db.bookings.update_one(
            {"operator_id": op_id, "booking_id": booking_id},
            {"$set": {"status": "CANCELLED", "cancellation_reason": body.reason, "updated_at": now}},
            session=session,
        )
        await db.owner_actions.insert_one(
            {
                "action_id": f"ACT_{uuid.uuid4().hex[:8].upper()}",
                "operator_id": op_id,
                "actor": owner.get("sub", "owner"),
                "action_type": "CANCEL_BOOKING",
                "target_id": booking_id,
                "details": {"seats_released": seats, "reason": body.reason},
                "created_at": now,
            },
            session=session,
        )
        return {"status": "CANCELLED", "booking_id": booking_id, "seats_released": seats}

    return await run_transaction(_tx)
