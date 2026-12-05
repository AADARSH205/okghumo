from fastapi import APIRouter, Depends

from app.core.security import require_owner
from app.models.schemas import RescheduleExecuteRequest, ReschedulePreviewRequest
from app.services.reschedule_service import reschedule_service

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
