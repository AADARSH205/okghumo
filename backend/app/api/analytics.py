import asyncio
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Literal, Optional
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field

from app.core.config import get_settings
from app.core.security import require_owner
from app.db.mongo import get_db

IST = ZoneInfo("Asia/Kolkata")
router = APIRouter(prefix="/api/analytics", tags=["analytics"])

EXPENSE_CATEGORIES = (
    "guide_instructor",
    "equipment",
    "transport",
    "vendor_payment",
    "marketing",
    "platform_fee",
    "other",
)


class ExpenseCreateRequest(BaseModel):
    category: str = Field(..., min_length=2, max_length=60)
    amount_inr: float = Field(..., gt=0)
    activity_id: Optional[str] = None
    slot_id: Optional[str] = None
    expense_date: str = Field(..., description="YYYY-MM-DD in Asia/Kolkata")
    description: str = Field(..., min_length=2, max_length=240)
    cost_type: Literal["fixed", "variable"] = "fixed"
    per_passenger: bool = False


class ExpenseUpdateRequest(BaseModel):
    category: Optional[str] = Field(default=None, min_length=2, max_length=60)
    amount_inr: Optional[float] = Field(default=None, gt=0)
    activity_id: Optional[str] = None
    slot_id: Optional[str] = None
    expense_date: Optional[str] = None
    description: Optional[str] = Field(default=None, min_length=2, max_length=240)
    cost_type: Optional[Literal["fixed", "variable"]] = None
    per_passenger: Optional[bool] = None


def _parse_ist_window(
    preset: str,
    start_date: Optional[str],
    end_date: Optional[str],
) -> tuple[datetime, datetime, datetime, datetime, str, str]:
    now_ist = datetime.now(IST)
    today_start_ist = now_ist.replace(hour=0, minute=0, second=0, microsecond=0)

    if preset == "today":
        s_ist = today_start_ist
        e_ist = today_start_ist + timedelta(days=1) - timedelta(microseconds=1)
    elif preset == "7d":
        s_ist = today_start_ist - timedelta(days=6)
        e_ist = today_start_ist + timedelta(days=1) - timedelta(microseconds=1)
    elif preset == "30d":
        s_ist = today_start_ist - timedelta(days=29)
        e_ist = today_start_ist + timedelta(days=1) - timedelta(microseconds=1)
    elif preset == "this_month":
        s_ist = today_start_ist.replace(day=1)
        e_ist = today_start_ist + timedelta(days=1) - timedelta(microseconds=1)
    elif preset == "last_month":
        first_this = today_start_ist.replace(day=1)
        e_ist = first_this - timedelta(microseconds=1)
        s_ist = e_ist.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    elif preset == "custom" and start_date and end_date:
        try:
            sd = datetime.strptime(start_date, "%Y-%m-%d").replace(tzinfo=IST)
            ed = datetime.strptime(end_date, "%Y-%m-%d").replace(
                hour=23, minute=59, second=59, microsecond=999999, tzinfo=IST
            )
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Custom dates must use YYYY-MM-DD format.",
            ) from exc
        if ed < sd:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="end_date must be on or after start_date.",
            )
        s_ist, e_ist = sd, ed
    else:
        s_ist = today_start_ist - timedelta(days=6)
        e_ist = today_start_ist + timedelta(days=1) - timedelta(microseconds=1)

    span = e_ist - s_ist + timedelta(microseconds=1)
    prev_e_ist = s_ist - timedelta(microseconds=1)
    prev_s_ist = prev_e_ist - span + timedelta(microseconds=1)

    return (
        s_ist.astimezone(timezone.utc),
        e_ist.astimezone(timezone.utc),
        prev_s_ist.astimezone(timezone.utc),
        prev_e_ist.astimezone(timezone.utc),
        s_ist.strftime("%Y-%m-%d"),
        e_ist.strftime("%Y-%m-%d"),
    )


