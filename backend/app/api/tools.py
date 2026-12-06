from fastapi import APIRouter, Depends

from app.core.security import require_tool_or_owner
from app.models.schemas import (
    AvailabilityToolRequest,
    CalculatePriceRequest,
    ConfirmBookingToolRequest,
    EscalateToolRequest,
    LogUnansweredRequest,
    ModifyHoldRequest,
    SafetyValidateRequest,
    ValidateAndHoldRequest,
    ValidateBookingRequest,
)
from app.services.availability_service import availability_service
from app.services.hold_service import hold_service
from app.services.pricing_service import pricing_service
from app.services.safety_service import safety_service
from app.services.triage_service import triage_service

router = APIRouter(prefix="/api/tools", tags=["tools"])
public_router = APIRouter(prefix="/api", tags=["departures"])


@public_router.get("/departures")
async def public_departures():
    availability = await availability_service.check_availability()
    public_fields = ("slot_id", "available", "capacity", "price_per_person", "can_fit_party")
    return {"slots": [{field: slot[field] for field in public_fields} for slot in availability["slots"]]}


@router.post("/availability")
async def tool_availability(
    body: AvailabilityToolRequest,
    caller: dict = Depends(require_tool_or_owner),
):
    return await availability_service.check_availability(
        operator_id=body.operator_id or caller.get("operator_id"),
        activity_id=body.activity_id,
        activity_query=body.activity,
        party_size=body.party_size,
        time_pref=body.time_pref,
    )


@router.post("/safety-validate")
async def tool_safety_validate(
    body: SafetyValidateRequest,
    caller: dict = Depends(require_tool_or_owner),
):
    return await safety_service.evaluate(
        operator_id=body.operator_id or caller.get("operator_id"),
        lead_id=body.lead_id,
        activity_id=body.activity_id,
        seats=body.seats,
        ages=body.ages,
        weights=body.weights,
        participants=body.participants,
        medical_flags=body.medical_flags,
        guardian_present=body.guardian_present,
        persist=bool(body.lead_id),
    )


@router.post("/validate-and-hold")
async def tool_validate_and_hold(
    body: ValidateAndHoldRequest,
    caller: dict = Depends(require_tool_or_owner),
):
    return await hold_service.validate_and_hold(body)


@router.post("/modify-hold")
async def tool_modify_hold(
    body: ModifyHoldRequest,
    caller: dict = Depends(require_tool_or_owner),
):
    return await hold_service.modify_hold(body)


@router.post("/holds/{hold_id}/confirm")
async def tool_confirm_hold(
    hold_id: str,
    caller: dict = Depends(require_tool_or_owner),
):
    return await hold_service.confirm_hold(hold_id, operator_id=caller.get("operator_id"))


@router.post("/holds/{hold_id}/cancel")
async def tool_cancel_hold(
    hold_id: str,
    caller: dict = Depends(require_tool_or_owner),
):
    return await hold_service.cancel_hold(hold_id, operator_id=caller.get("operator_id"))


@router.post("/log-unanswered")
async def tool_log_unanswered(
    body: LogUnansweredRequest,
    caller: dict = Depends(require_tool_or_owner),
):
    return await triage_service.log_knowledge_gap(
        operator_id=body.operator_id or caller.get("operator_id"),
        question=body.question,
        enquiry_id=body.enquiry_id,
    )


@router.post("/get_live_slots")
async def tool_get_live_slots(
    body: AvailabilityToolRequest,
    caller: dict = Depends(require_tool_or_owner),
):
    return await availability_service.check_availability(
        operator_id=body.operator_id or caller.get("operator_id"),
        activity_id=body.activity_id,
        activity_query=body.activity,
        party_size=body.party_size,
        time_pref=body.time_pref,
    )


@router.post("/validate_age_weight")
async def tool_validate_age_weight(
    body: SafetyValidateRequest,
    caller: dict = Depends(require_tool_or_owner),
):
    return await safety_service.evaluate(
        operator_id=body.operator_id or caller.get("operator_id"),
        lead_id=body.lead_id,
        activity_id=body.activity_id,
        seats=body.seats,
        ages=body.ages,
        weights=body.weights,
        participants=body.participants,
        medical_flags=body.medical_flags,
        guardian_present=body.guardian_present,
        persist=bool(body.lead_id),
    )


@router.post("/calculate_trip_price")
async def tool_calculate_trip_price(
    body: CalculatePriceRequest,
    caller: dict = Depends(require_tool_or_owner),
):
    return await pricing_service.calculate_trip_price(
        operator_id=body.operator_id or caller.get("operator_id"),
        activity_id=body.activity_id,
        slot_id=body.slot_id,
        seats=body.seats,
        coupon_code=body.coupon_code,
        claimed_price_inr=body.claimed_price_inr,
    )


@router.post("/validate_booking")
async def tool_validate_booking(
    body: ValidateBookingRequest,
    caller: dict = Depends(require_tool_or_owner),
):
    return await hold_service.validate_booking(
        operator_id=body.operator_id or caller.get("operator_id"),
        activity_id=body.activity_id,
        slot_id=body.slot_id,
        seats=body.seats,
        ages=body.ages,
        weights=body.weights,
        participants=body.participants,
        medical_flags=body.medical_flags,
        guardian_present=body.guardian_present,
        coupon_code=body.coupon_code,
        claimed_price_inr=body.claimed_price_inr,
    )


@router.post("/create_atomic_seat_lock")
async def tool_create_atomic_seat_lock(
    body: ValidateAndHoldRequest,
    caller: dict = Depends(require_tool_or_owner),
):
    if not body.operator_id and caller.get("operator_id"):
        body = body.model_copy(update={"operator_id": caller.get("operator_id")})
    return await hold_service.validate_and_hold(body)


@router.post("/confirm_booking")
async def tool_confirm_booking(
    body: ConfirmBookingToolRequest,
    caller: dict = Depends(require_tool_or_owner),
):
    return await hold_service.confirm_hold(
        body.hold_id,
        operator_id=body.operator_id or caller.get("operator_id"),
        attributed_to_ai=body.attributed_to_ai,
    )
