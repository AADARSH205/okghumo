import asyncio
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
from app.services.manifest_service import manifest_service
from app.services.timeline_service import timeline_service
from app.services.triage_service import triage_service
from app.services.voice_service import voice_service
from app.services.whatsapp_service import whatsapp_service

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

    (
        operator,
        raw_slots,
        raw_triage,
        raw_gaps,
        raw_faqs,
        raw_holds,
        raw_all_bookings,
        raw_leads,
        raw_owner_actions,
        raw_interactions,
        raw_voice_sessions,
        raw_voice_calls,
        raw_whatsapp_logs,
        claims,
        enquiries_count,
        leads_count,
        holds_created_count,
        converted_bookings_count,
    ) = await asyncio.gather(
        db.operators.find_one({"operator_id": op_id}, {"_id": 0}),
        db.slots.find({"operator_id": op_id}).sort("starts_at", 1).to_list(length=50),
        db.triage_items.find({"operator_id": op_id}).sort("created_at", -1).to_list(length=100),
        db.knowledge_gaps.find({"operator_id": op_id}).sort("created_at", -1).to_list(length=50),
        db.operator_faqs.find({"operator_id": op_id}).sort("approved_at", -1).to_list(length=50),
        db.holds.find({"operator_id": op_id, "status": "ACTIVE"}).to_list(length=50),
        db.bookings.find({"operator_id": op_id}).sort("created_at", -1).to_list(length=150),
        db.leads.find({"operator_id": op_id}).sort("updated_at", -1).to_list(length=200),
        db.owner_actions.find({"operator_id": op_id}).sort("created_at", -1).limit(20).to_list(length=20),
        db.interactions.find({"operator_id": op_id}).sort("created_at", -1).limit(25).to_list(length=25),
        db.customer_sessions.find({"operator_id": op_id, "channel": "voice"}).sort("created_at", -1).limit(15).to_list(length=15),
        db.voice_calls.find({"operator_id": op_id}).sort("created_at", -1).limit(15).to_list(length=15),
        db.whatsapp_messages.find({"operator_id": op_id}).sort("created_at", -1).limit(20).to_list(length=20),
        claim_service.verify_all_claims(op_id),
        db.enquiries.count_documents({"operator_id": op_id}),
        db.leads.count_documents({"operator_id": op_id}),
        db.holds.count_documents({"operator_id": op_id}),
        db.bookings.count_documents({"operator_id": op_id, "status": {"$in": ["CONFIRMED", "RESCHEDULED"]}}),
    )
    slots = _clean_docs(raw_slots)
    triage_items = _clean_docs(raw_triage)
    knowledge_gaps = _clean_docs(raw_gaps)
    approved_faqs = _clean_docs(raw_faqs)
    active_holds = _clean_docs(raw_holds)
    raw_all_bookings = _clean_docs(raw_all_bookings)
    bookings = [
        bk for bk in raw_all_bookings if str(bk.get("status", "")).upper() in ("CONFIRMED", "RESCHEDULED")
    ][:100]
    leads_docs = _clean_docs(raw_leads)
    owner_actions = _clean_docs(raw_owner_actions)
    recent_interactions = _clean_docs(raw_interactions)
    voice_sessions = _clean_docs(raw_voice_sessions)
    voice_calls = _clean_docs(raw_voice_calls)
    whatsapp_logs = _clean_docs(raw_whatsapp_logs)

    leads_by_id = {ld["lead_id"]: ld for ld in leads_docs if "lead_id" in ld}
    slots_by_id = {sl["slot_id"]: sl for sl in slots if "slot_id" in sl}

    all_bookings = []
    bookings_per_lead: Dict[str, int] = {}
    spend_per_lead: Dict[str, int] = {}
    total_confirmed_revenue = 0
    ai_attributed_bookings = 0
    ai_attributed_revenue = 0
    cancelled_bookings_count = 0

    for bk in raw_all_bookings:
        lid = bk.get("lead_id", "")
        sid = bk.get("slot_id", "")
        ld = leads_by_id.get(lid, {})
        sl = slots_by_id.get(sid, {})
        st = str(bk.get("status", "")).upper()
        price = int(bk.get("total_price") or 0)
        if st in ("CONFIRMED", "RESCHEDULED"):
            total_confirmed_revenue += price
            bookings_per_lead[lid] = bookings_per_lead.get(lid, 0) + 1
            spend_per_lead[lid] = spend_per_lead.get(lid, 0) + price
            if bk.get("attributed_to_ai"):
                ai_attributed_bookings += 1
                ai_attributed_revenue += price
        elif "CANCEL" in st:
            cancelled_bookings_count += 1
        all_bookings.append({
            **bk,
            "customer_name": ld.get("name") or bk.get("customer_name") or "Guest",
            "customer_phone": ld.get("phone") or "",
            "do_not_call": bool(ld.get("do_not_call", False)),
            "slot_label": sl.get("label") or sid,
            "day_label": sl.get("day_label") or "",
        })

    customers_list = []
    repeat_customers = 0
    for ld in leads_docs:
        lid = ld.get("lead_id", "")
        b_cnt = bookings_per_lead.get(lid, 0)
        if b_cnt > 1:
            repeat_customers += 1
        customers_list.append({
            "lead_id": lid,
            "name": ld.get("name") or "Guest",
            "phone": ld.get("phone") or "",
            "preferred_lang": ld.get("preferred_lang") or "english",
            "do_not_call": bool(ld.get("do_not_call", False)),
            "bookings_count": b_cnt,
            "total_spend_inr": spend_per_lead.get(lid, 0),
            "updated_at": ld.get("updated_at") or ld.get("created_at"),
        })

    live_activity_feed = []
    for it in recent_interactions:
        lid = it.get("lead_id", "")
        ld = leads_by_id.get(lid, {})
        live_activity_feed.append({
            "id": it.get("event_id") or str(uuid.uuid4()),
            "kind": "interaction",
            "channel": it.get("channel") or "chat",
            "event_type": it.get("event_type") or "message",
            "actor": it.get("actor") or "customer",
            "lead_id": lid or None,
            "customer_name": ld.get("name") or "Guest",
            "summary": str(it.get("content") or "")[:160],
            "created_at": it.get("created_at"),
        })
    for oa in owner_actions:
        live_activity_feed.append({
            "id": oa.get("action_id") or str(uuid.uuid4()),
            "kind": "owner_action",
            "channel": "ops",
            "event_type": oa.get("action_type") or "owner_action",
            "actor": oa.get("actor") or "owner",
            "lead_id": oa.get("lead_id") or None,
            "customer_name": oa.get("actor") or "Owner",
            "summary": f"{oa.get('action_type', 'Action')}: {oa.get('notes') or oa.get('target_id') or ''}".strip(": "),
            "target_id": oa.get("target_id"),
            "created_at": oa.get("created_at"),
        })
    live_activity_feed.sort(key=lambda x: str(x.get("created_at") or ""), reverse=True)
    live_activity_feed = live_activity_feed[:30]

    v_ready = voice_service.get_readiness()
    w_ready = whatsapp_service.get_readiness()
    channels_overview = {
        "voice": {
            "mode": v_ready.get("mode"),
            "provider": v_ready.get("voice_provider"),
            "livekit_configured": v_ready.get("livekit_configured"),
            "gemini_live_configured": v_ready.get("gemini_live_configured"),
            "recent_sessions": voice_sessions,
            "recent_calls": voice_calls,
        },
        "whatsapp": {
            "mode": w_ready.get("mode"),
            "provider": w_ready.get("provider"),
            "configured": w_ready.get("configured"),
            "business_number": w_ready.get("business_number"),
            "recent_messages": whatsapp_logs,
        },
    }

    customers_summary = {
        "total_customers": len(leads_docs),
        "repeat_customers": repeat_customers,
        "new_customers": max(0, len(leads_docs) - repeat_customers),
        "total_confirmed_revenue_inr": total_confirmed_revenue,
        "ai_attributed_bookings": ai_attributed_bookings,
        "ai_attributed_revenue_inr": ai_attributed_revenue,
        "cancelled_bookings_count": cancelled_bookings_count,
        "customers": customers_list[:50],
    }

    total_cap = sum(int(s["capacity"]) for s in slots) or 1
    total_used = sum(int(s["confirmed_seats"]) + int(s["held_seats"]) for s in slots)
    total_enquiries_val = max(enquiries_count, leads_count)
    conversion_rate_pct = (
        0.0
        if total_enquiries_val == 0
        else min(100.0, round(((len(active_holds) + converted_bookings_count) / max(total_enquiries_val, 1)) * 100, 1))
    )

    metrics = {
        "total_enquiries": total_enquiries_val,
        "needs_owner_call": sum(
            1 for t in triage_items if t["group"] == "NEEDS_OWNER_CALL" and t["status"] != "RESOLVED"
        ),
        "auto_handled": sum(1 for t in triage_items if t["group"] == "AUTO_HANDLED"),
        "safety_blocked": sum(1 for t in triage_items if t["group"] == "SAFETY_BLOCKED"),
        "active_holds": len(active_holds),
        "confirmed_bookings": len(bookings),
        "seats_filled_pct": round((total_used / total_cap) * 100, 1),
    }

    conversion_funnel = {
        "captured_leads": leads_count,
        "total_enquiries_tracked": enquiries_count,
        "holds_created": holds_created_count,
        "converted_bookings": converted_bookings_count,
        "conversion_rate_pct": conversion_rate_pct,
    }

    live_manifest = await manifest_service.get_live_manifest(operator_id=op_id)

    return {
        "operator": operator,
        "demo_mode": not settings.is_production,
        "data_provenance": live_manifest["data_provenance"],
        "live_manifest": live_manifest,
        "metrics": metrics,
        "conversion_funnel": conversion_funnel,
        "customers_summary": customers_summary,
        "channels_overview": channels_overview,
        "live_activity_feed": live_activity_feed,
        "all_bookings": all_bookings,
        "slots": slots,
        "triage_items": triage_items,
        "active_holds": active_holds,
        "bookings": bookings,
        "knowledge_gaps": knowledge_gaps,
        "approved_faqs": approved_faqs,
        "claim_evidence": claims,
        "recent_owner_actions": owner_actions,
    }