def _to_ist_dt(val: Any) -> Optional[datetime]:
    if val is None:
        return None
    if isinstance(val, datetime):
        dt = val if val.tzinfo else val.replace(tzinfo=timezone.utc)
        return dt.astimezone(IST)
    if isinstance(val, str):
        try:
            dt = datetime.fromisoformat(val.replace("Z", "+00:00"))
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            return dt.astimezone(IST)
        except ValueError:
            return None
    return None


def _bucket_key(dt_ist: datetime, granularity: str) -> str:
    if granularity == "monthly":
        return dt_ist.strftime("%Y-%m")
    if granularity == "weekly":
        monday = dt_ist - timedelta(days=dt_ist.weekday())
        return monday.strftime("%Y-%m-%d")
    return dt_ist.strftime("%Y-%m-%d")


def _clean(doc: Dict[str, Any]) -> Dict[str, Any]:
    out = dict(doc)
    out.pop("_id", None)
    for k, v in list(out.items()):
        if isinstance(v, datetime):
            out[k] = v.isoformat()
    return out


def _normalize_channel(raw: Any) -> str:
    c = str(raw or "").strip().lower()
    if c in ("chat", "web", "web_chat", "widget"):
        return "web_chat"
    if c in ("voice", "vapi", "livekit", "bolna", "phone"):
        return "voice"
    if c in ("whatsapp", "wa"):
        return "whatsapp"
    if c in ("operator", "owner", "ops", "manual"):
        return "operator"
    return "unattributed"


