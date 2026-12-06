from typing import Any, Dict, List, Optional

from fastapi import HTTPException
from google.genai import types

from app.db.mongo import get_db
from app.models.schemas import ModifyHoldRequest, ValidateAndHoldRequest
from app.orchestrator.guardrails import match_approved_faq
from app.services.availability_service import availability_service
from app.services.claim_service import claim_service
from app.services.hold_service import hold_service
from app.services.knowledge_base import VERIFIED_CATALOG, retrieve_kb_chunks, search_catalog
from app.services.pricing_service import pricing_service
from app.services.safety_service import safety_service
from app.services.timeline_service import timeline_service
from app.services.triage_service import triage_service

VOICE_BOOKING_ACTIONS = {
    "create_temporary_hold": "hold",
    "confirm_booking": "confirm",
    "cancel_temporary_hold": "cancel",
    "modify_active_hold": "resize_hold",
    "sync_booking_party_size": "resize_booking",
}

AGENT_TOOL_DECLARATIONS: List[types.FunctionDeclaration] = [
    types.FunctionDeclaration(
        name="check_availability",
        description=(
            "Check live slot availability and per-person INR prices for an adventure activity and group size. "
            "Use this ONLY when the user asks about availability, slots, timings, or whether a group can book."
        ),
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={
                "activity_id": types.Schema(
                    type=types.Type.STRING,
                    description="Activity ID such as ACT_RAFTING_16KM, ACT_RAFTING_24KM, ACT_BUNGEE_83M, ACT_GIANT_SWING, ACT_CLIFF_CAMP.",
                ),
                "party_size": types.Schema(
                    type=types.Type.INTEGER,
                    description="Number of guests (1 to 30).",
                ),
            },
            required=["activity_id", "party_size"],
        ),
    ),
    types.FunctionDeclaration(
        name="search_catalog_experiences",
        description=(
            "Search or compare verified OkGhumo experiences across 9 Indian destinations by destination, "
            "max budget in INR, guest weight (kg), age, or keyword query."
        ),
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={
                "destination": types.Schema(
                    type=types.Type.STRING,
                    description="Canonical destination: Rishikesh, Mussoorie, Jaipur, Tehri, Jim Corbett, Goa, Manali, Mount Abu, or Bir Billing.",
                ),
                "max_price_inr": types.Schema(type=types.Type.INTEGER, description="Maximum price per person in INR."),
                "weight_kg": types.Schema(type=types.Type.NUMBER, description="Guest weight in kg."),
                "age": types.Schema(type=types.Type.INTEGER, description="Guest age in years."),
                "query": types.Schema(type=types.Type.STRING, description="Search query or comparison topic."),
            },
            required=["query"],
        ),
    ),
    types.FunctionDeclaration(
        name="retrieve_knowledge",
        description=(
            "Retrieve verified OkGhumo & Bucketlistt knowledge base chunks and owner-approved FAQs for questions "
            "about packages, inclusions, exclusions, prices, reporting locations, cancellation/refund policies, or destinations."
        ),
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={
                "query": types.Schema(type=types.Type.STRING, description="Customer question or topic."),
                "activity_id": types.Schema(type=types.Type.STRING, description="Optional active activity ID."),
                "destination": types.Schema(type=types.Type.STRING, description="Optional destination name."),
            },
            required=["query"],
        ),
    ),
    types.FunctionDeclaration(
        name="evaluate_safety",
        description=(
            "Run authoritative safety screening for weight (kg), age, or medical conditions "
            "(pregnancy, heart_condition, epilepsy, asthma_severe, spinal_injury) for an activity."
        ),
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={
                "activity_id": types.Schema(type=types.Type.STRING, description="Activity ID to screen."),
                "seats": types.Schema(type=types.Type.INTEGER, description="Party size."),
                "age": types.Schema(type=types.Type.INTEGER, description="Guest age in years if disclosed."),
                "weight_kg": types.Schema(type=types.Type.NUMBER, description="Guest weight in kg if disclosed."),
                "medical_flags": types.Schema(
                    type=types.Type.ARRAY,
                    items=types.Schema(type=types.Type.STRING),
                    description="Medical flags such as pregnancy, heart_condition, epilepsy, asthma_severe, spinal_injury.",
                ),
            },
            required=["activity_id"],
        ),
    ),
    types.FunctionDeclaration(
        name="create_temporary_hold",
        description=(
            "Place a temporary 15-minute seat hold on a specific slot ONLY when the guest has specified BOTH party size AND a slot/time "
            "(or confirmed a slot from check_availability). Call this DIRECTLY without calling check_availability first when slot & seats are given. "
            "Never call this for Bir Billing or if safety is BLOCKED/REVIEW."
        ),
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={
                "activity_id": types.Schema(type=types.Type.STRING, description="Activity ID."),
                "slot_id": types.Schema(
                    type=types.Type.STRING,
                    description="Slot ID e.g. SLOT_RAFT_0900, SLOT_RAFT_1030, SLOT_RAFT_1300, SLOT_RAFT_1500, SLOT_RAFT_1630, SLOT_RAFT_SUN_0900, SLOT_BUNGEE_1130.",
                ),
                "seats": types.Schema(type=types.Type.INTEGER, description="Number of seats to hold."),
            },
            required=["activity_id", "slot_id", "seats"],
        ),
    ),
    types.FunctionDeclaration(
        name="ask_booking_party_size",
        description=(
            "Call this when a guest wants to book or hold an activity (e.g. 'I want to book rafting') "
            "but has NOT yet specified how many people/seats they need."
        ),
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={
                "activity_id": types.Schema(type=types.Type.STRING, description="Activity ID the guest wants to book."),
            },
            required=["activity_id"],
        ),
    ),
    types.FunctionDeclaration(
        name="modify_active_hold",
        description="Resize an existing active temporary hold to a new party size.",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={
                "hold_id": types.Schema(type=types.Type.STRING, description="Active Hold ID."),
                "new_party_size": types.Schema(type=types.Type.INTEGER, description="New total seat count."),
            },
            required=["hold_id", "new_party_size"],
        ),
    ),
    types.FunctionDeclaration(
        name="cancel_temporary_hold",
        description="Cancel an existing active temporary hold and release its held seats back to slot availability.",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={
                "hold_id": types.Schema(type=types.Type.STRING, description="Optional active Hold ID to cancel."),
            },
        ),
    ),
    types.FunctionDeclaration(
        name="sync_booking_party_size",
        description="Update/resize the party size on an existing confirmed or rescheduled booking across Voice, WhatsApp & Trip Pass.",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={
                "new_seats": types.Schema(type=types.Type.INTEGER, description="New total seat count."),
            },
            required=["new_seats"],
        ),
    ),
    types.FunctionDeclaration(
        name="get_booking_status",
        description="Look up the guest's existing confirmed bookings and active temporary holds.",
        parameters=types.Schema(type=types.Type.OBJECT, properties={}),
    ),
    types.FunctionDeclaration(
        name="get_group_passport_status",
        description=(
            "Check Pre-River Safety & Group Passport status when a guest asks if their booking is ready for tomorrow, "
            "about their passport status, check-in status, or safety form."
        ),
        parameters=types.Schema(type=types.Type.OBJECT, properties={}),
    ),
    types.FunctionDeclaration(
        name="log_knowledge_gap",
        description=(
            "Log an unanswered business/operational question for the operator team when verified KB, catalog, and FAQs "
            "do NOT contain the answer (e.g., heated wetsuits, pet dogs, unsupported destinations like Andaman scuba)."
        ),
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={
                "question": types.Schema(type=types.Type.STRING, description="The customer's unanswered question."),
            },
            required=["question"],
        ),
    ),
    types.FunctionDeclaration(
        name="calculate_trip_price",
        description="Calculate deterministic server-side trip pricing, group discounts, and verified INR total.",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={
                "activity_id": types.Schema(type=types.Type.STRING, description="Activity ID."),
                "slot_id": types.Schema(type=types.Type.STRING, description="Optional Slot ID."),
                "seats": types.Schema(type=types.Type.INTEGER, description="Party size."),
                "coupon_code": types.Schema(type=types.Type.STRING, description="Optional coupon code."),
            },
            required=["activity_id", "seats"],
        ),
    ),
    types.FunctionDeclaration(
        name="confirm_booking",
        description="Confirm an active 15-minute seat hold into a booking after revalidating live slot & safety rules.",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={
                "hold_id": types.Schema(type=types.Type.STRING, description="Active Hold ID to confirm."),
            },
            required=["hold_id"],
        ),
    ),
]


