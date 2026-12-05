from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field

from app.core.config import get_settings
from app.core.security import require_owner
from app.services.rescue_service import rescue_service
from app.services.trip_pass_service import RIVER_RISE_CANCEL_MESSAGE, trip_pass_service

router = APIRouter(tags=["trip-pass-and-rescue"])


class TripPassRebookRequest(BaseModel):
    target_slot_id: str = Field(..., min_length=2)
    seats: Optional[int] = Field(default=None, ge=1, le=50)


class TripPassCallbackRequest(BaseModel):
    note: Optional[str] = Field(default=None, max_length=300)


class TripPassPartySizeRequest(BaseModel):
    seats: int = Field(..., ge=1, le=50)


class CancelBatchRescueRequest(BaseModel):
    slot_id: str = Field(..., min_length=2)
    reason: str = Field(default=RIVER_RISE_CANCEL_MESSAGE, max_length=500)


class ManualRebookRequest(BaseModel):
    target_slot_id: str = Field(..., min_length=2)


# --- Public Token-Authenticated Trip Pass Endpoints ---

@router.get("/api/trip-pass/demo/latest")
async def get_demo_trip_pass():
    """Convenience endpoint returning the primary 3 PM demo Trip Pass token."""
    pass_doc = await trip_pass_service.ensure_trip_pass(booking_id="BK_1500_ANANYA")
    return await trip_pass_service.get_trip_pass_public(pass_doc["pass_token"])


@router.get("/api/trip-pass/{pass_token}")
async def get_trip_pass(pass_token: str):
    return await trip_pass_service.get_trip_pass_public(pass_token)


@router.post("/api/trip-pass/{pass_token}/rebook")
async def rebook_trip_pass(pass_token: str, body: TripPassRebookRequest):
    return await trip_pass_service.rebook_via_trip_pass(
        pass_token=pass_token,
        target_slot_id=body.target_slot_id,
        seats_override=body.seats,
    )


@router.post("/api/trip-pass/{pass_token}/callback")
async def request_trip_pass_callback(pass_token: str, body: TripPassCallbackRequest = TripPassCallbackRequest()):
    return await trip_pass_service.request_callback_via_trip_pass(
        pass_token=pass_token,
        note=body.note,
    )


@router.post("/api/trip-pass/{pass_token}/party-size")
async def update_trip_pass_party_size(pass_token: str, body: TripPassPartySizeRequest):
    state = await trip_pass_service.get_trip_pass_public(pass_token)
    from app.db.mongo import get_db

    pass_doc = await get_db().trip_passes.find_one({"pass_token": pass_token}, {"_id": 0})
    if not pass_doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Trip Pass not found.")
    await trip_pass_service.sync_party_size(
        operator_id=pass_doc["operator_id"],
        lead_id=pass_doc["lead_id"],
        new_seats=body.seats,
        channel="trip_pass",
    )
    return await trip_pass_service.get_trip_pass_public(pass_token)


# --- Owner-Authenticated Batch Rescue Ledger Endpoints ---

@router.get("/api/rescue/ledger")
async def get_rescue_ledger(
    slot_id: Optional[str] = Query(default=None),
    owner: dict = Depends(require_owner),
):
    return await rescue_service.get_rescue_ledger(
        operator_id=owner.get("operator_id"),
        slot_id=slot_id,
    )


@router.post("/api/rescue/cancel-batch")
async def cancel_batch_and_rescue(
    body: CancelBatchRescueRequest,
    owner: dict = Depends(require_owner),
):
    return await rescue_service.cancel_batch_and_trigger_rescue(
        operator_id=owner.get("operator_id"),
        slot_id=body.slot_id,
        reason=body.reason,
        owner_username=owner["sub"],
    )


@router.post("/api/rescue/cases/{rescue_id}/resend")
async def resend_rescue_whatsapp(rescue_id: str, owner: dict = Depends(require_owner)):
    return await rescue_service.resend_whatsapp(
        operator_id=owner.get("operator_id"),
        rescue_id=rescue_id,
        owner_username=owner["sub"],
    )


@router.post("/api/rescue/cases/{rescue_id}/manual-rebook")
async def manual_rebook_case(
    rescue_id: str,
    body: ManualRebookRequest,
    owner: dict = Depends(require_owner),
):
    from app.db.mongo import get_db

    op_id = owner.get("operator_id") or get_settings().default_operator_id
    case = await get_db().rescue_cases.find_one({"operator_id": op_id, "rescue_id": rescue_id})
    if not case:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Rescue case not found.")
    return await trip_pass_service.rebook_via_trip_pass(
        pass_token=case["pass_token"],
        target_slot_id=body.target_slot_id,
    )


@router.post("/api/rescue/cases/{rescue_id}/complete-callback")
async def complete_rescue_callback(rescue_id: str, owner: dict = Depends(require_owner)):
    return await rescue_service.complete_callback(
        operator_id=owner.get("operator_id"),
        rescue_id=rescue_id,
        owner_username=owner["sub"],
    )


@router.post("/api/rescue/cases/{rescue_id}/call")
async def call_rescue_customer(rescue_id: str, owner: dict = Depends(require_owner)):
    return await rescue_service.log_call_attempt(
        operator_id=owner.get("operator_id"),
        rescue_id=rescue_id,
        owner_username=owner["sub"],
    )