@router.get("/summary")
async def get_analytics_summary(
    preset: Literal["today", "7d", "30d", "this_month", "last_month", "custom"] = Query(default="7d"),
    start_date: Optional[str] = Query(default=None),
    end_date: Optional[str] = Query(default=None),
    granularity: Literal["daily", "weekly", "monthly"] = Query(default="daily"),
    activity_id: Optional[str] = Query(default=None),
    channel: Optional[str] = Query(default=None),
    owner: dict = Depends(require_owner),
):
    db = get_db()
    settings = get_settings()
    op_id = owner.get("operator_id") or settings.default_operator_id

    s_utc, e_utc, prev_s_utc, prev_e_utc, s_label, e_label = _parse_ist_window(
        preset, start_date, end_date
    )

    # Fetch scoped collections concurrently without silent 1,000-doc truncation
    (
        raw_activities,
        raw_slots,
        raw_bookings,
        raw_enquiries,
        raw_holds,
        raw_leads,
        raw_expenses,
        raw_rescue,
        raw_sessions,
    ) = await asyncio.gather(
        db.activities.find({"operator_id": op_id}, {"_id": 0}).to_list(length=None),
        db.slots.find({"operator_id": op_id}, {"_id": 0}).sort("starts_at", 1).to_list(length=None),
        db.bookings.find({"operator_id": op_id}, {"_id": 0}).to_list(length=None),
        db.enquiries.find({"operator_id": op_id}, {"_id": 0}).to_list(length=None),
        db.holds.find({"operator_id": op_id}, {"_id": 0}).to_list(length=None),
        db.leads.find({"operator_id": op_id}, {"_id": 0}).to_list(length=None),
        db.expenses.find(
            {"operator_id": op_id, "expense_date": {"$gte": s_label, "$lte": e_label}},
            {"_id": 0},
        ).to_list(length=None),
        db.rescue_cases.find({"operator_id": op_id}, {"_id": 0}).to_list(length=None),
        db.customer_sessions.find({"operator_id": op_id}, {"_id": 0}).to_list(length=None),
    )
    activities = [_clean(a) for a in raw_activities]
    slots = [_clean(s) for s in raw_slots]
    all_bookings = [_clean(b) for b in raw_bookings]
    all_enquiries = [_clean(e) for e in raw_enquiries]
    all_holds = [_clean(h) for h in raw_holds]
    all_leads = [_clean(l) for l in raw_leads]
    curr_expenses_raw = [_clean(x) for x in raw_expenses]
    all_rescue_cases = [_clean(r) for r in raw_rescue]
    sessions = [_clean(s) for s in raw_sessions]

    act_name_map = {a["activity_id"]: a["name"] for a in activities if "activity_id" in a}
    slot_map = {s["slot_id"]: s for s in slots if "slot_id" in s}

    def _in_range(dt_val: Any, start_u: datetime, end_u: datetime) -> bool:
        dt_ist = _to_ist_dt(dt_val)
        if not dt_ist:
            return False
        dt_u = dt_ist.astimezone(timezone.utc)
        return start_u <= dt_u <= end_u

    def _booking_channel(b: Dict[str, Any]) -> str:
        # Strict booking-level attribution only; never infer revenue from unrelated sessions
        explicit = b.get("conversion_channel") or b.get("channel")
        if explicit:
            return _normalize_channel(explicit)
        return "unattributed"

    # Deduplicate rescheduled chains so original and replacement bookings are never double-counted
    superseded_ids = {
        str(b.get("rescheduled_from_booking_id"))
        for b in all_bookings
        if b.get("rescheduled_from_booking_id")
    } | {
        str(b.get("booking_id"))
        for b in all_bookings
        if b.get("superseded_by_booking_id")
    }
    qualifying_statuses = {"CONFIRMED", "RESCHEDULED"}

    curr_bookings = [
        b
        for b in all_bookings
        if b.get("status") in qualifying_statuses
        and str(b.get("booking_id")) not in superseded_ids
        and _in_range(b.get("created_at"), s_utc, e_utc)
        and (not activity_id or b.get("activity_id") == activity_id)
        and (not channel or _booking_channel(b) == channel)
    ]
    prev_bookings = [
        b
        for b in all_bookings
        if b.get("status") in qualifying_statuses
        and str(b.get("booking_id")) not in superseded_ids
        and _in_range(b.get("created_at"), prev_s_utc, prev_e_utc)
        and (not activity_id or b.get("activity_id") == activity_id)
        and (not channel or _booking_channel(b) == channel)
    ]

    # Graph 1: Revenue Trend
    trend_buckets: Dict[str, Dict[str, Any]] = {}
    for b in curr_bookings:
        dt_ist = _to_ist_dt(b.get("created_at"))
        if not dt_ist:
            continue
        bk_key = _bucket_key(dt_ist, granularity)
        bucket = trend_buckets.setdefault(
            bk_key,
            {"period": bk_key, "confirmed_booking_value_inr": 0, "bookings_count": 0, "passengers": 0, "booking_ids": []},
        )
        bucket["confirmed_booking_value_inr"] += int(b.get("total_price") or 0)
        bucket["bookings_count"] += 1
        bucket["passengers"] += int(b.get("seats") or 0)
        bucket["booking_ids"].append(b["booking_id"])

    revenue_series = sorted(trend_buckets.values(), key=lambda x: x["period"])
    curr_revenue = sum(int(b.get("total_price") or 0) for b in curr_bookings)
    prev_revenue = sum(int(b.get("total_price") or 0) for b in prev_bookings)
    rev_change_pct = (
        None
        if prev_revenue == 0
        else round(((curr_revenue - prev_revenue) / prev_revenue) * 100, 1)
    )

    # Filter expenses in date window (DB already scoped by s_label..e_label)
    curr_expenses = [
        x
        for x in curr_expenses_raw
        if not activity_id or x.get("activity_id") == activity_id or (
            x.get("slot_id") and slot_map.get(x.get("slot_id", ""), {}).get("activity_id") == activity_id
        )
    ]

    # Graph 2: Activity Performance + Exact Slot/Activity Expense Allocation
    act_stats: Dict[str, Dict[str, Any]] = {}
    slot_passengers: Dict[tuple[str, str], int] = {}
    for b in curr_bookings:
        aid = b.get("activity_id") or "UNKNOWN"
        sid = b.get("slot_id") or ""
        pax_b = int(b.get("seats") or 0)
        if sid:
            slot_passengers[(aid, sid)] = slot_passengers.get((aid, sid), 0) + pax_b
        st = act_stats.setdefault(
            aid,
            {
                "activity_id": aid,
                "activity_name": act_name_map.get(aid, aid),
                "confirmed_booking_value_inr": 0,
                "bookings_count": 0,
                "passengers": 0,
                "direct_costs_inr": 0.0,
                "has_cost_data": False,
                "cost_records_count": 0,
                "_categories": set(),
            },
        )
        st["confirmed_booking_value_inr"] += int(b.get("total_price") or 0)
        st["bookings_count"] += 1
        st["passengers"] += pax_b

    unallocated_overhead_inr = 0.0
    total_direct_costs_inr = 0.0
    for exp in curr_expenses:
        exp_slot_id = exp.get("slot_id")
        aid = exp.get("activity_id") or (slot_map.get(exp_slot_id or "", {}).get("activity_id"))
        amt = float(exp.get("amount_inr") or 0)
        if not aid:
            unallocated_overhead_inr += amt
            continue
        if aid not in act_stats:
            act_stats[aid] = {
                "activity_id": aid,
                "activity_name": act_name_map.get(aid, aid),
                "confirmed_booking_value_inr": 0,
                "bookings_count": 0,
                "passengers": 0,
                "direct_costs_inr": 0.0,
                "has_cost_data": False,
                "cost_records_count": 0,
                "_categories": set(),
            }
        if exp.get("per_passenger"):
            pax = slot_passengers.get((aid, exp_slot_id), 0) if exp_slot_id else act_stats[aid]["passengers"]
            effective_cost = amt * pax
        else:
            effective_cost = amt
        act_stats[aid]["direct_costs_inr"] += effective_cost
        act_stats[aid]["has_cost_data"] = True
        act_stats[aid]["cost_records_count"] += 1
        act_stats[aid]["_categories"].add(str(exp.get("category") or "other"))
        total_direct_costs_inr += effective_cost

    required_core_categories = {"guide_instructor", "equipment", "transport"}
    activity_rows: List[Dict[str, Any]] = []
    for aid, st in act_stats.items():
        logged_cats = st.pop("_categories", set())
        missing_cats = sorted(required_core_categories - logged_cats)
        rev = st["confirmed_booking_value_inr"]
        cnt = st["bookings_count"]
        avg_val = round(rev / cnt, 1) if cnt else 0.0
        if st["has_cost_data"]:
            costs = round(st["direct_costs_inr"], 2)
            contrib = round(rev - costs, 2)
            margin = round((contrib / rev) * 100, 1) if rev > 0 else 0.0
            cost_status = "complete"
        else:
            costs = None
            contrib = None
            margin = None
            cost_status = "incomplete"
        activity_rows.append({
            **st,
            "avg_booking_value_inr": avg_val,
            "direct_costs_inr": costs,
            "contribution_profit_inr": contrib,
            "contribution_margin_pct": margin,
            "cost_status": cost_status,
            "missing_cost_categories": missing_cats,
        })

    activity_rows.sort(
        key=lambda r: (
            1 if r["contribution_profit_inr"] is not None else 0,
            r["contribution_profit_inr"] if r["contribution_profit_inr"] is not None else r["confirmed_booking_value_inr"],
        ),
        reverse=True,
    )
    activities_with_costs = sum(1 for r in activity_rows if r["has_cost_data"])
    cost_coverage_pct = round((activities_with_costs / len(activity_rows)) * 100, 1) if activity_rows else 0.0

    # Graph 3: Trip & Departure Occupancy
    trip_rows: List[Dict[str, Any]] = []
    for sl in slots:
        if activity_id and sl.get("activity_id") != activity_id:
            continue
        cap = int(sl.get("capacity") or 0)
        conf = int(sl.get("confirmed_seats") or 0)
        held = int(sl.get("held_seats") or 0)
        avail = int(sl.get("available") or 0)
        occ_pct = round(((conf + held) / cap) * 100, 1) if cap > 0 else 0.0
        demand_band = (
            "cancelled"
            if sl.get("status") != "OPEN"
            else ("high" if occ_pct >= 75 else ("moderate" if occ_pct >= 40 else "low"))
        )
        trip_rows.append({
            "slot_id": sl["slot_id"],
            "label": sl["label"],
            "activity_id": sl.get("activity_id"),
            "capacity": cap,
            "confirmed_seats": conf,
            "held_seats": held,
            "available_seats": avail,
            "occupancy_pct": occ_pct,
            "status": sl.get("status"),
            "demand_band": demand_band,
        })

    # Graph 4: Journey-Based Conversion Funnel (distinct customer journeys per stage)
    curr_enquiries = [e for e in all_enquiries if _in_range(e.get("created_at"), s_utc, e_utc)]
    curr_leads = [l for l in all_leads if _in_range(l.get("created_at"), s_utc, e_utc)]
    curr_holds = [
        h
        for h in all_holds
        if _in_range(h.get("created_at"), s_utc, e_utc)
        and (not activity_id or h.get("activity_id") == activity_id)
    ]
    lead_ids_in_leads = {str(l.get("lead_id")) for l in curr_leads if l.get("lead_id")}
    enquiry_journey_ids = (
        {str(e.get("lead_id") or e.get("enquiry_id")) for e in curr_enquiries if (e.get("lead_id") or e.get("enquiry_id"))}
        | lead_ids_in_leads
    )
    hold_journey_ids = {str(h.get("lead_id") or h.get("hold_id")) for h in curr_holds if (h.get("lead_id") or h.get("hold_id"))}
    confirmed_journey_ids = {str(b.get("lead_id") or b.get("booking_id")) for b in curr_bookings if (b.get("lead_id") or b.get("booking_id"))}

    enq_cnt = len(enquiry_journey_ids)
    lead_cnt = len(lead_ids_in_leads)
    hold_cnt = len(hold_journey_ids)
    book_journey_cnt = len(confirmed_journey_ids)
    book_cnt = len(curr_bookings)
    funnel_stages = [
        {
            "stage": "Enquiries",
            "count": enq_cnt,
            "conversion_from_prev_pct": 100.0 if enq_cnt > 0 else 0.0,
        },
        {
            "stage": "Captured Leads",
            "count": lead_cnt,
            "conversion_from_prev_pct": round((lead_cnt / enq_cnt) * 100, 1) if enq_cnt > 0 else 0.0,
        },
        {
            "stage": "Temporary Holds",
            "count": hold_cnt,
            "conversion_from_prev_pct": round((hold_cnt / lead_cnt) * 100, 1) if lead_cnt > 0 else 0.0,
        },
        {
            "stage": "Confirmed Bookings",
            "count": book_journey_cnt,
            "conversion_from_prev_pct": round((book_journey_cnt / hold_cnt) * 100, 1) if hold_cnt > 0 else 0.0,
        },
    ]

    # Graph 5: Communication Channel Performance (strict attribution)
    ch_stats: Dict[str, Dict[str, Any]] = {}
    for ch_key in ("web_chat", "voice", "whatsapp", "operator", "unattributed"):
        ch_stats[ch_key] = {
            "channel": ch_key,
            "enquiries_count": 0,
            "bookings_count": 0,
            "confirmed_booking_value_inr": 0,
            "avg_booking_value_inr": 0.0,
            "conversion_rate_pct": 0.0,
        }
    for sess in sessions:
        if _in_range(sess.get("created_at"), s_utc, e_utc):
            ck = _normalize_channel(sess.get("channel"))
            ch_stats[ck]["enquiries_count"] += 1
    for b in curr_bookings:
        ck = _booking_channel(b)
        ch_stats[ck]["bookings_count"] += 1
        ch_stats[ck]["confirmed_booking_value_inr"] += int(b.get("total_price") or 0)

    channel_rows: List[Dict[str, Any]] = []
    for ck, st in ch_stats.items():
        if st["enquiries_count"] == 0 and st["bookings_count"] == 0:
            continue
        st["avg_booking_value_inr"] = (
            round(st["confirmed_booking_value_inr"] / st["bookings_count"], 1)
            if st["bookings_count"] > 0
            else 0.0
        )
        st["conversion_rate_pct"] = (
            round((st["bookings_count"] / st["enquiries_count"]) * 100, 1)
            if st["enquiries_count"] > 0
            else 0.0
        )
        channel_rows.append(st)

    # Graph 6: Customer Growth & Retention
    lead_booking_counts: Dict[str, int] = {}
    lead_spend: Dict[str, int] = {}
    for b in all_bookings:
        if b.get("status") in qualifying_statuses:
            lid = b.get("lead_id", "")
            lead_booking_counts[lid] = lead_booking_counts.get(lid, 0) + 1
            lead_spend[lid] = lead_spend.get(lid, 0) + int(b.get("total_price") or 0)
    total_cust = len(all_leads)
    returning_cust = sum(1 for c in lead_booking_counts.values() if c > 1)
    new_cust = max(0, total_cust - returning_cust)
    repeat_rate = round((returning_cust / total_cust) * 100, 1) if total_cust > 0 else 0.0
    avg_booking_val = round(curr_revenue / book_cnt, 1) if book_cnt > 0 else 0.0

    # Graph 7: Cancellation & Revenue Recovery (period-filtered & deduplicated by booking_id)
    period_rescue_raw = [
        r
        for r in all_rescue_cases
        if _in_range(r.get("created_at") or r.get("updated_at"), s_utc, e_utc)
        and (not activity_id or slot_map.get(r.get("source_slot_id", ""), {}).get("activity_id") == activity_id)
    ]
    rescue_by_booking: Dict[str, Dict[str, Any]] = {}
    for r in period_rescue_raw:
        bid = str(r.get("booking_id") or r.get("rescue_id") or "")
        rescue_by_booking[bid] = r
    rescue_cases = list(rescue_by_booking.values())
    cancelled_value = sum(int(r.get("revenue_inr") or 0) for r in rescue_cases)
    recovered_value = sum(
        int(r.get("revenue_inr") or 0) for r in rescue_cases if r.get("status") == "REBOOKED"
    )
    pending_rescue_cases = [
        r for r in rescue_cases if r.get("status") not in ("REBOOKED", "CALLBACK_COMPLETED")
    ]
    revenue_at_risk = sum(int(r.get("revenue_inr") or 0) for r in pending_rescue_cases)
    failed_wa_count = sum(1 for r in rescue_cases if r.get("whatsapp_status") == "DELIVERY_FAILED")

    # Part 4: "Where Should I Focus?" Business Intelligence Insights
    insights: List[Dict[str, Any]] = []
    low_trips = [t for t in trip_rows if t["demand_band"] == "low"]
    if low_trips:
        top_low = max(low_trips, key=lambda x: x["available_seats"])
        insights.append({
            "id": "insight-low-occ",
            "category": "Low Occupancy",
            "detected": f"{top_low['label']} has {top_low['available_seats']} free seats ({top_low['occupancy_pct']}% full).",
            "evidence": f"{top_low['confirmed_seats']} confirmed + {top_low['held_seats']} held out of {top_low['capacity']} capacity.",
            "why_it_matters": "Empty seats at departure represent uncaptured margin with fixed guide costs already committed.",
            "action": "Promote this departure via Oki & WhatsApp offers for flexible guests.",
            "target_tab": "operations",
        })

    high_trips = [t for t in trip_rows if t["demand_band"] == "high"]
    if high_trips:
        top_high = high_trips[0]
        insights.append({
            "id": "insight-high-demand",
            "category": "High Demand",
            "detected": f"{top_high['label']} is {top_high['occupancy_pct']}% booked ({top_high['available_seats']} seats left).",
            "evidence": f"{top_high['confirmed_seats']} confirmed seats out of {top_high['capacity']}.",
            "why_it_matters": "Large groups asking for this slot risk spilling over unless directed to nearby times.",
            "action": "Highlight alternative open departures to incoming group enquiries.",
            "target_tab": "operations",
        })

    active_holds_in_range = [h for h in curr_holds if h.get("status") == "ACTIVE"]
    if hold_cnt > 0 and book_cnt < hold_cnt:
        insights.append({
            "id": "insight-hold-dropoff",
            "category": "Booking Drop-Off",
            "detected": f"{hold_cnt} temporary holds created vs {book_cnt} confirmed bookings in this period.",
            "evidence": f"{len(active_holds_in_range)} hold(s) currently awaiting confirmation.",
            "why_it_matters": "Guests showing high intent may abandon after the 15-minute hold expires.",
            "action": "Follow up on unconfirmed holds in To-Do & Promises.",
            "target_tab": "promises",
        })

    if pending_rescue_cases:
        insights.append({
            "id": "insight-rescue-recovery",
            "category": "Revenue Recovery",
            "detected": f"{len(pending_rescue_cases)} cancelled-trip guest case(s) remain unresolved.",
            "evidence": f"₹{revenue_at_risk:,} booking value at risk ({failed_wa_count} WhatsApp delivery failure(s)).",
            "why_it_matters": "Prompt relocation or phone outreach saves cancellations from turning into refunds.",
            "action": "Open Cancelled Trips & Moving Guests to relocate passengers.",
            "target_tab": "rescue",
        })

    if cost_coverage_pct < 100.0:
        insights.append({
            "id": "insight-cost-incomplete",
            "category": "Profitability Tracking",
            "detected": f"Cost data incomplete ({cost_coverage_pct}% of active activities have recorded costs).",
            "evidence": f"Confirmed booking value is ₹{curr_revenue:,}, with {len(curr_expenses)} expense record(s) logged.",
            "why_it_matters": "Contribution profit and margin cannot be verified without direct guide, equipment, and transport costs.",
            "action": "Add direct costs in the Expense Ledger below to unlock profit rankings.",
            "target_tab": "analytics",
        })

    # Actionable Scorecard
    total_cap = sum(t["capacity"] for t in trip_rows) or 1
    total_used = sum(t["confirmed_seats"] + t["held_seats"] for t in trip_rows)
    avg_occ = round((total_used / total_cap) * 100, 1)
    scorecard = [
        {"label": "Confirmed Booking Value", "value": f"₹{curr_revenue:,}", "target_tab": "bookings"},
        {"label": "Enquiry → Booking Rate", "value": f"{round((book_cnt / enq_cnt) * 100, 1) if enq_cnt else 0.0}%", "target_tab": "overview"},
        {"label": "Seat Occupancy", "value": f"{avg_occ}%", "target_tab": "operations"},
        {"label": "Repeat Customer Rate", "value": f"{repeat_rate}%", "target_tab": "bookings"},
        {"label": "Rescue Recovery Rate", "value": f"{round((recovered_value / cancelled_value) * 100, 1) if cancelled_value else 100.0}%", "target_tab": "rescue"},
        {"label": "Cost Data Coverage", "value": f"{cost_coverage_pct}%", "target_tab": "analytics"},
    ]

    return {
        "timezone": "Asia/Kolkata",
        "period": {"preset": preset, "start_date": s_label, "end_date": e_label, "granularity": granularity},
        "last_updated": datetime.now(IST).isoformat(),
        "revenue_summary": {
            "confirmed_booking_value_inr": curr_revenue,
            "previous_period_value_inr": prev_revenue,
            "change_pct": rev_change_pct,
            "bookings_count": book_cnt,
            "raw_holds_count": len(curr_holds),
            "avg_booking_value_inr": avg_booking_val,
            "recorded_direct_costs_inr": round(total_direct_costs_inr, 2),
            "unallocated_overhead_inr": round(unallocated_overhead_inr, 2),
            "cost_coverage_pct": cost_coverage_pct,
        },
        "available_activities": [
            {"activity_id": a["activity_id"], "activity_name": a["name"]}
            for a in activities
            if "activity_id" in a
        ],
        "occupancy_scope": "current_live_snapshot",
        "revenue_trend": revenue_series,
        "activity_performance": activity_rows,
        "trip_occupancy": trip_rows,
        "conversion_funnel": funnel_stages,
        "channel_performance": channel_rows,
        "customer_retention": {
            "total_customers": total_cust,
            "new_customers": new_cust,
            "returning_customers": returning_cust,
            "repeat_booking_rate_pct": repeat_rate,
            "avg_booking_value_inr": avg_booking_val,
        },
        "rescue_recovery": {
            "cancelled_booking_value_inr": cancelled_value,
            "revenue_at_risk_inr": revenue_at_risk,
            "recovered_booking_value_inr": recovered_value,
            "pending_rescue_cases": len(pending_rescue_cases),
            "rebooked_count": sum(1 for r in rescue_cases if r.get("status") == "REBOOKED"),
            "failed_notifications_count": failed_wa_count,
        },
        "insights": insights,
        "scorecard": scorecard,
    }


