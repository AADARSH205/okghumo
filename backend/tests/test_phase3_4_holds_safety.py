import asyncio
from datetime import datetime, timedelta, timezone

import pytest

from app.db.mongo import mongo
from app.models.schemas import ModifyHoldRequest, ValidateAndHoldRequest
from app.services.availability_service import availability_service
from app.services.hold_service import hold_service
from app.services.safety_service import safety_service
from app.services.seed_service import reset_and_seed_demo_data


@pytest.mark.asyncio
async def test_t1_t2_hold_lifecycle_and_expiration():
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        db = mongo.db
        assert db is not None

        # T1: Authoritative availability check on SLOT_RAFT_1030 (capacity 12, confirmed 3 -> available 9)
        avail = await availability_service.check_availability(activity_id="ACT_RAFTING_16KM", party_size=6)
        slot_1030 = next(s for s in avail["slots"] if s["slot_id"] == "SLOT_RAFT_1030")
        assert slot_1030["available"] == 9
        assert slot_1030["can_fit_party"] is True

        # Create temporary hold of 6 seats
        hold_res = await hold_service.validate_and_hold(
            ValidateAndHoldRequest(
                call_id="t1_call",
                request_key="t1_hold_6",
                phone="+919800000103",
                name="Rohit Verma",
                activity_id="ACT_RAFTING_16KM",
                slot_id="SLOT_RAFT_1030",
                seats=6,
                ages=[25, 26, 27, 28, 29, 30],
            )
        )
        assert hold_res["hold_created"] is True
        assert hold_res["status"] == "HOLD_ACTIVE"
        assert hold_res["is_confirmed_booking"] is False
        hold_id = hold_res["hold_id"]

        # Idempotent replay returns same hold_id
        replay = await hold_service.validate_and_hold(
            ValidateAndHoldRequest(
                call_id="t1_call",
                request_key="t1_hold_6",
                phone="+919800000103",
                name="Rohit Verma",
                activity_id="ACT_RAFTING_16KM",
                slot_id="SLOT_RAFT_1030",
                seats=6,
            )
        )
        assert replay["hold_id"] == hold_id

        slot_after = await db.slots.find_one({"slot_id": "SLOT_RAFT_1030"})
        assert slot_after["held_seats"] == 6
        assert slot_after["available"] == 3

        # T2: Expire hold and verify seats are released
        await db.holds.update_one(
            {"hold_id": hold_id},
            {"$set": {"expires_at": datetime.now(timezone.utc) - timedelta(minutes=1)}},
        )
        expired_count = await availability_service.expire_stale_holds(slot_id="SLOT_RAFT_1030")
        assert expired_count >= 1
        slot_released = await db.slots.find_one({"slot_id": "SLOT_RAFT_1030"})
        assert slot_released["held_seats"] == 0
        assert slot_released["available"] == 9

        # Confirm lifecycle
        hold2 = await hold_service.validate_and_hold(
            ValidateAndHoldRequest(
                call_id="t1_call",
                request_key="t1_hold_confirm",
                phone="+919800000101",
                name="Aarav Sharma",
                activity_id="ACT_RAFTING_16KM",
                slot_id="SLOT_RAFT_0900",
                seats=2,
            )
        )
        conf = await hold_service.confirm_hold(hold2["hold_id"])
        assert conf["confirmed"] is True
        assert conf["status"] == "CONFIRMED"
        slot_0900 = await db.slots.find_one({"slot_id": "SLOT_RAFT_0900"})
        assert slot_0900["confirmed_seats"] == 4
        assert slot_0900["held_seats"] == 0
    finally:
        await mongo.close()


