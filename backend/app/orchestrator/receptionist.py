import re
import uuid
from typing import Any, Dict, List, Optional

from app.core.config import get_settings
from app.db.mongo import get_db
from app.models.schemas import ModifyHoldRequest, ValidateAndHoldRequest
from app.services.availability_service import availability_service
from app.services.claim_service import claim_service
from app.services.hold_service import hold_service
from app.services.memory_service import memory_service
from app.services.safety_service import safety_service
from app.services.timeline_service import timeline_service
from app.services.triage_service import triage_service


def _extract_party_size(text: str) -> Optional[int]:
    m = re.search(r"\b(\d{1,2})\s*(?:people|persons|pax|seats|guests|friends|log|members|jan)\b", text, re.I)
    if m:
        return int(m.group(1))
    m2 = re.search(r"\b(?:for|group of|resize to|make it|change to)\s*(\d{1,2})\b", text, re.I)
    if m2:
        return int(m2.group(1))
    return None


def _extract_weight(text: str) -> Optional[float]:
    m = re.search(r"\b(\d{2,3}(?:\.\d+)?)\s*kg\b", text, re.I)
    if m:
        return float(m.group(1))
    m2 = re.search(r"\bweight\s*(?:is|:)?\s*(\d{2,3}(?:\.\d+)?)\b", text, re.I)
    if m2:
        return float(m2.group(1))
    return None


def _extract_activity_id(text: str, default_id: Optional[str] = None) -> Optional[str]:
    t = text.lower()
    if "bungee" in t or "bungy" in t:
        return "ACT_BUNGEE_83M"
    if "swing" in t:
        return "ACT_GIANT_SWING"
    if "camp" in t or "cliff" in t or "aarti" in t or "triveni" in t:
        return "ACT_CLIFF_CAMP"
    if "raft" in t:
        return "ACT_RAFTING_16KM"
    return default_id


def _extract_slot_id(text: str, activity_id: str) -> Optional[str]:
    t = text.lower()
    if activity_id == "ACT_BUNGEE_83M":
        return "SLOT_BUNGEE_1130"
    if "9:00" in t or "9 am" in t or "09:00" in t or "9am" in t:
        return "SLOT_RAFT_SUN_0900" if "sun" in t else "SLOT_RAFT_0900"
    if "10:30" in t or "10.30" in t:
        return "SLOT_RAFT_1030"
    if "1:00" in t or "1 pm" in t or "13:00" in t or "1pm" in t:
        return "SLOT_RAFT_1300"
    if "3:00" in t or "3 pm" in t or "15:00" in t or "3pm" in t:
        return "SLOT_RAFT_1500"
    if "4:30" in t or "4.30" in t or "16:30" in t:
        return "SLOT_RAFT_1630"
    return None