@router.get("/expenses")
async def list_expenses(owner: dict = Depends(require_owner)):
    db = get_db()
    settings = get_settings()
    op_id = owner.get("operator_id") or settings.default_operator_id
    items = [_clean(x) for x in await db.expenses.find({"operator_id": op_id}).sort("expense_date", -1).to_list(length=500)]
    return {"expenses": items, "categories": list(EXPENSE_CATEGORIES)}


@router.post("/expenses", status_code=status.HTTP_201_CREATED)
async def create_expense(body: ExpenseCreateRequest, owner: dict = Depends(require_owner)):
    db = get_db()
    settings = get_settings()
    op_id = owner.get("operator_id") or settings.default_operator_id
    now = datetime.now(timezone.utc)
    expense_id = f"EXP_{uuid.uuid4().hex[:10].upper()}"
    doc = {
        "operator_id": op_id,
        "expense_id": expense_id,
        "category": body.category.strip(),
        "amount_inr": round(float(body.amount_inr), 2),
        "activity_id": body.activity_id or None,
        "slot_id": body.slot_id or None,
        "expense_date": body.expense_date.strip(),
        "description": body.description.strip(),
        "cost_type": body.cost_type,
        "per_passenger": body.per_passenger,
        "created_by": owner.get("sub", "owner"),
        "created_at": now,
        "updated_at": now,
    }
    await db.expenses.insert_one(doc)
    await db.owner_actions.insert_one({
        "operator_id": op_id,
        "action_id": f"ACT_{uuid.uuid4().hex[:10].upper()}",
        "action_type": "CREATE_EXPENSE",
        "actor": owner.get("sub", "owner"),
        "target_id": expense_id,
        "notes": f"Recorded ₹{doc['amount_inr']} ({doc['category']}): {doc['description']}",
        "created_at": now,
    })
    return _clean(doc)