@pytest.mark.asyncio
async def test_t3_group_resize_6_to_9_and_capacity_preservation():
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        hold_res = await hold_service.validate_and_hold(
            ValidateAndHoldRequest(
                call_id="t3_call",
                request_key="t3_hold_6",
                phone="+919800000103",
                name="Rohit Verma",
                activity_id="ACT_RAFTING_16KM",
                slot_id="SLOT_RAFT_1030",
                seats=6,
            )
        )
        assert hold_res["hold_created"] is True

        # Resize 6 -> 9 succeeds (3 available -> 0 available)
        resize_ok = await hold_service.modify_hold(
            ModifyHoldRequest(
                call_id="t3_call",
                request_key="t3_resize_9",
                hold_id=hold_res["hold_id"],
                new_party_size=9,
            )
        )
        assert resize_ok["modified"] is True
        assert resize_ok["seats"] == 9
        assert resize_ok["total_price"] == 9 * 1500

        # Attempt resize 9 -> 10 fails and preserves 9 seats
        resize_fail = await hold_service.modify_hold(
            ModifyHoldRequest(
                call_id="t3_call",
                request_key="t3_resize_10",
                hold_id=hold_res["hold_id"],
                new_party_size=10,
            )
        )
        assert resize_fail["modified"] is False
        assert resize_fail["status"] == "INSUFFICIENT_CAPACITY"
        assert resize_fail["seats"] == 9
    finally:
        await mongo.close()


@pytest.mark.asyncio
async def test_t4_concurrent_race_for_last_3_seats():
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        db = mongo.db
        assert db is not None

        # SLOT_RAFT_1300 has exactly 3 seats available (capacity 12, confirmed 9)
        req1 = ValidateAndHoldRequest(
            call_id="race_1",
            request_key="race_k1",
            phone="+919800000201",
            name="Racer One",
            activity_id="ACT_RAFTING_16KM",
            slot_id="SLOT_RAFT_1300",
            seats=3,
        )
        req2 = ValidateAndHoldRequest(
            call_id="race_2",
            request_key="race_k2",
            phone="+919800000202",
            name="Racer Two",
            activity_id="ACT_RAFTING_16KM",
            slot_id="SLOT_RAFT_1300",
            seats=3,
        )

        r1, r2 = await asyncio.gather(
            hold_service.validate_and_hold(req1),
            hold_service.validate_and_hold(req2),
        )
        successes = [r for r in (r1, r2) if r.get("hold_created") is True]
        failures = [r for r in (r1, r2) if r.get("hold_created") is False]
        assert len(successes) == 1
        assert len(failures) == 1

        slot_1300 = await db.slots.find_one({"slot_id": "SLOT_RAFT_1300"})
        assert slot_1300["available"] == 0
        assert slot_1300["held_seats"] == 3
        assert slot_1300["confirmed_seats"] + slot_1300["held_seats"] <= slot_1300["capacity"]
    finally:
        await mongo.close()


@pytest.mark.asyncio
async def test_t5_safety_underweight_block_and_pregnancy_escalation():
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        db = mongo.db
        assert db is not None

        # 1. Underweight (38 kg) on 83m Bungee (min 40 kg) -> BLOCKED, no hold created
        underweight_res = await hold_service.validate_and_hold(
            ValidateAndHoldRequest(
                call_id="t5_underweight",
                request_key="t5_uw_1",
                phone="+919800000105",
                name="Kabir Das",
                activity_id="ACT_BUNGEE_83M",
                slot_id="SLOT_BUNGEE_1130",
                seats=1,
                ages=[22],
                weights=[38.0],
            )
        )
        assert underweight_res["hold_created"] is False
        assert underweight_res["status"] == "SAFETY_BLOCKED"
        assert underweight_res["safety"]["rule_triggered"] == "MIN_WEIGHT"
        assert underweight_res["safety"]["alternative_activity_id"] == "ACT_GIANT_SWING"

        # 2. Pregnancy on Rafting -> REVIEW + NEEDS_OWNER_CALL triage, no hold created
        preg_res = await hold_service.validate_and_hold(
            ValidateAndHoldRequest(
                call_id="t5_pregnancy",
                request_key="t5_preg_1",
                phone="+919800000104",
                name="Meera Joshi",
                activity_id="ACT_RAFTING_16KM",
                slot_id="SLOT_RAFT_0900",
                seats=2,
                medical_flags=["pregnancy"],
            )
        )
        assert preg_res["hold_created"] is False
        assert preg_res["status"] == "SAFETY_REVIEW"
        assert "pregnancy" in preg_res["safety"]["reason"].lower()

        triage = await db.triage_items.find_one(
            {"lead_id": "LEAD_MEERA", "group": "NEEDS_OWNER_CALL", "status": "OPEN"}
        )
        assert triage is not None
    finally:
        await mongo.close()