def _safe_int(val: Any, default: int, lo: int, hi: int) -> int:
    try:
        parsed = int(float(val))
    except (TypeError, ValueError):
        parsed = default
    return max(lo, min(hi, parsed))


class AgentToolExecutor:
    def __init__(
        self,
        *,
        operator_id: str,
        session_id: str,
        lead_id: str,
        channel: str,
        req_key: str,
        customer_name: str,
        customer_phone: str,
        ctx: Dict[str, Any],
        default_activity_id: str,
        default_party_size: int,
        default_destination: Optional[str],
        authorized_voice_action: Optional[str] = None,
    ) -> None:
        self.operator_id = operator_id
        self.session_id = session_id
        self.lead_id = lead_id
        self.channel = channel
        self.req_key = req_key
        self.customer_name = customer_name
        self.customer_phone = customer_phone
        self.ctx = ctx
        self.default_activity_id = default_activity_id
        self.default_party_size = default_party_size
        self.default_destination = default_destination
        self.authorized_voice_action = authorized_voice_action

        self.tools_used: List[str] = []
        self.action_result: Dict[str, Any] = {}
        self.claim_recorded: Optional[Dict[str, Any]] = None
        self.next_awaiting: Optional[str] = None
        self.updated_activity_id: Optional[str] = None
        self.updated_party_size: Optional[int] = None
        self.updated_destination: Optional[str] = None
        self.updated_slot_id: Optional[str] = None

    def _add_tool(self, name: str) -> None:
        if name not in self.tools_used:
            self.tools_used.append(name)

    async def execute(self, fn_name: str, args: Dict[str, Any]) -> Dict[str, Any]:
        if (
            self.authorized_voice_action is not None
            and fn_name in VOICE_BOOKING_ACTIONS
            and VOICE_BOOKING_ACTIONS[fn_name] != self.authorized_voice_action
        ):
            message = "Please state the booking change you want. I did not change any bookings."
            self.action_result["voice_action_denied"] = message
            return {"message": message, "error": "VOICE_ACTION_NOT_AUTHORIZED"}
        if fn_name == "check_availability":
            activity_id = args.get("activity_id") or self.default_activity_id
            party_size = max(1, min(30, int(args.get("party_size") or self.default_party_size or 2)))
            self.updated_activity_id = activity_id
            self.updated_party_size = party_size
            self._add_tool("availability")
            avail = await availability_service.check_availability(
                operator_id=self.operator_id,
                activity_id=activity_id,
                party_size=party_size,
            )
            self.action_result["availability"] = avail
            await timeline_service.record_event(
                operator_id=self.operator_id,
                session_id=self.session_id,
                lead_id=self.lead_id,
                channel=self.channel,
                event_type="availability_lookup",
                actor="backend",
                content=f"Checked {activity_id} for {party_size} seats.",
                metadata={"matching_count": len(avail["matching_slots"])},
            )
            river_status = avail.get("river_status", "OPEN")
            slots = avail.get("slots", [])
            return {
                "activity_id": activity_id,
                "party_size": party_size,
                "river_status": river_status,
                "is_monsoon_closed": river_status == "MONSOON_CLOSED"
                or any(s.get("status") == "MONSOON_CLOSED" for s in slots),
                "slots": slots,
                "matching_slots": avail["matching_slots"][:4],
            }

        if fn_name == "search_catalog_experiences":
            dest = args.get("destination") or self.default_destination
            if dest and dest.lower() == "bir billing":
                self._add_tool("catalog_search")
                self.updated_destination = "Bir Billing"
                return {
                    "coming_soon": True,
                    "destination": "Bir Billing",
                    "message": (
                        "Bir Billing (Himachal Pradesh) is marked Coming Soon on OkGhumo. "
                        "Live tandem paragliding is available right now in Mussoorie (INR 1,500–3,500) and Tehri Lake (INR 4,000)."
                    ),
                }
            max_price = args.get("max_price_inr")
            weight_kg = args.get("weight_kg")
            age = args.get("age")
            query = args.get("query") or ""
            matches = search_catalog(
                destination=dest,
                max_price=int(max_price) if max_price is not None else None,
                weight_kg=float(weight_kg) if weight_kg is not None else None,
                age=int(age) if age is not None else None,
                query=query,
            )
            self._add_tool("catalog_search")
            top_items = matches[:5]
            self.action_result["catalog_matches"] = [m.activity_id for m in top_items]
            if dest:
                self.updated_destination = dest
            resp_data: Dict[str, Any] = {
                "matches": [
                    {
                        "activity_id": m.activity_id,
                        "name": m.name,
                        "destination": m.destination,
                        "price_inr": m.price_inr,
                        "min_age": m.min_age,
                        "max_age": m.max_age,
                        "min_weight_kg": m.min_weight_kg,
                        "max_weight_kg": m.max_weight_kg,
                        "highlights": m.highlights,
                    }
                    for m in top_items
                ]
            }
            if dest is None and max_price is None and weight_kg is None and age is None:
                chunks = retrieve_kb_chunks(
                    query,
                    active_activity_id=self.default_activity_id,
                    active_destination=self.default_destination,
                    approved_faqs=self.ctx.get("approved_faqs", []),
                    top_k=2,
                )
                if chunks:
                    self._add_tool("knowledge_base")
                    self.action_result["kb_chunks"] = [c["id"] for c in chunks]
                    resp_data["kb_chunks"] = chunks
            return resp_data

        if fn_name == "retrieve_knowledge":
            query = args.get("query") or ""
            act_id = args.get("activity_id") or self.default_activity_id
            dest = args.get("destination") or self.default_destination
            faq = match_approved_faq(query, self.ctx.get("approved_faqs", []))
            chunks = retrieve_kb_chunks(
                query,
                active_activity_id=act_id,
                active_destination=dest,
                approved_faqs=self.ctx.get("approved_faqs", []),
                top_k=3,
            )
            if faq:
                self._add_tool("approved_faq")
                self.action_result["faq"] = faq
            if chunks:
                self._add_tool("knowledge_base")
                self.action_result["kb_chunks"] = [c["id"] for c in chunks]
            return {
                "approved_faq": faq,
                "kb_chunks": chunks,
            }

        if fn_name == "evaluate_safety":
            activity_id = args.get("activity_id") or self.default_activity_id
            seats = _safe_int(args.get("seats"), self.default_party_size or 2, 1, 30)
            weight_kg = args.get("weight_kg")
            age = args.get("age")
            medical_flags = [str(f).strip().lower().replace(" ", "_").replace("-", "_") for f in (args.get("medical_flags") or []) if str(f).strip()]
            known_flags = {
                "pregnancy", "heart_condition", "epilepsy", "asthma_severe",
                "spinal_injury", "high_bp",
            }
            unknown_flags = [f for f in medical_flags if f not in known_flags]
            if (weight_kg is None and age is None and not medical_flags) or unknown_flags:
                return {
                    "decision": "UNKNOWN_CONDITION",
                    "unknown_flags": unknown_flags,
                    "reason": (
                        "Automated safety screening only covers weight (kg), age, and standard medical flags "
                        "(pregnancy, heart_condition, epilepsy, asthma_severe, spinal_injury, high_bp). "
                        "Call retrieve_knowledge first, and if no owner-approved FAQ covers this condition, call log_knowledge_gap."
                    ),
                }
            self.updated_activity_id = activity_id
            self._add_tool("safety_validate")
            safety = await safety_service.evaluate(
                operator_id=self.operator_id,
                lead_id=self.lead_id,
                activity_id=activity_id,
                seats=seats,
                ages=[int(age)] if age is not None else [],
                weights=[float(weight_kg)] if weight_kg is not None else [],
                medical_flags=list(medical_flags),
                customer_name=self.customer_name,
                customer_phone=self.customer_phone,
                persist=True,
            )
            self.action_result["safety"] = safety
            await timeline_service.record_event(
                operator_id=self.operator_id,
                session_id=self.session_id,
                lead_id=self.lead_id,
                channel=self.channel,
                event_type="safety_screening",
                actor="backend",
                content=safety["reason"],
                metadata=safety,
            )
            return safety

        if fn_name in ("create_temporary_hold", "create_atomic_seat_lock"):
            activity_id = args.get("activity_id") or self.default_activity_id
            db = get_db()
            live_act = await db.activities.find_one({"operator_id": self.operator_id, "activity_id": activity_id})
            if not live_act:
                norm_id = (activity_id or "").strip().upper()
                cat_item = next(
                    (
                        c
                        for c in VERIFIED_CATALOG
                        if c.activity_id.upper() == norm_id
                        or (norm_id and all(tok in c.name.upper() or tok in c.activity_id.upper() for tok in norm_id.replace("ACT_", "").split("_") if tok))
                    ),
                    None,
                )
                label = cat_item.name if cat_item else "this experience"
                price_note = f" (INR {cat_item.price_inr:,}/person)" if cat_item else ""
                return {
                    "hold_created": False,
                    "requires_concierge_booking": True,
                    "activity_name": label,
                    "reason": (
                        f"{label}{price_note} is confirmed directly by our adventure team on WhatsApp or callback—live 15-minute online holds are currently supported for Rishikesh 16km Rafting and 83m Bungee."
                    ),
                }
            slot_id = args.get("slot_id") or (
                "SLOT_BUNGEE_1130" if activity_id == "ACT_BUNGEE_83M" else "SLOT_RAFT_1030"
            )
            seats = _safe_int(args.get("seats"), self.default_party_size or 2, 1, 30)
            self.updated_activity_id = activity_id
            self.updated_slot_id = slot_id
            self.updated_party_size = seats
            self._add_tool("validate_and_hold")
            saved_intent = (self.ctx.get("customer") or {}).get("active_intent") or {}
            arg_age = args.get("age") if args.get("age") is not None else saved_intent.get("age")
            arg_weight = args.get("weight_kg") if args.get("weight_kg") is not None else saved_intent.get("weight_kg")
            hold_res = await hold_service.validate_and_hold(
                ValidateAndHoldRequest(
                    call_id=self.session_id,
                    request_key=self.req_key,
                    phone=self.customer_phone,
                    name=self.customer_name,
                    activity_id=activity_id,
                    slot_id=slot_id,
                    seats=seats,
                    ages=[int(arg_age)] if arg_age is not None else [],
                    weights=[float(arg_weight)] if arg_weight is not None else [],
                    medical_flags=list(args.get("medical_flags") or []),
                    channel=self.channel,
                    operator_id=self.operator_id,
                )
            )
            self.action_result["hold"] = hold_res
            if hold_res.get("hold_created"):
                await timeline_service.record_event(
                    operator_id=self.operator_id,
                    session_id=self.session_id,
                    lead_id=self.lead_id,
                    channel=self.channel,
                    event_type="hold_created",
                    actor="backend",
                    content=hold_res["message"],
                    metadata={
                        "hold_id": hold_res["hold_id"],
                        "slot_id": hold_res["slot_id"],
                        "seats": hold_res["seats"],
                    },
                )
                claim_text = (
                    f"Temporary 15-minute hold (Hold ID: {hold_res['hold_id']}) "
                    f"for {hold_res['seats']} seats on {hold_res.get('slot_label', slot_id)} "
                    f"(Total: INR {hold_res['total_price']}). Note: This is a temporary hold, not a confirmed booking yet."
                )
                self.claim_recorded = await claim_service.record_claim(
                    operator_id=self.operator_id,
                    conversation_id=self.session_id,
                    lead_id=self.lead_id,
                    claim_text=claim_text,
                    claim_category="hold",
                    claimed_status="ACTIVE_HOLD",
                    claimed_seats=hold_res["seats"],
                    claimed_price=hold_res["total_price"],
                    evidence_ref=hold_res["hold_id"],
                    evidence_snapshot={
                        "entity": "hold",
                        "hold_id": hold_res["hold_id"],
                        "status_at_claim": "ACTIVE",
                        "seats": hold_res["seats"],
                        "total_price": hold_res["total_price"],
                        "slot_id": hold_res["slot_id"],
                        "is_confirmed_booking": False,
                    },
                )
            return hold_res

        if fn_name == "ask_booking_party_size":
            activity_id = args.get("activity_id") or self.default_activity_id
            self.updated_activity_id = activity_id
            self.next_awaiting = "party_size"
            self._add_tool("booking_intake")
            return {"status": "awaiting_party_size", "activity_id": activity_id}

        if fn_name == "modify_active_hold":
            hold_id = args.get("hold_id")
            if not hold_id and self.ctx.get("active_holds"):
                hold_id = self.ctx["active_holds"][0]["hold_id"]
            if not hold_id:
                return {"modified": False, "message": "No active hold found to resize."}
            new_size = int(args.get("new_party_size") or self.default_party_size)
            self.updated_party_size = new_size
            self._add_tool("modify_hold")
            mod_res = await hold_service.modify_hold(
                ModifyHoldRequest(
                    call_id=self.session_id,
                    request_key=self.req_key,
                    hold_id=hold_id,
                    new_party_size=new_size,
                    operator_id=self.operator_id,
                ),
                lead_id=self.lead_id,
            )
            self.action_result["hold"] = mod_res
            return mod_res

        if fn_name == "cancel_temporary_hold":
            hold_id = args.get("hold_id")
            if not hold_id and self.ctx.get("active_holds"):
                hold_id = self.ctx["active_holds"][0]["hold_id"]
            if not hold_id:
                return {
                    "cancelled": False,
                    "status": "HOLD_NOT_FOUND",
                    "message": "No active temporary hold found to cancel.",
                }
            self._add_tool("cancel_temporary_hold")
            cancel_res = await hold_service.cancel_hold(hold_id, operator_id=self.operator_id, lead_id=self.lead_id)
            self.action_result["hold"] = cancel_res
            if cancel_res.get("cancelled"):
                self.ctx["active_holds"] = [
                    h for h in self.ctx.get("active_holds", []) if h.get("hold_id") != hold_id
                ]
                await timeline_service.record_event(
                    operator_id=self.operator_id,
                    session_id=self.session_id,
                    lead_id=self.lead_id,
                    channel=self.channel,
                    event_type="hold_cancelled",
                    actor="backend",
                    content=f"Cancelled temporary hold {hold_id} ({cancel_res.get('released_seats', 0)} seats released).",
                    metadata={"hold_id": hold_id, "released_seats": cancel_res.get("released_seats", 0)},
                )
            return cancel_res

        if fn_name == "sync_booking_party_size":
            from app.services.trip_pass_service import trip_pass_service

            new_seats = int(args.get("new_seats") or self.default_party_size)
            self.updated_party_size = new_seats
            self._add_tool("sync_booking_party_size")
            try:
                sync_res = await trip_pass_service.sync_party_size(
                    operator_id=self.operator_id,
                    lead_id=self.lead_id,
                    new_seats=new_seats,
                    channel=self.channel,
                    session_id=self.session_id,
                )
                self.action_result["trip_pass_sync"] = sync_res
                return sync_res
            except HTTPException as exc:
                return {"synced": False, "message": exc.detail}

        if fn_name == "get_booking_status":
            self._add_tool("availability")
            return {
                "customer_name": self.customer_name,
                "recent_bookings": self.ctx.get("recent_bookings", [])[:3],
                "active_holds": self.ctx.get("active_holds", [])[:3],
            }

        if fn_name == "get_group_passport_status":
            from app.services.group_passport_service import group_passport_service

            self._add_tool("group_passport_status")
            gp_res = await group_passport_service.get_passport_status_for_receptionist(
                operator_id=self.operator_id,
                lead_id=self.lead_id,
            )
            self.action_result["group_passport"] = gp_res
            return gp_res

        if fn_name == "log_knowledge_gap":

            question = args.get("question") or ""
            self._add_tool("log_unanswered")
            gap = await triage_service.log_knowledge_gap(
                operator_id=self.operator_id,
                question=question,
            )
            q_lower = question.lower()
            is_safety_q = any(
                w in q_lower
                for w in (
                    "safe", "medical", "pregnant", "garbhvati", "asthma", "dama",
                    "knee", "ghutne", "injury", "doctor", "diabetes", "bp", "mirgi",
                    "सर्जरी", "गर्भवती", "घुटने", "सुरक्षा",
                )
            )
            await get_db().knowledge_gaps.update_one(
                {"operator_id": self.operator_id, "gap_id": gap["gap_id"]},
                {
                    "$set": {
                        "activity_scope": self.default_activity_id,
                        "category": "safety" if is_safety_q else "operations",
                        "priority": "HIGH" if is_safety_q else "MEDIUM",
                        "uncertainty_reason": "No owner-approved verified rule matched this query.",
                    }
                },
            )
            self.action_result["knowledge_gap"] = gap
            return {
                "logged": True,
                "gap": gap,
                "message": (
                    "I want to make sure I give you the correct information. "
                    "Let me verify this with our adventure team. We will get back to you shortly."
                ),
            }

        if fn_name == "calculate_trip_price":
            activity_id = args.get("activity_id") or self.default_activity_id
            seats = _safe_int(args.get("seats"), self.default_party_size or 2, 1, 50)
            self._add_tool("calculate_trip_price")
            price_res = await pricing_service.calculate_trip_price(
                operator_id=self.operator_id,
                activity_id=activity_id,
                slot_id=args.get("slot_id"),
                seats=seats,
                coupon_code=args.get("coupon_code"),
                claimed_price_inr=args.get("claimed_price_inr"),
            )
            self.action_result["pricing"] = price_res
            return price_res

        if fn_name == "confirm_booking":
            hold_id = args.get("hold_id")
            if not hold_id and self.ctx.get("active_holds"):
                hold_id = self.ctx["active_holds"][0]["hold_id"]
            if not hold_id:
                return {"confirmed": False, "status": "HOLD_NOT_ACTIVE", "message": "No active seat lock found to confirm."}
            self._add_tool("confirm_booking")
            bk_res = await hold_service.confirm_hold(
                hold_id, operator_id=self.operator_id, channel=self.channel
            )
            self.action_result["booking"] = bk_res
            return bk_res

        return {"error": f"Unknown tool: {fn_name}"}
