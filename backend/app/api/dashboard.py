import csv
import io
import re
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import StreamingResponse

from app.core.config import get_settings
from app.core.security import require_owner
from app.db.mongo import get_db
from app.models.schemas import (
    ApproveKnowledgeGapRequest,
    OutboundOutcomeRequest,
    TriageAssignRequest,
    TriageResolveRequest,
)
from app.services.availability_service import availability_service
from app.services.claim_service import claim_service
from app.services.timeline_service import timeline_service
from app.services.triage_service import triage_service

router = APIRouter(prefix="/api", tags=["dashboard"])


def _iso(val: Any) -> Any:
    if isinstance(val, datetime):
        return val.isoformat()
    return val


def _clean_docs(docs: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    for d in docs:
        d.pop("_id", None)
        for k, v in list(d.items()):
            if isinstance(v, datetime):
                d[k] = v.isoformat()
    return docs


@router.get("/dashboard/state")
async def get_dashboard_state(owner: dict = Depends(require_owner)):
    db = get_db()
    settings = get_settings()
    op_id = owner.get("operator_id") or settings.default_operator_id

    await availability_service.expire_stale_holds(op_id)

    operator = await db.operators.find_one({"operator_id": op_id}, {"_id": 0})
    if operator:
        for k in ("created_at", "updated_at", "river_status_updated_at"):
            if k in operator:
                operator[k] = _iso(operator[k])
        operator.setdefault("river_status_updated_at", operator.get("updated_at") or operator.get("created_at"))
    activities_docs = await db.activities.find({"operator_id": op_id}, {"_id": 0, "activity_id": 1, "name": 1}).to_list(length=50)
    activity_names = {a["activity_id"]: a["name"] for a in activities_docs if a.get("activity_id")}
    slots = _clean_docs(
        await db.slots.find({"operator_id": op_id}).sort("starts_at", 1).to_list(length=50)
    )
    for s in slots:
        s["activity_name"] = activity_names.get(s.get("activity_id"), s.get("activity_id", "Adventure"))
    triage_items = _clean_docs(
        await db.triage_items.find({"operator_id": op_id}).sort("created_at", -1).to_list(length=100)
    )
    knowledge_gaps = _clean_docs(
        await db.knowledge_gaps.find({"operator_id": op_id}).sort("created_at", -1).to_list(length=50)
    )
    approved_faqs = _clean_docs(
        await db.operator_faqs.find({"operator_id": op_id}).sort("approved_at", -1).to_list(length=50)
    )
    active_holds = _clean_docs(
        await db.holds.find({"operator_id": op_id, "status": "ACTIVE"}).to_list(length=50)
    )
    bookings = _clean_docs(
        await db.bookings.find({"operator_id": op_id, "status": {"$in": ["CONFIRMED", "RESCHEDULED"]}}).to_list(length=100)
    )
    owner_actions = _clean_docs(
        await db.owner_actions.find({"operator_id": op_id}).sort("created_at", -1).limit(20).to_list(length=20)
    )
    claims = await claim_service.verify_all_claims(op_id)

    total_cap = sum(int(s["capacity"]) for s in slots) or 1
    total_used = sum(int(s["confirmed_seats"]) + int(s["held_seats"]) for s in slots)
    enquiries_count = await db.enquiries.count_documents({"operator_id": op_id})
    leads_count = await db.leads.count_documents({"operator_id": op_id})

    metrics = {
        "total_enquiries": max(enquiries_count, leads_count),
        "needs_owner_call": sum(
            1 for t in triage_items if t["group"] == "NEEDS_OWNER_CALL" and t["status"] != "RESOLVED"
        ),
        "auto_handled": sum(1 for t in triage_items if t["group"] == "AUTO_HANDLED"),
        "safety_blocked": sum(1 for t in triage_items if t["group"] == "SAFETY_BLOCKED"),
        "active_holds": len(active_holds),
        "confirmed_bookings": len(bookings),
        "seats_filled_pct": round((total_used / total_cap) * 100, 1),
    }

    return {
        "operator": operator,
        "metrics": metrics,
        "slots": slots,
        "triage_items": triage_items,
        "active_holds": active_holds,
        "bookings": bookings,
        "knowledge_gaps": knowledge_gaps,
        "approved_faqs": approved_faqs,
        "claim_evidence": claims,
        "recent_owner_actions": owner_actions,
    }


@router.get("/dashboard/customers/{lead_id}")
async def get_customer_detail(lead_id: str, owner: dict = Depends(require_owner)):
    db = get_db()
    settings = get_settings()
    op_id = owner.get("operator_id") or settings.default_operator_id

    lead = await db.leads.find_one({"operator_id": op_id, "lead_id": lead_id}, {"_id": 0})
    if not lead:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Customer not found.")
    for k in ("created_at", "updated_at", "consent_recorded_at"):
        if k in lead:
            lead[k] = _iso(lead[k])

    active_holds = _clean_docs(
        await db.holds.find({"operator_id": op_id, "lead_id": lead_id}).sort("created_at", -1).to_list(length=10)
    )
    bookings = _clean_docs(
        await db.bookings.find({"operator_id": op_id, "lead_id": lead_id}).sort("created_at", -1).to_list(length=10)
    )
    enquiries = _clean_docs(
        await db.enquiries.find({"operator_id": op_id, "lead_id": lead_id}).sort("created_at", -1).to_list(length=10)
    )
    safety_screenings = _clean_docs(
        await db.safety_screenings.find({"operator_id": op_id, "lead_id": lead_id}).sort("created_at", -1).to_list(length=10)
    )
    triage_items = _clean_docs(
        await db.triage_items.find({"operator_id": op_id, "lead_id": lead_id}).sort("created_at", -1).to_list(length=10)
    )
    timeline = await timeline_service.get_lead_timeline(op_id, lead_id, limit=50)
    claims = _clean_docs(
        await db.claim_evidence.find({"operator_id": op_id, "lead_id": lead_id}).sort("claim_timestamp", -1).to_list(length=10)
    )

    return {
        "lead": lead,
        "active_holds": active_holds,
        "bookings": bookings,
        "enquiries": enquiries,
        "safety_screenings": safety_screenings,
        "triage_items": triage_items,
        "timeline": timeline,
        "claim_evidence": claims,
    }


@router.post("/triage/{triage_id}/assign")
async def assign_triage_item(
    triage_id: str,
    body: TriageAssignRequest,
    owner: dict = Depends(require_owner),
):
    return await triage_service.assign_triage(
        operator_id=owner.get("operator_id"),
        triage_id=triage_id,
        assigned_to=body.assigned_to,
        owner_username=owner["sub"],
    )


@router.post("/triage/{triage_id}/resolve")
async def resolve_triage_item(
    triage_id: str,
    body: TriageResolveRequest,
    owner: dict = Depends(require_owner),
):
    return await triage_service.resolve_triage(
        operator_id=owner.get("operator_id"),
        triage_id=triage_id,
        note=body.note,
        action=body.action,
        owner_username=owner["sub"],
    )


@router.post("/triage/{triage_id}/outbound-outcome")
async def record_simulated_outbound_outcome(
    triage_id: str,
    body: OutboundOutcomeRequest,
    owner: dict = Depends(require_owner),
):
    db = get_db()
    settings = get_settings()
    op_id = owner.get("operator_id") or settings.default_operator_id
    now = datetime.now(timezone.utc)

    triage = await db.triage_items.find_one({"operator_id": op_id, "triage_id": triage_id})
    if not triage:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Triage item not found.")

    lead = await db.leads.find_one({"operator_id": op_id, "lead_id": triage["lead_id"]})
    if lead and lead.get("do_not_call"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="DNC Protection: Customer has Do-Not-Call enabled. Outbound call outcomes cannot be recorded.",
        )

    new_status = "RESOLVED" if body.outcome.value == "REACHED" else "ASSIGNED"
    await db.triage_items.update_one(
        {"_id": triage["_id"]},
        {"$set": {"status": new_status, "updated_at": now}},
    )

    await timeline_service.record_event(
        operator_id=op_id,
        session_id=triage.get("session_id") or f"SES_OWNER_{triage['lead_id']}",
        lead_id=triage["lead_id"],
        channel="owner_command_center",
        event_type="simulated_outbound",
        actor="owner",
        content=f"[SIMULATED] Outbound outcome recorded: {body.outcome.value}. {body.note}".strip(),
        metadata={"is_simulated": True, "outcome": body.outcome.value, "owner": owner["sub"]},
    )

    await triage_service.log_owner_action(
        operator_id=op_id,
        owner_username=owner["sub"],
        action_type="SIMULATED_OUTBOUND_OUTCOME",
        target_id=triage_id,
        note=f"[SIMULATED] {body.outcome.value}: {body.note}",
        is_simulated=True,
        metadata={"outcome": body.outcome.value},
    )

    return {
        "status": "RECORDED",
        "is_simulated": True,
        "label": "SIMULATED",
        "triage_id": triage_id,
        "outcome": body.outcome.value,
        "triage_status": new_status,
        "recorded_by": owner["sub"],
        "recorded_at": now.isoformat(),
    }


@router.post("/knowledge-gaps/{gap_id}/approve")
async def approve_knowledge_gap(
    gap_id: str,
    body: ApproveKnowledgeGapRequest,
    owner: dict = Depends(require_owner),
):
    db = get_db()
    settings = get_settings()
    op_id = owner.get("operator_id") or settings.default_operator_id
    now = datetime.now(timezone.utc)

    gap = await db.knowledge_gaps.find_one({"operator_id": op_id, "gap_id": gap_id})
    if not gap:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Knowledge gap not found.")

    keywords = [
        w
        for w in re.findall(r"[a-z0-9]+", gap["question"].lower())
        if len(w) > 3 and w not in {"what", "when", "where", "which", "have", "with", "your", "that", "this", "provide"}
    ][:8]

    faq_id = f"FAQ_{uuid.uuid4().hex[:8].upper()}"
    faq_doc = {
        "operator_id": op_id,
        "faq_id": faq_id,
        "question": gap["question"],
        "answer": body.answer.strip(),
        "keywords": keywords,
        "approver": owner["sub"],
        "version": 1,
        "status": "APPROVED",
        "approved_at": now,
    }
    await db.operator_faqs.insert_one(faq_doc)
    await db.knowledge_gaps.update_one(
        {"_id": gap["_id"]},
        {"$set": {"status": "APPROVED", "draft_answer": body.answer.strip(), "updated_at": now}},
    )

    await triage_service.log_owner_action(
        operator_id=op_id,
        owner_username=owner["sub"],
        action_type="APPROVE_KNOWLEDGE_GAP",
        target_id=gap_id,
        note=f"Approved as {faq_id}",
    )

    faq_doc.pop("_id", None)
    faq_doc["approved_at"] = now.isoformat()
    return {"status": "APPROVED", "gap_id": gap_id, "faq": faq_doc}


@router.get("/claims/verify")
async def verify_claims(owner: dict = Depends(require_owner)):
    op_id = owner.get("operator_id")
    claims = await claim_service.verify_all_claims(op_id)
    return {"claims": claims}


@router.get("/reports/daily")
async def get_daily_report(owner: dict = Depends(require_owner)):
    db = get_db()
    settings = get_settings()
    op_id = owner.get("operator_id") or settings.default_operator_id

    operator = await db.operators.find_one({"operator_id": op_id}, {"_id": 0})
    enquiries_count = await db.enquiries.count_documents({"operator_id": op_id})
    leads_count = await db.leads.count_documents({"operator_id": op_id})
    confirmed_bookings = await db.bookings.find(
        {"operator_id": op_id, "status": {"$in": ["CONFIRMED", "RESCHEDULED"]}}, {"_id": 0}
    ).to_list(length=200)
    cancelled_bookings = await db.bookings.count_documents({"operator_id": op_id, "status": "CANCELLED"})
    recovered_cases = await db.rescue_cases.count_documents({"operator_id": op_id, "status": "REBOOKED"})
    open_triage = await db.triage_items.count_documents({"operator_id": op_id, "status": {"$ne": "RESOLVED"}})

    return {
        "date": datetime.now(timezone.utc).date().isoformat(),
        "total_enquiries": max(enquiries_count, leads_count),
        "total_confirmed_bookings": len(confirmed_bookings),
        "total_participants": sum(int(b.get("seats", 0)) for b in confirmed_bookings),
        "cancellations": cancelled_bookings,
        "recovered_bookings": recovered_cases,
        "pending_customer_issues": open_triage,
        "river_status": (operator or {}).get("river_status", "OPEN"),
    }


@router.patch("/dashboard/customers/{lead_id}/preferences")
async def update_customer_preferences(
    lead_id: str,
    body: Dict[str, Any],
    owner: dict = Depends(require_owner),
):
    db = get_db()
    settings = get_settings()
    op_id = owner.get("operator_id") or settings.default_operator_id
    updates: Dict[str, Any] = {"updated_at": datetime.now(timezone.utc)}
    if "do_not_call" in body:
        updates["do_not_call"] = bool(body["do_not_call"])
    if "do_not_whatsapp" in body:
        updates["do_not_whatsapp"] = bool(body["do_not_whatsapp"])
    res = await db.leads.update_one({"operator_id": op_id, "lead_id": lead_id}, {"$set": updates})
    if res.matched_count == 0:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Customer not found.")
    lead = await db.leads.find_one({"operator_id": op_id, "lead_id": lead_id}, {"_id": 0})
    return {"status": "UPDATED", "lead": lead}


@router.get("/dashboard/export-csv")
async def export_daily_report_csv(owner: dict = Depends(require_owner)):
    db = get_db()
    settings = get_settings()
    op_id = owner.get("operator_id") or settings.default_operator_id

    triage_items = await db.triage_items.find({"operator_id": op_id}, {"_id": 0}).to_list(length=200)
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(["Triage ID", "Customer", "Phone", "Activity", "Group", "Status", "Reason", "Estimated Value INR"])
    for t in triage_items:
        writer.writerow([
            t.get("triage_id", ""),
            t.get("customer_name", ""),
            t.get("customer_phone", ""),
            t.get("requested_activity", ""),
            t.get("group", ""),
            t.get("status", ""),
            t.get("reason_code", ""),
            t.get("estimated_value_inr", 0),
        ])
    output.seek(0)
    return StreamingResponse(
        iter([output.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=okghumo_daily_report.csv"},
    )