def _match_approved_faq(text: str, faqs: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    t = text.lower()
    t_words = set(re.findall(r"[a-z0-9]+", t))
    best_faq = None
    best_score = 0
    for faq in faqs:
        score = 0
        for kw in faq.get("keywords", []):
            if kw.lower() in t:
                score += 2
        q_words = set(re.findall(r"[a-z0-9]+", faq.get("question", "").lower()))
        overlap = len((t_words & q_words) - {"do", "you", "is", "are", "the", "for", "a", "in", "to", "how", "what", "can", "we"})
        score += overlap
        if score > best_score and score >= 2:
            best_score = score
            best_faq = faq
    return best_faq


class ConversationOrchestrator:
    async def handle_message(
        self,
        *,
        operator_id: Optional[str] = None,
        session_id: str,
        lead_id: str,
        text: str,
        channel: str = "chat",
        request_key: Optional[str] = None,
    ) -> Dict[str, Any]:
        db = get_db()
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id
        req_key = request_key or f"msg_{uuid.uuid4().hex[:10]}"

        # 1. Record customer message in interaction timeline
        await timeline_service.record_event(
            operator_id=op_id,
            session_id=session_id,
            lead_id=lead_id,
            channel=channel,
            event_type="customer_message",
            actor="customer",
            content=text,
        )

        # 2. Assemble scoped customer context (MemoryService)
        ctx = await memory_service.assemble_context(
            operator_id=op_id, lead_id=lead_id, session_id=session_id
        )
        lead_doc = await db.leads.find_one({"operator_id": op_id, "lead_id": lead_id})
        customer_name = ctx["customer"]["name"]
        customer_phone = lead_doc["phone"] if lead_doc else "+919999900099"
        active_intent = dict(ctx["customer"].get("active_intent") or {})

        t_lower = text.lower()
        activity_id = _extract_activity_id(text, active_intent.get("activity_id") or "ACT_RAFTING_16KM")
        party_size = _extract_party_size(text) or active_intent.get("party_size") or 2
        weight_kg = _extract_weight(text)
        slot_id = _extract_slot_id(text, activity_id) or active_intent.get("slot_id")

        medical_flags: List[str] = []
        if "pregnan" in t_lower:
            medical_flags.append("pregnancy")
        if "heart" in t_lower:
            medical_flags.append("heart_condition")
        if "epilep" in t_lower:
            medical_flags.append("epilepsy")
        if "asthma" in t_lower:
            medical_flags.append("asthma_severe")

        tools_used: List[str] = []
        action_result: Dict[str, Any] = {}
        reply_parts: List[str] = []
        claim_recorded: Optional[Dict[str, Any]] = None

        # 3. Safety check if medical flags or weight disclosed
        if medical_flags or weight_kg is not None:
            tools_used.append("safety_validate")
            safety = await safety_service.evaluate(
                operator_id=op_id,
                lead_id=lead_id,
                activity_id=activity_id,
                seats=party_size,
                weights=[weight_kg] if weight_kg is not None else [],
                medical_flags=medical_flags,
                customer_name=customer_name,
                customer_phone=customer_phone,
                persist=True,
            )
            action_result["safety"] = safety
            await timeline_service.record_event(
                operator_id=op_id,
                session_id=session_id,
                lead_id=lead_id,
                channel=channel,
                event_type="safety_screening",
                actor="backend",
                content=safety["reason"],
                metadata=safety,
            )
            if safety["decision"] == "REVIEW":
                alt = safety.get("alternative_activity_name")
                alt_msg = f" As a gentle alternative, we offer {alt}." if alt else ""
                reply_parts.append(
                    f"Hi {customer_name}, thank you for sharing that. {safety['reason']}{alt_msg} "
                    "I have escalated this to our operator team so the owner can personally review and call/message you."
                )
            elif safety["decision"] == "BLOCKED":
                alt = safety.get("alternative_activity_name")
                alt_msg = f" You can safely try {alt} instead!" if alt else ""
                reply_parts.append(
                    f"Hi {customer_name}, {safety['reason']}{alt_msg}"
                )
            else:
                reply_parts.append(f"Safety screening passed: {safety['reason']}")

        # 4. Resize existing active hold if requested
        elif ctx["active_holds"] and any(k in t_lower for k in ("resize", "make it", "change to", "add ", "expand")):
            active_hold = ctx["active_holds"][0]
            new_size = _extract_party_size(text)
            if new_size:
                tools_used.append("modify_hold")
                mod_res = await hold_service.modify_hold(
                    ModifyHoldRequest(
                        call_id=session_id,
                        request_key=req_key,
                        hold_id=active_hold["hold_id"],
                        new_party_size=new_size,
                        operator_id=op_id,
                    )
                )
                action_result["hold"] = mod_res
                reply_parts.append(mod_res["message"])
            else:
                reply_parts.append("How many total seats would you like to resize your temporary hold to?")

        # 5. Create temporary hold if guest asks to hold/book (avoid matching "booking status" queries)
        elif (
            any(k in t_lower for k in ("hold", "reserve", "lock", "book ", "book\t"))
            and "status" not in t_lower
            and "my booking" not in t_lower
        ):
            target_slot = slot_id or ("SLOT_BUNGEE_1130" if activity_id == "ACT_BUNGEE_83M" else "SLOT_RAFT_1030")
            tools_used.append("validate_and_hold")
            hold_res = await hold_service.validate_and_hold(
                ValidateAndHoldRequest(
                    call_id=session_id,
                    request_key=req_key,
                    phone=customer_phone,
                    name=customer_name,
                    activity_id=activity_id,
                    slot_id=target_slot,
                    seats=party_size,
                    channel=channel,
                    operator_id=op_id,
                )
            )
            action_result["hold"] = hold_res
            if hold_res.get("hold_created"):
                await timeline_service.record_event(
                    operator_id=op_id,
                    session_id=session_id,
                    lead_id=lead_id,
                    channel=channel,
                    event_type="hold_created",
                    actor="backend",
                    content=hold_res["message"],
                    metadata={"hold_id": hold_res["hold_id"], "slot_id": hold_res["slot_id"], "seats": hold_res["seats"]},
                )
                reply_text = (
                    f"Hi {customer_name}, I have placed a **temporary hold** (Hold ID: {hold_res['hold_id']}) "
                    f"for {hold_res['seats']} seats on {hold_res.get('slot_label', target_slot)} "
                    f"(Total: INR {hold_res['total_price']}). Note: This is a temporary 15-minute hold, not a confirmed booking yet."
                )
                reply_parts.append(reply_text)
                claim_recorded = await claim_service.record_claim(
                    operator_id=op_id,
                    conversation_id=session_id,
                    lead_id=lead_id,
                    claim_text=reply_text,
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
            else:
                reply_parts.append(hold_res.get("message", "Could not create hold."))

        # 6. Check approved FAQs
        elif (faq := _match_approved_faq(text, ctx["approved_faqs"])) is not None:
            tools_used.append("approved_faq")
            action_result["faq"] = faq
            reply_parts.append(f"{faq['answer']} (Approved FAQ: {faq['faq_id']})")

        # 7. Availability / Pricing / Returning-customer status lookup
        elif any(k in t_lower for k in ("avail", "slot", "seat", "raft", "bungee", "swing", "price", "cost", "time", "saturday", "status", "booking", "hello", "hi")):
            tools_used.append("availability")
            avail = await availability_service.check_availability(
                operator_id=op_id,
                activity_id=activity_id,
                party_size=party_size,
            )
            action_result["availability"] = avail
            await timeline_service.record_event(
                operator_id=op_id,
                session_id=session_id,
                lead_id=lead_id,
                channel=channel,
                event_type="availability_lookup",
                actor="backend",
                content=f"Checked {activity_id} for {party_size} seats.",
                metadata={"matching_count": len(avail["matching_slots"])},
            )
            matching = avail["matching_slots"][:3]
            if ctx["recent_bookings"] and any(k in t_lower for k in ("status", "booking", "my ", "hello", "hi")):
                bk = ctx["recent_bookings"][0]
                reply_parts.append(
                    f"Welcome back {customer_name}! You have a {bk['status']} booking ({bk['booking_id']}) "
                    f"for {bk['seats']} seats on {bk['slot_id']}."
                )
            elif matching:
                slot_lines = ", ".join(
                    f"{s['label']} ({s['available']} seats left, INR {s['price_per_person']}/person)"
                    for s in matching
                )
                reply_parts.append(
                    f"Hi {customer_name}, for {party_size} guests we have availability in: {slot_lines}. "
                    "Would you like me to place a temporary 15-minute hold on one of these slots?"
                )
            else:
                reply_parts.append(
                    f"Hi {customer_name}, currently no slots have {party_size} seats available for that activity. "
                    "Would you like to check another time or smaller group size?"
                )

        # 8. Unanswered question -> Knowledge Gap
        else:
            tools_used.append("log_unanswered")
            gap = await triage_service.log_knowledge_gap(
                operator_id=op_id,
                question=text,
            )
            action_result["knowledge_gap"] = gap
            reply_parts.append(
                "I don't have an owner-approved answer for that specific question yet. "
                "I have logged it for the operator to review and approve so we can give you an accurate answer."
            )

        reply_text = " ".join(reply_parts)

        # Optional Gemini phrasing polish (strictly grounded in backend reply_text)
        if settings.gemini_api_key.strip() and reply_text:
            try:
                from google import genai

                client = genai.Client(api_key=settings.gemini_api_key.strip())
                prompt = (
                    "Rewrite this adventure receptionist reply to sound warm and natural in "
                    f"{ctx['customer'].get('preferred_lang', 'hinglish')}, while preserving EVERY "
                    "exact number, price, Hold ID, Booking ID, FAQ ID, safety decision, and the "
                    "distinction between a temporary hold and a confirmed booking. Do not add new facts.\n\n"
                    f"Reply: {reply_text}"
                )
                resp = client.models.generate_content(
                    model=settings.gemini_model,
                    contents=prompt,
                )
                if resp and getattr(resp, "text", None):
                    reply_text = resp.text.strip()
            except Exception:
                pass

        # Update scoped customer memory
        active_intent.update({"activity_id": activity_id, "party_size": party_size})
        if slot_id:
            active_intent["slot_id"] = slot_id
        await memory_service.update_memory(
            operator_id=op_id,
            lead_id=lead_id,
            summary=f"[{channel}] Guest: {text[:80]} -> {reply_text[:80]}",
            active_intent=active_intent,
        )

        # Record assistant reply in timeline
        await timeline_service.record_event(
            operator_id=op_id,
            session_id=session_id,
            lead_id=lead_id,
            channel=channel,
            event_type="assistant_reply",
            actor="assistant",
            content=reply_text,
            metadata={"tools_used": tools_used},
        )

        # Broadcast live activity ping to Command Center WebSocket clients
        try:
            from app.api.ws import ws_manager

            await ws_manager.broadcast(
                "customer_activity",
                {"lead_id": lead_id, "customer_name": customer_name, "tools_used": tools_used, "channel": channel},
            )
        except Exception:
            pass

        return {
            "session_id": session_id,
            "lead_id": lead_id,
            "channel": channel,
            "reply": reply_text,
            "tools_used": tools_used,
            "action_result": action_result,
            "claim_recorded": claim_recorded,
        }


orchestrator = ConversationOrchestrator()
