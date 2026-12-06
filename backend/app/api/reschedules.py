from typing import List, Optional

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from app.core.security import require_owner
from app.models.schemas import RescheduleExecuteRequest, ReschedulePreviewRequest
from app.services.reschedule_service import reschedule_service


class RiverRiseWorkflowRequest(BaseModel):
    trigger_source: str = Field(..., min_length=2, max_length=80)
    verified_trigger: bool = False
    reason: str = Field(default="Verified river-rise safety alert", max_length=300)
    workflow_time: Optional[str] = Field(default=None, max_length=10)
    slot_ids: Optional[List[str]] = None
    operator_id: Optional[str] = None

router = APIRouter(prefix="/api/reschedules", tags=["reschedules"])


@router.post("/preview")
async def preview_reschedule(
    body: ReschedulePreviewRequest,
    owner: dict = Depends(require_owner),
):
    return await reschedule_service.preview_cancellation(
        operator_id=body.operator_id or owner.get("operator_id"),
        slot_id=body.slot_id,
        reason=body.reason,
        owner_username=owner["sub"],
    )


@router.post("/{job_id}/execute")
async def execute_reschedule(
    job_id: str,
    body: RescheduleExecuteRequest,
    owner: dict = Depends(require_owner),
):
    return await reschedule_service.execute_cancellation(
        operator_id=owner.get("operator_id"),
        job_id=job_id,
        confirmation_text=body.confirmation_text,
        preview_version=body.preview_version,
        owner_username=owner["sub"],
    )


@router.post("/{job_id}/stop")
async def stop_reschedule(
    job_id: str,
    owner: dict = Depends(require_owner),
):
    return await reschedule_service.stop_cancellation(
        operator_id=owner.get("operator_id"),
        job_id=job_id,
        owner_username=owner["sub"],
    )


@router.post("/river-rise/evaluate")
async def evaluate_river_rise(
    body: RiverRiseWorkflowRequest,
    owner: dict = Depends(require_owner),
):
    return await reschedule_service.evaluate_river_rise_workflow(
        operator_id=body.operator_id or owner.get("operator_id"),
        trigger_source=body.trigger_source,
        verified_trigger=body.verified_trigger,
        reason=body.reason,
        workflow_time=body.workflow_time,
        slot_ids=body.slot_ids,
        owner_username=owner["sub"],
    )