@router.get("/dashboard/manifest")
async def get_dashboard_manifest(
    slot_id: str | None = None,
    owner: dict = Depends(require_owner),
):
    op_id = owner.get("operator_id") or get_settings().default_operator_id
    return await manifest_service.get_live_manifest(operator_id=op_id, slot_id=slot_id)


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

    (
        raw_active_holds,
        raw_bookings,
        raw_enquiries,
        raw_safety_screenings,
        raw_triage_items,
        timeline,
        raw_claims,
    ) = await asyncio.gather(
        db.holds.find({"operator_id": op_id, "lead_id": lead_id}).sort("created_at", -1).to_list(length=10),
        db.bookings.find({"operator_id": op_id, "lead_id": lead_id}).sort("created_at", -1).to_list(length=10),
        db.enquiries.find({"operator_id": op_id, "lead_id": lead_id}).sort("created_at", -1).to_list(length=10),
        db.safety_screenings.find({"operator_id": op_id, "lead_id": lead_id}).sort("created_at", -1).to_list(length=10),
        db.triage_items.find({"operator_id": op_id, "lead_id": lead_id}).sort("created_at", -1).to_list(length=10),
        timeline_service.get_lead_timeline(op_id, lead_id, limit=50),
        db.claim_evidence.find({"operator_id": op_id, "lead_id": lead_id}).sort("claim_timestamp", -1).to_list(length=10),
    )
    active_holds = _clean_docs(raw_active_holds)
    bookings = _clean_docs(raw_bookings)
    enquiries = _clean_docs(raw_enquiries)
    safety_screenings = _clean_docs(raw_safety_screenings)
    triage_items = _clean_docs(raw_triage_items)
    claims = _clean_docs(raw_claims)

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


def _csv_safe(val: object) -> object:
    if isinstance(val, str) and val and val[0] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + val
    return val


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
            _csv_safe(t.get("triage_id", "")),
            _csv_safe(t.get("customer_name", "")),
            _csv_safe(t.get("customer_phone", "")),
            _csv_safe(t.get("requested_activity", "")),
            _csv_safe(t.get("group", "")),
            _csv_safe(t.get("status", "")),
            _csv_safe(t.get("reason_code", "")),
            t.get("estimated_value_inr", 0),
        ])
    output.seek(0)
    return StreamingResponse(
        iter([output.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=okghumo_daily_report.csv"},
    )
