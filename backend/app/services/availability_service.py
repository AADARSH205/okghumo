from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from motor.motor_asyncio import AsyncIOMotorClientSession

from app.core.config import get_settings
from app.db.mongo import get_db, run_transaction


class AvailabilityService:
    async def expire_stale_holds_in_session(
        self,
        session: AsyncIOMotorClientSession,
        operator_id: str,
        slot_id: Optional[str] = None,
    ) -> int:
        db = get_db()
        now = datetime.now(timezone.utc)
        query: Dict[str, Any] = {
            "operator_id": operator_id,
            "status": "ACTIVE",
            "expires_at": {"$lte": now},
        }
        if slot_id:
            query["slot_id"] = slot_id

        expired_count = 0
        cursor = db.holds.find(query, session=session)
        async for hold in cursor:
            res = await db.holds.update_one(
                {"_id": hold["_id"], "status": "ACTIVE"},
                {"$set": {"status": "EXPIRED", "updated_at": now}},
                session=session,
            )
            if res.modified_count == 1:
                seats = int(hold["seats"])
                await db.slots.update_one(
                    {"operator_id": operator_id, "slot_id": hold["slot_id"]},
                    {
                        "$inc": {"held_seats": -seats, "available": seats, "version": 1},
                    },
                    session=session,
                )
                expired_count += 1
        return expired_count

    async def expire_stale_holds(self, operator_id: Optional[str] = None, slot_id: Optional[str] = None) -> int:
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id
        return await run_transaction(lambda s: self.expire_stale_holds_in_session(s, op_id, slot_id))

    async def check_availability(
        self,
        *,
        operator_id: Optional[str] = None,
        activity_id: Optional[str] = None,
        activity_query: Optional[str] = None,
        party_size: int = 1,
        time_pref: Optional[str] = None,
        day_label: Optional[str] = None,
    ) -> Dict[str, Any]:
        db = get_db()
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id

        # Sweep expired holds first so availability is always authoritative
        await self.expire_stale_holds(op_id)

        operator = await db.operators.find_one({"operator_id": op_id}, {"_id": 0})
        act_filter: Dict[str, Any] = {"operator_id": op_id}
        if activity_id:
            act_filter["activity_id"] = activity_id
        elif activity_query:
            q = activity_query.lower()
            if "bungee" in q:
                act_filter["activity_id"] = "ACT_BUNGEE_83M"
            elif "swing" in q:
                act_filter["activity_id"] = "ACT_GIANT_SWING"
            elif "camp" in q or "cliff" in q:
                act_filter["activity_id"] = "ACT_CLIFF_CAMP"
            elif "raft" in q:
                act_filter["activity_id"] = "ACT_RAFTING_16KM"

        activities = await db.activities.find(act_filter, {"_id": 0}).to_list(length=20)
        act_map = {a["activity_id"]: a for a in activities}

        slot_filter: Dict[str, Any] = {"operator_id": op_id}
        if act_map:
            slot_filter["activity_id"] = {"$in": list(act_map.keys())}
        if day_label:
            slot_filter["day_label"] = day_label

        slots = await db.slots.find(slot_filter, {"_id": 0}).sort("starts_at", 1).to_list(length=50)

        results: List[Dict[str, Any]] = []
        for s in slots:
            if time_pref and time_pref.lower() not in s["label"].lower():
                # Soft filter if time_pref matches specific label; otherwise include all open slots
                pass
            act = act_map.get(s["activity_id"], {})
            avail = max(0, int(s["capacity"]) - int(s["confirmed_seats"]) - int(s["held_seats"]))
            raw_status = str(s["status"]).upper()
            if raw_status == "OPEN":
                availability_status = "FULL" if avail == 0 else "OPEN"
            elif raw_status in ("BLOCKED", "HOLD_ONLY", "WARNING_HOLD"):
                availability_status = "BLOCKED"
            else:
                availability_status = "CLOSED"
            can_fit = availability_status == "OPEN" and avail >= party_size
            results.append({
                "slot_id": s["slot_id"],
                "activity_id": s["activity_id"],
                "activity_name": act.get("name", s["activity_id"]),
                "label": s["label"],
                "day_label": s.get("day_label", "Saturday"),
                "starts_at": s["starts_at"].isoformat() if isinstance(s["starts_at"], datetime) else str(s["starts_at"]),
                "capacity": s["capacity"],
                "confirmed_seats": s["confirmed_seats"],
                "held_seats": s["held_seats"],
                "available": avail,
                "price_per_person": s["price_per_person"],
                "status": s["status"],
                "availability_status": availability_status,
                "can_fit_party": can_fit,
            })

        return {
            "operator_id": op_id,
            "river_status": operator.get("river_status", "OPEN") if operator else "OPEN",
            "party_size": party_size,
            "slots": results,
            "matching_slots": [r for r in results if r["can_fit_party"]],
        }


availability_service = AvailabilityService()
