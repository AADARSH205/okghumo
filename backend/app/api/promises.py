from typing import Optional

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field

from app.core.security import require_owner
from app.services.promise_rule_service import promise_rule_service

router = APIRouter(tags=["promises-and-rules"])


class TeachRuleRequest(BaseModel):
    gap_id: Optional[str] = None
    rule_id: Optional[str] = None
    title: str = Field(..., min_length=3, max_length=240)
    content: str = Field(..., min_length=3, max_length=1500)
    category: str = Field(default="operations")
    activity_scope: str = Field(default="ALL")
    business_scope: str = Field(default="ALL")
    action: str = Field(default="APPROVE")  # APPROVE | REJECT | EXPERT_REVIEW
    is_ai_generated: bool = False
    overwrite_conflict: bool = False
    expected_version: Optional[int] = None
    expires_days: Optional[int] = Field(default=None, ge=1, le=365)


class SafetyAlarmActionRequest(BaseModel):
    action: str = Field(..., pattern="^(REVIEW|RESOLVE|ESCALATE)$")
    note: str = Field(default="", max_length=300)


@router.get("/api/promises/board")
async def get_promise_board(
    filter: str = Query(default="all"),
    owner: dict = Depends(require_owner),
):
    return await promise_rule_service.get_promise_board(
        operator_id=owner.get("operator_id"),
        filter_type=filter,
    )


@router.post("/api/promises/{promise_id}/complete")
async def complete_promise(promise_id: str, owner: dict = Depends(require_owner)):
    return await promise_rule_service.complete_promise(
        operator_id=owner.get("operator_id"),
        promise_id=promise_id,
        owner_username=owner["sub"],
    )


@router.post("/api/holds/{hold_id}/confirm")
async def confirm_hold(hold_id: str, owner: dict = Depends(require_owner)):
    return await promise_rule_service.confirm_hold_to_booking(
        operator_id=owner.get("operator_id"),
        hold_id=hold_id,
        owner_username=owner["sub"],
    )


@router.post("/api/holds/{hold_id}/release")
async def release_hold(hold_id: str, owner: dict = Depends(require_owner)):
    return await promise_rule_service.release_hold(
        operator_id=owner.get("operator_id"),
        hold_id=hold_id,
        owner_username=owner["sub"],
    )


@router.post("/api/safety-alarms/{screening_id}/action")
async def handle_safety_alarm(
    screening_id: str,
    body: SafetyAlarmActionRequest,
    owner: dict = Depends(require_owner),
):
    return await promise_rule_service.handle_safety_alarm(
        operator_id=owner.get("operator_id"),
        screening_id=screening_id,
        action=body.action,
        note=body.note,
        owner_username=owner["sub"],
    )


@router.post("/api/rules/teach")
async def teach_rule(body: TeachRuleRequest, owner: dict = Depends(require_owner)):
    return await promise_rule_service.teach_rule(
        operator_id=owner.get("operator_id"),
        gap_id=body.gap_id,
        rule_id=body.rule_id,
        title=body.title,
        content=body.content,
        category=body.category,
        activity_scope=body.activity_scope,
        business_scope=body.business_scope,
        action=body.action,
        owner_username=owner["sub"],
        is_ai_generated=body.is_ai_generated,
        overwrite_conflict=body.overwrite_conflict,
        expected_version=body.expected_version,
        expires_days=body.expires_days,
    )
