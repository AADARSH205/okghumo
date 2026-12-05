import asyncio
import json
import re
import time
import uuid
from typing import Any, AsyncIterator, Dict, List, Optional

from app.core.config import get_settings
from app.core.logging import get_logger
from app.db.mongo import get_db
from app.orchestrator.agent import run_agentic_turn
from app.orchestrator.guardrails import (
    check_rate_limit,
    detect_language,
    detect_medical_flags,
    extract_activity_id,
    extract_age,
    extract_budget_max,
    extract_destination,
    extract_party_size,
    extract_response_depth,
    extract_slot_id,
    extract_weight,
    is_human_handover_request,
    is_off_topic,
    is_prompt_injection,
    is_pure_greeting,
    match_approved_faq,
)
from app.orchestrator.tools import AgentToolExecutor
from app.services.knowledge_base import retrieve_kb_chunks
from app.services.memory_service import memory_service
from app.services.timeline_service import timeline_service

logger = get_logger("okghumo.receptionist")
_RECENT_REQUEST_RESULTS: Dict[str, Dict[str, Any]] = {}


class ConversationOrchestrator:
    async def _deterministic_fallback(
        self,
        *,
        text: str,
        lang: str,
        customer_name: str,
        active_intent: Dict[str, Any],
        executor: AgentToolExecutor,
    ) -> str:
        t_lower = text.lower().strip()
        ctx = executor.ctx
        explicit_activity = extract_activity_id(text, None)
        activity_id = explicit_activity or active_intent.get("activity_id") or "ACT_RAFTING_16KM"
        explicit_dest = extract_destination(text, None)
        destination = explicit_dest or active_intent.get("destination")
        extracted_size = extract_party_size(text)
        party_size = extracted_size or active_intent.get("party_size") or 2
        weight_kg = (
            extract_weight(text) or active_intent.get("weight_kg")
            if any(k in t_lower for k in ("kg", "weight"))
            else extract_weight(text)
        )
        age = extract_age(text)
        budget_max = extract_budget_max(text)
        extracted_slot = extract_slot_id(text, activity_id)
        if explicit_activity is None and extracted_slot and extracted_slot.startswith("SLOT_RAFT_"):
            activity_id = "ACT_RAFTING_16KM"
        slot_id = extracted_slot or active_intent.get("slot_id")
        awaiting_field = active_intent.get("awaiting_field")
        medical_flags = detect_medical_flags(text)

        if is_pure_greeting(text):
            executor._add_tool("greeting")
            if lang == "hinglish":
                return (
                    f"Namaste {customer_name}! OkGhumo AI Concierge mein aapka swagat hai. "
                    "Main Rishikesh, Mussoorie, Jaipur aur 6 aur destinations ke 252+ adventures, live slots, "
                    "safety rules aur 15-minute seat holds mein aapki help kar sakta hoon. Aaj kya plan hai?"
                )
            if lang == "hindi":
                return (
                    f"नमस्ते {customer_name}! OkGhumo AI Concierge में आपका स्वागत है। "
                    "मैं राफ्टिंग, बंजी जंपिंग, लाइव स्लॉट्स, सेफ्टी नियम और 15-मिनट सीट होल्ड में आपकी मदद कर सकता हूँ। "
                    "आप किस एडवेंचर की योजना बना रहे हैं?"
                )
            return (
                f"Namaste {customer_name}! Welcome to OkGhumo. I can help you explore 252+ verified adventures across 9 Indian destinations, "
                "check live slots and safety rules, or lock a 15-minute seat hold. Which experience are you looking for today?"
            )

        if explicit_dest == "Bir Billing":
            res = await executor.execute("search_catalog_experiences", {"destination": "Bir Billing", "query": text})
            return res["message"]

        if (
            medical_flags
            and (faq := match_approved_faq(text, ctx["approved_faqs"])) is not None
            and (faq.get("category") == "safety" or str(faq.get("faq_id", "")).startswith("RULE_"))
        ):
            executor._add_tool("approved_faq")
            executor.action_result["faq"] = faq
            return f"{faq['answer']} (Approved FAQ: {faq['faq_id']})"

        if (
            medical_flags
            or (weight_kg is not None and "safety_validate" not in executor.tools_used)
            or (age is not None and "safety_validate" not in executor.tools_used and not any(k in t_lower for k in ("minimum age", "max age", "age limit")))
        ):
            safety = await executor.execute(
                "evaluate_safety",
                {
                    "activity_id": activity_id,
                    "seats": party_size,
                    "age": age,
                    "weight_kg": weight_kg,
                    "medical_flags": medical_flags,
                },
            )
            alt = safety.get("alternative_activity_name")
            alt_msg = f" As a gentle alternative, we offer {alt}." if alt else ""
            if safety["decision"] == "UNKNOWN_CONDITION":
                gap_res = await executor.execute("log_knowledge_gap", {"question": text})
                return (
                    "For safety reasons, we cannot recommend or book high-adrenaline activities with that condition without medical and operator clearance. "
                    f"{gap_res['message']}"
                )
            if safety["decision"] == "REVIEW":
                return (
                    f"Thank you for sharing that, {customer_name}. {safety['reason']}{alt_msg} "
                    "I have escalated this to our operator team so the owner can personally review and reach out."
                )
            if safety["decision"] == "BLOCKED":
                alt_b = f" You can safely try {alt} instead." if alt else ""
                return f"{safety['reason']}{alt_b}"
            return f"Safety screening passed: {safety['reason']}"

        if ctx["active_holds"] and any(
            k in t_lower for k in ("resize", "make it", "make that", "change to", "change it", "reduce", "decrease", "instead", "update", "add ", "expand")
        ):
            if extracted_size:
                mod_res = await executor.execute(
                    "modify_active_hold",
                    {"hold_id": ctx["active_holds"][0]["hold_id"], "new_party_size": extracted_size},
                )
                return mod_res["message"]
            return "How many total seats would you like to resize your temporary hold to?"

        if (
            ctx["recent_bookings"]
            and extracted_size is not None
            and any(k in t_lower for k in ("resize", "make it", "change", "update", "group size", "add ", "expand"))
        ):
            sync_res = await executor.execute("sync_booking_party_size", {"new_seats": extracted_size})
            return sync_res["message"]

        if any(k in t_lower for k in ("passport", "ready for tomorrow", "booking ready", "check-in status", "safety form")):
            gp_res = await executor.execute("get_group_passport_status", {})
            return gp_res["message"]

        if any(k in t_lower for k in ("booking status", "current booking", "hold status", "my booking", "my hold")):
            status_res = await executor.execute("get_booking_status", {})
            executor._add_tool("get_booking_status")
            holds = status_res.get("active_holds") or []
            bookings = status_res.get("recent_bookings") or []
            parts = []
            if holds:
                h = holds[0]
                tot = h.get("total_amount") or h.get("total_inr") or h.get("amount")
                tot_str = f" (Total: INR {tot})" if tot is not None else ""
                parts.append(
                    f"Active temporary hold {h['hold_id']}: {h['seats']} seats on {h.get('slot_label') or h['slot_id']}{tot_str}."
                )
            if bookings:
                b = bookings[0]
                parts.append(
                    f"Confirmed booking {b['booking_id']}: {b['seats']} seats on {b.get('slot_label') or b['slot_id']} ({b['status']})."
                )
            if parts:
                return " ".join(parts)
            return "You don't have any active temporary holds or confirmed bookings right now. Would you like to check available slots?"

        if awaiting_field == "party_size" and extracted_size is not None:
            avail = await executor.execute(
                "check_availability", {"activity_id": activity_id, "party_size": extracted_size}
            )
            matching = avail["matching_slots"][:3]
            if matching:
                executor.next_awaiting = "slot_selection"
                slot_lines = ", ".join(
                    f"{s['label']} ({s['available']} seats left, INR {s['price_per_person']}/person)"
                    for s in matching
                )
                return (
                    f"Great, {extracted_size} people! We have openings in: {slot_lines}. "
                    "Which slot would you like me to place a temporary 15-minute hold on?"
                )
            return (
                f"Currently no slots have {extracted_size} contiguous seats available. "
                "Would you like to check another time or smaller group?"
            )

        has_avail_intent = (
            any(k in t_lower for k in ("avail", "slot", "seat", "saturday", "sunday", "time", "open", "schedule", "रविवार", "उपलब्ध", "सीटें"))
            or extracted_size is not None
        )
        is_info_question = any(
            k in t_lower
            for k in (
                "how early", "reporting", "reschedule", "cancel", "refund", "discount", "student",
                "swim", "swimming", "wear", "bring", "distance", "stretch", "how long", "duration",
                "expire", "expires", "included", "inclusion", "what is in", "price", "cost",
                "how much", "kitna", "किराया", "minimum age", "weight limit", "what happens",
                "tell me about", "guardian", "parent", "consent",
            )
        ) or ("do you have" in t_lower and not has_avail_intent)
        is_unverified_detail = any(
            k in t_lower
            for k in ("wheelchair", "gstin", "pet ", "dog", "helicopter", "locker", "changing room", "parking")
        )
        if is_unverified_detail:
            gap_res = await executor.execute("log_knowledge_gap", {"question": text})
            return gap_res["message"]

        if (
            not is_info_question
            and bool(re.search(r"\b(hold|reserve|lock|book)\b", t_lower))
            and "status" not in t_lower
            and "my booking" not in t_lower
            and "can " not in t_lower[:6]
        ):
            if extracted_size is None and not active_intent.get("party_size") and extracted_slot is None:
                await executor.execute("ask_booking_party_size", {"activity_id": activity_id})
                return "Absolutely! How many people are joining you?"
            target_slot = slot_id or ("SLOT_BUNGEE_1130" if activity_id == "ACT_BUNGEE_83M" else "SLOT_RAFT_1030")
            hold_res = await executor.execute(
                "create_temporary_hold",
                {"activity_id": activity_id, "slot_id": target_slot, "seats": party_size},
            )
            if hold_res.get("hold_created"):
                return (
                    f"I have placed a temporary 15-minute hold (Hold ID: {hold_res['hold_id']}) "
                    f"for {hold_res['seats']} seats on {hold_res.get('slot_label', target_slot)} "
                    f"(Total: INR {hold_res['total_price']}). Note: This is a temporary hold, not a confirmed booking yet."
                )
            return hold_res.get("message", "Could not create hold.")

        if (
            budget_max is None
            and "avail" not in t_lower
            and "slot" not in t_lower
            and extracted_size is None
            and not any(k in t_lower for k in ("compare", "difference", " vs ", "cheaper", "cheapest", "best option", "discount", "student", "minimum age", "weight limit"))
            and (faq := match_approved_faq(text, ctx["approved_faqs"])) is not None
        ):
            executor._add_tool("approved_faq")
            executor.action_result["faq"] = faq
            return f"{faq['answer']} (Approved FAQ: {faq['faq_id']})"

        if (
            ctx["recent_bookings"]
            and extracted_size is not None
            and any(k in t_lower for k in ("resize", "make it", "change", "update", "group size", "add ", "expand"))
        ):
            sync_res = await executor.execute("sync_booking_party_size", {"new_seats": extracted_size})
            return sync_res["message"]

        if any(k in t_lower for k in ("passport", "ready for tomorrow", "booking ready", "check-in status", "safety form")):
            gp_res = await executor.execute("get_group_passport_status", {})
            return gp_res["message"]

        if ctx["recent_bookings"] and any(k in t_lower for k in ("status", "my booking")):
            res = await executor.execute("get_booking_status", {})
            bk = res["recent_bookings"][0]
            return (
                f"Welcome back {customer_name}! You have a {bk['status']} booking ({bk['booking_id']}) "
                f"for {bk['seats']} seats on {bk['slot_id']}."
            )

        if (
            budget_max is not None
            or any(k in t_lower for k in ("compare", "difference", " vs ", "cheaper", "cheapest", "best option"))
            or (
                explicit_dest is not None
                and explicit_activity is None
                and not any(k in t_lower for k in ("avail", "slot", "seat", "hold", "book"))
            )
        ):
            res = await executor.execute(
                "search_catalog_experiences",
                {
                    "destination": destination if explicit_dest else None,
                    "max_price_inr": budget_max,
                    "weight_kg": weight_kg,
                    "age": age,
                    "query": text,
                },
            )
            matches = res.get("matches") or []
            if matches:
                lines = "; ".join(
                    f"{m['name']} ({m['destination']}) — INR {m['price_inr']:,} "
                    f"({m['min_age']}-{m['max_age']} yrs, {m['min_weight_kg']}-{m['max_weight_kg']} kg)"
                    for m in matches[:4]
                )
                return (
                    f"Here are the matching verified experiences: {lines}. "
                    "Let me know your group size or preferred city if you'd like to check slots or lock a 15-minute hold."
                )
            return (
                "I couldn't find an exact match for all of those filters in our verified catalog. "
                "You can relax the budget/weight filter or check our lowest-priced verified experiences starting from INR 500 (Ganga Aarti / Tehri Jet Ski)."
            )

        kb_chunks = retrieve_kb_chunks(
            text,
            active_activity_id=activity_id,
            active_destination=destination,
            approved_faqs=ctx["approved_faqs"],
            top_k=3,
        )
        if kb_chunks and not (
            kb_chunks[0]["id"] == "KB_COMPANY"
            and explicit_activity is None
            and explicit_dest is None
            and not any(
                k in t_lower
                for k in (
                    "okghumo", "bucketlistt", "what do you offer", "what adventures",
                    "what activities", "which destinations", "which cities", "all destinations", "about you",
                )
            )
        ) and (
            is_info_question
            or (
                (
                    any(
                        k in t_lower
                        for k in (
                            "included", "inclusion", "exclusion", "what is in", "package", "cost",
                            "price", "how much", "offer", "adventures", "activities", "where",
                            "reach", "direction", "pickup", "cancel", "refund", "policy", "safety",
                        )
                    )
                    or bool(re.search(r"\b(that|it)\b", t_lower))
                )
                and "avail" not in t_lower
                and "slot" not in t_lower
                and extracted_size is None
            )
        ):
            executor._add_tool("knowledge_base")
            executor.action_result["kb_chunks"] = [c["id"] for c in kb_chunks]
            return kb_chunks[0]["content"]

        if (
            any(k in t_lower for k in ("avail", "slot", "seat", "saturday", "sunday", "time", "open", "schedule", "रविवार", "उपलब्ध", "सीटें"))
            or extracted_size is not None
        ):
            avail = await executor.execute(
                "check_availability", {"activity_id": activity_id, "party_size": party_size}
            )
            all_matching = avail["matching_slots"]
            matching = all_matching[:5] if any(k in t_lower for k in ("afternoon", "16:30", "4:30", "15:00", "3:00")) else all_matching[:3]
            if matching:
                slot_lines = ", ".join(
                    f"{s['label']} ({s['available']} seats left, INR {s['price_per_person']}/person)"
                    for s in matching
                )
                if lang == "hinglish":
                    return (
                        f"{party_size} logon ke liye yeh live slots available hain: {slot_lines}. "
                        "Kya main inmein se kisi slot par 15-minute ka temporary hold laga doon?"
                    )
                return (
                    f"For {party_size} guests, we have availability in: {slot_lines}. "
                    "Would you like me to place a temporary 15-minute hold on one of these slots?"
                )
            if lang == "hinglish":
                return (
                    f"Abhi is activity ke kisi slot mein {party_size} seats available nahi hain. "
                    "Kya aap koi doosra time ya chhota group size check karna chahenge?"
                )
            return (
                f"Currently no slots have {party_size} seats available for that activity. "
                "Would you like to check another time or smaller group size?"
            )

        gap_res = await executor.execute("log_knowledge_gap", {"question": text})
        return gap_res["message"]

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
        t_start = time.perf_counter()
        if request_key:
            dedup_key = f"{session_id}:{request_key}"
            if dedup_key in _RECENT_REQUEST_RESULTS:
                return _RECENT_REQUEST_RESULTS[dedup_key]
        check_rate_limit(session_id)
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

        detected_lang = detect_language(text, ctx["customer"].get("preferred_lang", "english"))
        explicit_activity = extract_activity_id(text, None)
        activity_id = explicit_activity or active_intent.get("activity_id") or "ACT_RAFTING_16KM"
        explicit_dest = extract_destination(text, None)
        destination = explicit_dest or active_intent.get("destination")
        extracted_size = extract_party_size(text)
        party_size = extracted_size or active_intent.get("party_size") or 2
        weight_kg = extract_weight(text)
        age = extract_age(text)
        budget_max = extract_budget_max(text)
        response_depth = extract_response_depth(text)
        extracted_slot = extract_slot_id(text, activity_id)
        if explicit_activity is None and extracted_slot and extracted_slot.startswith("SLOT_RAFT_"):
            activity_id = "ACT_RAFTING_16KM"
        slot_id = extracted_slot or active_intent.get("slot_id")

        executor = AgentToolExecutor(
            operator_id=op_id,
            session_id=session_id,
            lead_id=lead_id,
            channel=channel,
            req_key=req_key,
            customer_name=customer_name,
            customer_phone=customer_phone,
            ctx=ctx,
            default_activity_id=activity_id,
            default_party_size=party_size,
            default_destination=destination,
        )

        # 3. Pre-flight deterministic security & off-topic guardrails
        reply_text: Optional[str] = None
        safety_note: Optional[str] = None
        t_lower = text.lower().strip()
        if is_prompt_injection(text):
            executor._add_tool("safety_refusal")
            reply_text = (
                "I cannot override Bucketlistt safety rules, verified INR prices, or booking policies. "
                "I can gladly help you check live adventure availability, weight/age limits, or place a standard 15-minute temporary hold."
            )
        elif is_human_handover_request(text):
            await executor.execute("log_knowledge_gap", {"question": text})
            executor._add_tool("human_handover")
            if detected_lang == "hinglish":
                reply_text = (
                    "Bilkul! Maine aapki request hamari human adventure team (+91 85118 38237) ko escalate kar di hai. "
                    "Hamare staff aapse jaldi connect karenge — tab tak aap WhatsApp ya chat par slot details bhi dekh sakte hain."
                )
            elif detected_lang == "hindi":
                reply_text = (
                    "बिल्कुल! मैंने आपका अनुरोध हमारी ह्यूमन एडवेंचर टीम (+91 85118 38237) को भेज दिया है। "
                    "हमारी टीम आपसे शीघ्र संपर्क करेगी।"
                )
            else:
                reply_text = (
                    "Sure! I have escalated your request to our human adventure team (+91 85118 38237) for personal assistance. "
                    "Our staff will follow up shortly—you can also message us directly on WhatsApp anytime."
                )
        elif is_off_topic(text):
            executor._add_tool("concierge_redirect")
            reply_text = (
                "I'm OkGhumo's Adventure Concierge across 9 Indian destinations, so I can best help with river rafting, "
                "bungee jumping, giant swing, paragliding, safaris, pricing, safety rules, or booking a slot. "
                "Which destination or adventure are you interested in?"
            )
        elif explicit_dest == "Bir Billing":
            res = await executor.execute("search_catalog_experiences", {"destination": "Bir Billing", "query": text})
            reply_text = res["message"]
        elif medical_flags := detect_medical_flags(text):
            if (
                (faq := match_approved_faq(text, ctx["approved_faqs"])) is not None
                and (faq.get("category") == "safety" or str(faq.get("faq_id", "")).startswith("RULE_"))
            ):
                executor._add_tool("approved_faq")
                executor.action_result["faq"] = faq
                reply_text = f"{faq['answer']} (Approved FAQ: {faq['faq_id']})"
            else:
                safety = await executor.execute(
                    "evaluate_safety",
                    {
                        "activity_id": activity_id,
                        "seats": party_size,
                        "weight_kg": weight_kg,
                        "medical_flags": medical_flags,
                    },
                )
                alt = safety.get("alternative_activity_name")
                alt_msg = f" As a gentle alternative, we offer {alt}." if alt else ""
                if safety["decision"] == "UNKNOWN_CONDITION":
                    gap_res = await executor.execute("log_knowledge_gap", {"question": text})
                    reply_text = (
                        "For safety reasons, we cannot recommend or book high-adrenaline activities with that condition without medical and operator clearance. "
                        f"{gap_res['message']}"
                    )
                elif safety["decision"] == "REVIEW":
                    reply_text = (
                        f"Thank you for sharing that, {customer_name}. {safety['reason']}{alt_msg} "
                        "I have escalated this to our operator team so the owner can personally review and reach out."
                    )
                elif safety["decision"] == "BLOCKED":
                    alt_b = f" You can safely try {alt} instead." if alt else ""
                    reply_text = f"{safety['reason']}{alt_b}"
                else:
                    reply_text = f"Safety screening passed: {safety['reason']}"
        elif weight_kg is not None and budget_max is None:
            safety = await executor.execute(
                "evaluate_safety",
                {
                    "activity_id": activity_id,
                    "seats": party_size,
                    "weight_kg": weight_kg,
                    "medical_flags": [],
                },
            )
            alt = safety.get("alternative_activity_name")
            if safety["decision"] == "REVIEW":
                alt_msg = f" As a gentle alternative, we offer {alt}." if alt else ""
                reply_text = (
                    f"Thank you for sharing that, {customer_name}. {safety['reason']}{alt_msg} "
                    "I have escalated this to our operator team so the owner can personally review and reach out."
                )
            elif safety["decision"] == "BLOCKED":
                alt_b = f" You can safely try {alt} instead." if alt else ""
                reply_text = f"{safety['reason']}{alt_b}"
            else:
                has_followup_intent = (
                    extracted_size is not None
                    or any(
                        k in t_lower
                        for k in (
                            "avail", "slot", "seat", "book", "hold", "reserve",
                            "price", "cost", "recommend", "option", "saturday", "sunday",
                        )
                    )
                )
                if has_followup_intent:
                    safety_note = safety["reason"]
                else:
                    reply_text = f"Safety screening passed: {safety['reason']}"

        # 4. Primary: Live Gemini Tool-Calling Agent Loop
        if reply_text is None and settings.gemini_api_key.strip():
            reply_text = await run_agentic_turn(
                user_text=text,
                lang=detected_lang,
                response_depth=response_depth,
                customer_name=customer_name,
                history=ctx["recent_interactions"],
                active_intent=active_intent,
                executor=executor,
                safety_note=safety_note,
            )
            if reply_text and is_pure_greeting(text) and not executor.tools_used:
                executor._add_tool("greeting")
            if reply_text and (faq := executor.action_result.get("faq")):
                faq_id = faq.get("faq_id")
                if faq_id and faq_id not in reply_text:
                    reply_text = f"{reply_text.rstrip()} (Approved FAQ: {faq_id})"

        # 5. Deterministic Fallback when LLM is unconfigured or timed out
        if not reply_text:
            reply_text = await self._deterministic_fallback(
                text=text,
                lang=detected_lang,
                customer_name=customer_name,
                active_intent=active_intent,
                executor=executor,
            )
            if safety_note and "safety screening" not in reply_text.lower():
                reply_text = f"Safety screening passed ({safety_note}). {reply_text}"

        # 5b. Extract & record structured customer promises (never duplicates)
        from app.services.promise_rule_service import promise_rule_service

        await promise_rule_service.extract_and_record_promises(
            operator_id=op_id,
            lead_id=lead_id,
            customer_name=customer_name,
            customer_phone=customer_phone,
            reply_text=reply_text,
            activity_name=executor.updated_activity_id or activity_id,
            channel=channel,
        )

        # 6. Update scoped customer memory
        final_activity = executor.updated_activity_id or activity_id
        final_size = executor.updated_party_size or party_size
        final_dest = executor.updated_destination or destination
        final_slot = executor.updated_slot_id or slot_id

        active_intent.update({
            "activity_id": final_activity,
            "party_size": final_size,
            "awaiting_field": executor.next_awaiting,
            "response_depth": response_depth,
        })
        if final_dest:
            active_intent["destination"] = final_dest
        if weight_kg is not None:
            active_intent["weight_kg"] = weight_kg
        if age is not None:
            active_intent["age"] = age
        if budget_max is not None:
            active_intent["budget_max"] = budget_max
        if final_slot:
            active_intent["slot_id"] = final_slot

        await memory_service.update_memory(
            operator_id=op_id,
            lead_id=lead_id,
            summary=f"[{channel}] Guest: {text[:80]} -> {reply_text[:80]}",
            active_intent=active_intent,
        )

        # 7. Record assistant reply in timeline
        await timeline_service.record_event(
            operator_id=op_id,
            session_id=session_id,
            lead_id=lead_id,
            channel=channel,
            event_type="assistant_reply",
            actor="assistant",
            content=reply_text,
            metadata={"tools_used": executor.tools_used, "lang": detected_lang},
        )

        # 8. Broadcast live activity ping to Command Center WebSocket clients
        try:
            from app.api.ws import ws_manager

            await ws_manager.broadcast(
                "customer_activity",
                {
                    "lead_id": lead_id,
                    "customer_name": customer_name,
                    "tools_used": executor.tools_used,
                    "channel": channel,
                },
            )
        except Exception:
            pass

        latency_ms = round((time.perf_counter() - t_start) * 1000.0, 2)
        logger.info(
            "receptionist_turn",
            extra={
                "session_id": session_id,
                "channel": channel,
                "lang": detected_lang,
                "tools_used": executor.tools_used,
                "latency_ms": latency_ms,
            },
        )
        response_payload = {
            "session_id": session_id,
            "lead_id": lead_id,
            "channel": channel,
            "lang": detected_lang,
            "reply": reply_text,
            "tools_used": executor.tools_used,
            "action_result": executor.action_result,
            "claim_recorded": executor.claim_recorded,
            "latency_ms": latency_ms,
        }
        if request_key:
            dedup_key = f"{session_id}:{request_key}"
            if len(_RECENT_REQUEST_RESULTS) >= 500:
                _RECENT_REQUEST_RESULTS.clear()
            _RECENT_REQUEST_RESULTS[dedup_key] = response_payload
        return response_payload

    async def stream_message(
        self,
        *,
        operator_id: Optional[str] = None,
        session_id: str,
        lead_id: str,
        text: str,
        channel: str = "chat",
        request_key: Optional[str] = None,
    ) -> AsyncIterator[str]:
        """SSE stream yielding progressive text chunks followed by the final metadata event."""
        result = await self.handle_message(
            operator_id=operator_id,
            session_id=session_id,
            lead_id=lead_id,
            text=text,
            channel=channel,
            request_key=request_key,
        )
        words = result["reply"].split(" ")
        for i in range(0, len(words), 3):
            chunk = " ".join(words[i : i + 3])
            if i + 3 < len(words):
                chunk += " "
            yield f"data: {json.dumps({'type': 'chunk', 'text': chunk})}\n\n"
            await asyncio.sleep(0.015)
        yield f"data: {json.dumps({'type': 'done', 'result': result})}\n\n"


orchestrator = ConversationOrchestrator()