@router.put("/expenses/{expense_id}")
async def update_expense(expense_id: str, body: ExpenseUpdateRequest, owner: dict = Depends(require_owner)):
    db = get_db()
    settings = get_settings()
    op_id = owner.get("operator_id") or settings.default_operator_id
    updates = {k: v for k, v in body.model_dump(exclude_unset=True).items() if v is not None}
    if not updates:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No fields to update.")
    now = datetime.now(timezone.utc)
    updates["updated_at"] = now
    res = await db.expenses.find_one_and_update(
        {"operator_id": op_id, "expense_id": expense_id},
        {"$set": updates},
        return_document=True,
    )
    if not res:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Expense record not found.")
    await db.owner_actions.insert_one({
        "operator_id": op_id,
        "action_id": f"ACT_{uuid.uuid4().hex[:10].upper()}",
        "action_type": "UPDATE_EXPENSE",
        "actor": owner.get("sub", "owner"),
        "target_id": expense_id,
        "notes": f"Updated expense {expense_id}",
        "created_at": now,
    })
    return _clean(res)


@router.delete("/expenses/{expense_id}")
async def delete_expense(expense_id: str, owner: dict = Depends(require_owner)):
    db = get_db()
    settings = get_settings()
    op_id = owner.get("operator_id") or settings.default_operator_id
    res = await db.expenses.delete_one({"operator_id": op_id, "expense_id": expense_id})
    if res.deleted_count == 0:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Expense record not found.")
    await db.owner_actions.insert_one({
        "operator_id": op_id,
        "action_id": f"ACT_{uuid.uuid4().hex[:10].upper()}",
        "action_type": "DELETE_EXPENSE",
        "actor": owner.get("sub", "owner"),
        "target_id": expense_id,
        "notes": f"Deleted expense {expense_id}",
        "created_at": datetime.now(timezone.utc),
    })
    return {"status": "deleted", "expense_id": expense_id}
