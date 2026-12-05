from typing import List, Optional

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field

from app.core.security import require_owner
from app.services.group_passport_service import group_passport_service

router = APIRouter(tags=["group-passport-and-roster"])


class ParticipantSubmitRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    age: Optional[int] = Field(default=None, ge=1, le=105)
    weight_kg: Optional[float] = Field(default=None, ge=10, le=250)
    medical_flags: List[str] = Field(default_factory=list)
    emergency_contact: str = Field(default="", max_length=60)
    consent_given: bool = False


class ClearReviewRequest(BaseModel):
    note: str = Field(default="", max_length=300)


@router.get("/api/group-passport/demo/latest")
async def get_demo_group_passport():
    pp = await group_passport_service.ensure_group_passport(booking_id="BK_1500_ANANYA", send_whatsapp=False)
    return await group_passport_service.get_passport_public(pp["passport_token"])


@router.get("/api/group-passport/{passport_token}")
async def get_group_passport(passport_token: str):
    return await group_passport_service.get_passport_public(passport_token)


@router.post("/api/group-passport/{passport_token}/participants/{slot_index}")
async def submit_passport_participant(
    passport_token: str,
    slot_index: int,
    body: ParticipantSubmitRequest,
):
    return await group_passport_service.submit_participant(
        passport_token=passport_token,
        slot_index=slot_index,
        name=body.name,
        age=body.age,
        weight_kg=body.weight_kg,
        medical_flags=body.medical_flags,
        emergency_contact=body.emergency_contact,
        consent_given=body.consent_given,
    )


@router.get("/api/roster")
async def get_river_roster(
    slot_id: Optional[str] = Query(default=None),
    owner: dict = Depends(require_owner),
):
    return await group_passport_service.get_river_roster(
        operator_id=owner.get("operator_id"),
        slot_id=slot_id,
    )


@router.post("/api/roster/{participant_id}/check-in")
async def check_in_roster_participant(
    participant_id: str,
    owner: dict = Depends(require_owner),
):
    return await group_passport_service.check_in_participant(
        operator_id=owner.get("operator_id"),
        participant_id=participant_id,
        owner_username=owner["sub"],
    )


@router.post("/api/roster/{participant_id}/clear-review")
async def clear_roster_review(
    participant_id: str,
    body: ClearReviewRequest = ClearReviewRequest(),
    owner: dict = Depends(require_owner),
):
    return await group_passport_service.clear_safety_review(
        operator_id=owner.get("operator_id"),
        participant_id=participant_id,
        owner_username=owner["sub"],
        note=body.note,
    )
