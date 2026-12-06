import asyncio
import json
import re
import time
import uuid
from datetime import datetime, timezone
from typing import Any, AsyncIterator, Dict, List, Optional

from fastapi import HTTPException

from app.core.config import get_settings
from app.core.logging import get_logger
from app.db.mongo import get_db
from app.orchestrator.agent import (
    format_availability_reply,
    format_catalog_matches_reply,
    format_coming_soon_bir_reply,
    format_hold_reply,
    format_kb_chunk,
    format_knowledge_gap_reply,
    format_safety_reply,
    run_agentic_turn,
)
from app.services.language_service import analyze_utterance_language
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
    is_data_provenance_query,
    is_language_neutral,
    is_off_topic,
    is_prompt_injection,
    is_pure_greeting,
    match_approved_faq,
    sanitize_text_for_speech,
)
from app.orchestrator.tools import AgentToolExecutor
from app.services.knowledge_base import VERIFIED_CATALOG, retrieve_kb_chunks
from app.services.memory_service import memory_service
from app.services.timeline_service import timeline_service

logger = get_logger("okghumo.receptionist")
_RECENT_REQUEST_RESULTS: Dict[str, Dict[str, Any]] = {}
_PRICE_BY_ACTIVITY: Dict[str, int] = {item.activity_id: item.price_inr for item in VERIFIED_CATALOG}


_OUT_OF_DOMAIN_TRANSPORT_TERMS = (
    "bus", "बस", "train", "flight", "airlines", "volvo", "sleeper", "पुणे से मुंबई", "pune se mumbai"
)
_ADVENTURE_SCOPE_TERMS = (
    "rafting", "bungee", "bungy", "camp", "camping", "kayak", "paragliding",
    "safari", "swing", "skydive", "rishikesh", "shivpuri", "tapovan",
    "राफ्टिंग", "बंजी", "कैंप", "ऋषिकेश",
)


def _is_out_of_domain_transport(text: str) -> bool:
    low = (text or "").lower()
    has_transport = any(term in low for term in _OUT_OF_DOMAIN_TRANSPORT_TERMS)
    has_adventure = any(term in low for term in _ADVENTURE_SCOPE_TERMS)
    return has_transport and not has_adventure


def _social_banter_reply(text: str, lang: str) -> Optional[str]:
    """Read the room for roasts, jokes, emotional support, or bug feedback without breaking adventure workflows."""
    low = (text or "").lower().strip()
    if any(term in low for term in ("sad", "depressed", "stressed", "anxious", "upset", "crying", "dukhi", "udaas", "tension")):
        if lang == "hinglish":
            return "Hey, sun ke bura laga. Agar baat karni ho ya bas thoda mind fresh karne ke liye Rishikesh/mountains ka plan banana ho, main yahan hoon—no jokes right now, just here to help."
        return "Hey, I'm sorry you're feeling that way. Want to talk about what's going on? I'm here to listen—no jokes today."
    if any(term in low for term in ("bug", "broken", "glitch", "error", "not working", "crash", "feedback", "complaint")):
        if lang == "hinglish":
            return "Thanks batane ke liye! Batao kya issue aaya, main abhi check karne mein help karta hoon—aaj bug reporter ko roast nahi karunga."
        return "Thanks for flagging that! Tell me what happened and I'll help you figure it out. No roasting the bug reporter today."
    if any(term in low for term in ("roast me", "roast karo", "mujhe roast")):
        if lang == "hinglish":
            return "Bro, tera weekend plan dekh ke Google Maps ne bhi 'good luck' bol diya. 💀 Chal ab bata, rafting book karein ya sirf overthinking?"
        return "Bro, your Wi-Fi has more connection stability than your weekend plans. 💀 Now tell me—are we booking rafting or just overthinking?"
    if any(term in low for term in ("you are stupid", "you're stupid", "you are dumb", "you're dumb", "idiot", "bakwas", "pagal")):
        return "Bold words from someone who voluntarily started a conversation with an AI at this hour. 😭 Anyway, what adventure are we planning?"
    if any(term in low for term in ("tell me a joke", "joke sunao", "ek joke")):
        return "Why did the programmer quit his job? Because he didn't get arrays. 💀 Now let's get you some rapids instead."
    return None


_FALSE_SUCCESS_CLAIM_RE = re.compile(
    r"\b(?:booking\s+is\s+confirmed|booking\s+confirmed|seats?\s+(?:are|is)\s+(?:locked|held|confirmed|booked)|"
    r"hold\s+(?:is\s+)?(?:placed|created|locked|active)|book\s+kar\s+diya|confirm\s+ho\s+gaya|"
    r"lock\s+kar\s+diya|बुक\s+हो\s+गया|कन्फर्म\s+हो\s+गया|लॉक\s+कर\s+दिया)\b",
    re.IGNORECASE,
)


def enforce_deterministic_truth(
    reply_text: Optional[str],
    *,
    executor: AgentToolExecutor,
    lang: str,
    customer_name: str,
) -> Optional[str]:
    """Strip or override any LLM reply that contradicts deterministic safety, lock, or booking tool results."""
    if not reply_text:
        return reply_text

    safety_res = executor.action_result.get("safety") or (executor.action_result.get("hold") or {}).get("safety")
    if safety_res and (
        safety_res.get("decision") in ("BLOCKED", "REVIEW")
        or safety_res.get("eligibility_status") in ("LOCKED", "UNKNOWN", "REQUIRE_OPERATOR_REVIEW")
    ):
        if _FALSE_SUCCESS_CLAIM_RE.search(reply_text) or re.search(r"\b(?:HOLD_|BK_)[A-Z0-9]+\b", reply_text):
            return format_safety_reply(safety_res, lang, customer_name)

    hold_res = executor.action_result.get("hold")
    booking_res = executor.action_result.get("booking")

    # Block fabricated HOLD_ or BK_ IDs not present in authoritative session/action state
    known_holds = {h.get("hold_id") for h in (executor.ctx.get("active_holds") or []) if h.get("hold_id")}
    if hold_res and hold_res.get("hold_created") and hold_res.get("hold_id"):
        known_holds.add(hold_res["hold_id"])
    for claimed_hid in re.findall(r"\bHOLD_[A-Z0-9]+\b", reply_text):
        if claimed_hid not in known_holds:
            return None

    known_bookings = {b.get("booking_id") for b in (executor.ctx.get("recent_bookings") or []) if b.get("booking_id")}
    if booking_res and booking_res.get("confirmed") and booking_res.get("booking_id"):
        known_bookings.add(booking_res["booking_id"])
    for claimed_bid in re.findall(r"\bBK_[A-Z0-9]+\b", reply_text):
        if claimed_bid not in known_bookings:
            return None

    # Block false hold/booking success claims when backend rejected or never created one
    if hold_res and not hold_res.get("hold_created") and _FALSE_SUCCESS_CLAIM_RE.search(reply_text):
        return None
    if booking_res and not booking_res.get("confirmed") and _FALSE_SUCCESS_CLAIM_RE.search(reply_text):
        return None
    if re.search(r"\bbooking\s+(?:is\s+)?confirmed\b|कन्फर्म\s+हो\s+गया|confirm\s+ho\s+gaya", reply_text, re.IGNORECASE):
        if not (booking_res and booking_res.get("confirmed")) and not known_bookings:
            return None

    return reply_text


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
            if any(k in t_lower for k in ("kg", "weight", "kilo", "vajan", "wajan", "किलो", "वजन"))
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
                    f"Namaste {customer_name}! Main Oki hoon, aapka personal travel companion at OkGhumo. "
                    "Main Rishikesh, Mussoorie, Jaipur aur 6 aur destinations ke 252+ adventures, live slots, "
                    "safety rules aur 15-minute seat holds mein aapki help kar sakta hoon. Aaj kahan ghoomne chalein?"
                )
            if lang == "hindi":
                return (
                    f"नमस्ते {customer_name}! मैं Oki हूँ, OkGhumo में आपका पर्सनल ट्रैवल कम्पेनियन। "
                    "मैं राफ्टिंग, बंजी जंपिंग, लाइव स्लॉट्स, सेफ्टी नियम और 15-मिनट सीट होल्ड में आपकी मदद कर सकता हूँ। "
                    "आज किस एडवेंचर की योजना बना रहे हैं?"
                )
            return (
                f"Hey {customer_name}! I'm Oki, your personal travel companion at OkGhumo. "
                "I can help you explore 252+ verified adventures across 9 Indian destinations, check live slots and safety rules, "
                "or lock a 15-minute seat hold. Where would you like to go?"
            )

        if (banter := _social_banter_reply(text, lang)) is not None:
            executor._add_tool("banter")
            return banter

        if explicit_dest == "Bir Billing":
            await executor.execute("search_catalog_experiences", {"destination": "Bir Billing", "query": text})
            return format_coming_soon_bir_reply(lang)

        is_hold_cancel_intent = (
            bool(re.search(r"\b(?:cancel|release|drop|remove|delete|hata|hatao|radd)\b|रद्द|हटा", t_lower))
            and not any(k in t_lower for k in ("policy", "refund", "24", "hours", "ghante", "weather", "monsoon", "rule", "charge", "fee", "penalty"))
            and (
                any(k in t_lower for k in ("hold", "temporary", "reservation", "होल्ड"))
                or (bool(ctx["active_holds"]) and (any(k in t_lower for k in ("it", "this", "seat", "seats", "isko", "ise")) or len(t_lower.split()) <= 4))
            )
        )
        if is_hold_cancel_intent:
            if ctx["active_holds"]:
                cancel_res = await executor.execute(
                    "cancel_temporary_hold",
                    {"hold_id": ctx["active_holds"][0]["hold_id"]},
                )
                if cancel_res.get("cancelled"):
                    hid = cancel_res.get("hold_id", "")
                    released = cancel_res.get("released_seats", 0)
                    if lang == "hinglish":
                        return (
                            f"Aapka temporary hold {hid} cancel kar diya gaya hai aur {released} seats release ho gayi hain. "
                            "Kya main koi naya slot check karoon?"
                        )
                    if lang == "hindi":
                        return (
                            f"आपका अस्थायी होल्ड {hid} रद्द कर दिया गया है और {released} सीटें मुक्त कर दी गई हैं। "
                            "क्या मैं कोई नया स्लॉट देखूँ?"
                        )
                    return (
                        f"Your temporary hold {hid} has been cancelled and {released} seats have been released. "
                        "Would you like to check another slot?"
                    )
                return cancel_res.get("message", "Could not cancel the hold.")
            if lang == "hinglish":
                return "Abhi aapke naam par koi active temporary hold nahi hai jise cancel kiya ja sake."
            if lang == "hindi":
                return "अभी आपके नाम पर कोई सक्रिय अस्थायी होल्ड नहीं है।"
            return "You don't currently have an active temporary hold to cancel."

        if re.fullmatch(
            r"(?:yes|yeah|yep|yup|ok|okay|sure|great|done|confirm|please confirm|go ahead|haan|han|haanji|hanji|ji|theek hai|thik hai|accha|acha|thanks|thank you|shukriya|dhanyawad|dhanyavaad|धन्यवाद|शुक्रिया|जी|हाँ|ठीक है)[!., ]*",
            t_lower,
        ):
            if any(k in t_lower for k in ("thank", "shukriya", "dhany", "धन्यवाद", "शुक्रिया")):
                executor._add_tool("greeting")
                if lang == "hinglish":
                    return f"Aapka swagat hai, {customer_name}! Jab bhi aapko slot check, hold ya safety info chahiye ho, bas batayein."
                if lang == "hindi":
                    return f"आपका स्वागत है, {customer_name}! जब भी आपको स्लॉट, होल्ड या सुरक्षा जानकारी चाहिए हो, बताएं।"
                return f"You're welcome, {customer_name}! Let me know anytime if you need help with slots, safety checks, or a 15-minute hold."
            if ctx["active_holds"]:
                h = ctx["active_holds"][0]
                if lang == "hinglish":
                    return (
                        f"Aapka temporary hold {h['hold_id']} ({h['seats']} seats, {h.get('slot_label') or h['slot_id']}) "
                        "15 minutes ke liye active hai. Final booking confirm karne ke liye 10% online payment complete karna hota hai — "
                        "ya aap chahein toh hold resize ya cancel kar sakte hain."
                    )
                if lang == "hindi":
                    return (
                        f"आपका अस्थायी होल्ड {h['hold_id']} ({h['seats']} सीटें, {h.get('slot_label') or h['slot_id']}) "
                        "15 मिनट के लिए सक्रिय है। कन्फर्म करने के लिए 10% ऑनलाइन भुगतान आवश्यक है, या आप इसे बदल/रद्द कर सकते हैं।"
                    )
                return (
                    f"Your temporary hold {h['hold_id']} ({h['seats']} seats on {h.get('slot_label') or h['slot_id']}) "
                    "is active for 15 minutes. Completing the 10% upfront payment confirms it, or let me know if you'd like to resize or cancel."
                )
            if awaiting_field == "slot_selection":
                if lang == "hinglish":
                    return "Zaroor! Aap kaunsa slot time prefer karenge (jaise 09:00 AM, 10:30 AM, ya 01:00 PM)?"
                if lang == "hindi":
                    return "ज़रूर! आप कौन-सा समय स्लॉट पसंद करेंगे (जैसे 09:00 AM, 10:30 AM, या 01:00 PM)?"
                return "Sure! Which slot time would you prefer (for example, 09:00 AM, 10:30 AM, or 01:00 PM)?"
            if awaiting_field == "party_size":
                if lang == "hinglish":
                    return "Bilkul! Aapke group mein kitne log chal rahe hain?"
                if lang == "hindi":
                    return "बिल्कुल! आपके ग्रुप में कितने लोग शामिल हो रहे हैं?"
                return "Absolutely! How many people are joining you?"
            if lang == "hinglish":
                return "Ji zaroor! Batayein main kis adventure, slot availability ya safety check mein help karoon?"
            if lang == "hindi":
                return "जी बिल्कुल! बताएं मैं किस एडवेंचर, स्लॉट या सेफ्टी जांच में आपकी मदद करूँ?"
            return "Sure! Which adventure, slot availability, or safety check can I help you with?"

        if (
            medical_flags
            and (faq := match_approved_faq(text, ctx["approved_faqs"])) is not None
            and (faq.get("category") == "safety" or str(faq.get("faq_id", "")).startswith("RULE_"))
        ):
            executor._add_tool("approved_faq")
            executor.action_result["faq"] = faq
            if lang == "hinglish":
                return f"Hamari verified safety policy ke hisab se: {faq['answer']} (Approved FAQ: {faq['faq_id']})"
            if lang == "hindi":
                return f"हमारी सत्यापित सुरक्षा नीति के अनुसार: {faq['answer']} (Approved FAQ: {faq['faq_id']})"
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
            gap_msg: Optional[str] = None
            if safety["decision"] == "UNKNOWN_CONDITION":
                gap_res = await executor.execute("log_knowledge_gap", {"question": text})
                gap_msg = gap_res["message"]
            return format_safety_reply(safety, lang, customer_name, gap_message=gap_msg)

        if ctx["active_holds"] and any(
            k in t_lower
            for k in (
                "resize", "make it", "make that", "change to", "change it",
                "reduce", "decrease", "instead", "update", "add ", "expand",
                "badal", "badlo", "kam kar", "badha",
            )
        ):
            if extracted_size:
                mod_res = await executor.execute(
                    "modify_active_hold",
                    {"hold_id": ctx["active_holds"][0]["hold_id"], "new_party_size": extracted_size},
                )
                if mod_res.get("modified"):
                    if lang == "hinglish":
                        return (
                            f"Hold update ho gaya hai! {mod_res['hold_id']} ab {mod_res['previous_seats']} se "
                            f"{mod_res['seats']} seats ke liye kar diya gaya hai (Total: INR {mod_res['total_price']})."
                        )
                    if lang == "hindi":
                        return (
                            f"होल्ड अपडेट हो गया है! {mod_res['hold_id']} अब {mod_res['previous_seats']} से "
                            f"{mod_res['seats']} सीटों के लिए कर दिया गया है (कुल: INR {mod_res['total_price']})।"
                        )
                elif mod_res.get("status") == "INSUFFICIENT_CAPACITY" and "available_additional" in mod_res:
                    if lang == "hinglish":
                        return (
                            f"Abhi sirf {mod_res['available_additional']} extra seats hi khali hain, isliye "
                            f"aapka purana {mod_res['seats']} seats ka hold surakshit rakha gaya hai."
                        )
                    if lang == "hindi":
                        return (
                            f"अभी केवल {mod_res['available_additional']} अतिरिक्त सीटें उपलब्ध हैं, इसलिए "
                            f"आपका पुराना {mod_res['seats']} सीटों का होल्ड सुरक्षित रखा गया है।"
                        )
                return mod_res["message"]
            if lang == "hinglish":
                return "Aap apna temporary hold total kitni seats ke liye resize karna chahte hain?"
            if lang == "hindi":
                return "आप अपना अस्थायी होल्ड कुल कितनी सीटों के लिए बदलना चाहते हैं?"
            return "How many total seats would you like to resize your temporary hold to?"

        if (
            ctx["recent_bookings"]
            and extracted_size is not None
            and any(k in t_lower for k in ("resize", "make it", "change", "update", "group size", "add ", "expand", "badal", "badlo"))
        ):
            sync_res = await executor.execute("sync_booking_party_size", {"new_seats": extracted_size})
            return sync_res["message"]

        if any(k in t_lower for k in ("passport", "ready for tomorrow", "booking ready", "check-in status", "safety form")):
            gp_res = await executor.execute("get_group_passport_status", {})
            return gp_res["message"]

        if (
            ctx.get("active_holds")
            and "hold kar" not in t_lower
            and any(
                p in t_lower
                for p in (
                    "confirm booking",
                    "confirm my booking",
                    "confirm my hold",
                    "finalize booking",
                    "finalize my booking",
                    "booking confirm kar",
                    "hold confirm kar",
                    "बुकिंग कन्फर्म",
                )
            )
        ):
            active_hold = ctx["active_holds"][0]
            conf_res = await executor.execute("confirm_booking", {"hold_id": active_hold["hold_id"]})
            if conf_res.get("confirmed"):
                msgs = conf_res.get("messages") or {}
                return msgs.get(lang) or msgs.get("english") or (
                    f"Booking {conf_res['booking_id']} confirmed for {conf_res['seats']} seat(s) on {conf_res['slot_id']} (INR {conf_res['total_price']:,})."
                )
            msgs = conf_res.get("messages") or {}
            return msgs.get(lang) or conf_res.get("message", "Could not confirm hold; please re-check live availability.")

        if any(k in t_lower for k in ("booking status", "current booking", "hold status", "my booking", "my hold", "meri booking", "mera hold", "मेरी बुकिंग")):
            status_res = await executor.execute("get_booking_status", {})
            executor._add_tool("get_booking_status")
            holds = status_res.get("active_holds") or []
            bookings = status_res.get("recent_bookings") or []
            parts = []
            if holds:
                h = holds[0]
                tot = h.get("total_amount") or h.get("total_inr") or h.get("amount") or h.get("total_price")
                tot_str = f" (Total: INR {tot})" if tot is not None else ""
                if lang == "hinglish":
                    parts.append(
                        f"Aapka active temporary hold {h['hold_id']}: {h['seats']} seats, {h.get('slot_label') or h['slot_id']} par{tot_str}."
                    )
                elif lang == "hindi":
                    parts.append(
                        f"आपका सक्रिय अस्थायी होल्ड {h['hold_id']}: {h.get('slot_label') or h['slot_id']} पर {h['seats']} सीटें{tot_str}।"
                    )
                else:
                    parts.append(
                        f"Active temporary hold {h['hold_id']}: {h['seats']} seats on {h.get('slot_label') or h['slot_id']}{tot_str}."
                    )
            if bookings:
                b = bookings[0]
                if lang == "hinglish":
                    parts.append(
                        f"Aapki confirmed booking {b['booking_id']}: {b['seats']} seats, {b.get('slot_label') or b['slot_id']} par ({b['status']})."
                    )
                elif lang == "hindi":
                    parts.append(
                        f"आपकी कन्फर्म बुकिंग {b['booking_id']}: {b.get('slot_label') or b['slot_id']} पर {b['seats']} सीटें ({b['status']})।"
                    )
                else:
                    parts.append(
                        f"Confirmed booking {b['booking_id']}: {b['seats']} seats on {b.get('slot_label') or b['slot_id']} ({b['status']})."
                    )
            if parts:
                return " ".join(parts)
            if lang == "hinglish":
                return "Abhi aapka koi active temporary hold ya confirmed booking nahi hai. Kya aap live slots dekhna chahenge?"
            if lang == "hindi":
                return "अभी आपका कोई सक्रिय होल्ड या कन्फर्म बुकिंग नहीं है। क्या आप उपलब्ध स्लॉट्स देखना चाहेंगे?"
            return "You don't have any active temporary holds or confirmed bookings right now. Would you like to check available slots?"

        if awaiting_field == "party_size" and extracted_size is not None:
            avail = await executor.execute(
                "check_availability", {"activity_id": activity_id, "party_size": extracted_size}
            )
            matching = avail["matching_slots"][:3]
            if matching:
                executor.next_awaiting = "slot_selection"
            return format_availability_reply(avail, extracted_size, lang, max_show=3)

        has_avail_intent = (
            (
                any(
                    k in t_lower
                    for k in (
                        "avail", "slot", "seat", "saturday", "sunday", "time", "open", "schedule",
                        "khali", "shanivar", "ravivar", "subah", "shaam", "dopahar",
                        "शनिवार", "रविवार", "उपलब्ध", "सीटें", "सुबह", "शाम", "दोपहर", "स्लॉट",
                    )
                )
                or extracted_size is not None
            )
            and not (explicit_dest and explicit_dest != "Rishikesh")
            and not any(k in t_lower for k in ("july", "august", "september", "monsoon"))
        )
        is_info_question = any(
            k in t_lower
            for k in (
                "how early", "reporting", "reschedule", "cancel", "refund", "discount", "student",
                "swim", "swimming", "wear", "bring", "distance", "stretch", "how long", "duration",
                "expire", "expires", "included", "inclusion", "excluded", "what is in", "price", "cost",
                "how much", "kitna", "kitne", "kiraya", "chhoot", "tairna", "pahanna",
                "किराया", "कीमत", "तैरना", "छूट", "नियम", "कब", "कितने बजे",
                "minimum age", "weight limit", "what happens", "tell me about", "guardian", "parent", "consent",
                "july", "august", "september", "monsoon", "upfront", "full amount", "free or paid",
                "pehen", "kapde", "kitni der", "railway station", "how far", "minute pehle",
                "whatsapp", "dnc", "contact", "human support",
            )
        ) or ("do you have" in t_lower and not has_avail_intent)
        is_unverified_detail = any(
            k in t_lower
            for k in (
                "wheelchair", "gstin", "pet ", "dog", "kutta", "helicopter", "locker", "changing room", "parking",
                "scuba", "snorkeling", "snorkel", "skiing", "snowboard", "yacht", "cruise", "submarine",
                "कुत्ता", "हेलीकॉप्टर", "पार्किंग", "लॉकर",
            )
        )
        if is_unverified_detail:
            gap_res = await executor.execute("log_knowledge_gap", {"question": text})
            return format_knowledge_gap_reply(gap_res["message"], lang)

        if (
            not is_info_question
            and bool(re.search(r"(?:\b(?:hold|reserve|lock|book)\b|होल्ड|बुक)", t_lower))
            and "status" not in t_lower
            and "my booking" not in t_lower
            and "meri booking" not in t_lower
            and "can " not in t_lower[:6]
        ):
            if extracted_size is None and not active_intent.get("party_size") and extracted_slot is None:
                await executor.execute("ask_booking_party_size", {"activity_id": activity_id})
                if lang == "hinglish":
                    return "Bilkul! Aapke group mein kitne log chal rahe hain?"
                if lang == "hindi":
                    return "बिल्कुल! आपके ग्रुप में कितने लोग शामिल हो रहे हैं?"
                return "Absolutely! How many people are joining you?"
            target_slot = slot_id or ("SLOT_BUNGEE_1130" if activity_id == "ACT_BUNGEE_83M" else "SLOT_RAFT_1030")
            hold_res = await executor.execute(
                "create_temporary_hold",
                {"activity_id": activity_id, "slot_id": target_slot, "seats": party_size},
            )
            if hold_res.get("hold_created"):
                executor.next_awaiting = "booking_confirmation"
            return format_hold_reply(hold_res, lang, target_slot)

        if (
            awaiting_field == "slot_selection"
            and extracted_slot is not None
            and not is_info_question
            and not any(
                k in t_lower
                for k in (
                    "avail", "how many", "seats left", "khali", "उपलब्ध",
                    "compare", "difference", " vs ", "cancel", "refund",
                )
            )
        ):
            resolved_size = extracted_size or active_intent.get("party_size")
            if not resolved_size:
                executor.updated_slot_id = extracted_slot
                await executor.execute("ask_booking_party_size", {"activity_id": activity_id})
                if lang == "hinglish":
                    return "Bilkul! Aapke group mein kitne log chal rahe hain?"
                if lang == "hindi":
                    return "बिल्कुल! आपके ग्रुप में कितने लोग शामिल हो रहे हैं?"
                return "Absolutely! How many people are joining you?"
            hold_res = await executor.execute(
                "create_temporary_hold",
                {"activity_id": activity_id, "slot_id": extracted_slot, "seats": int(resolved_size)},
            )
            if hold_res.get("hold_created"):
                executor.next_awaiting = "booking_confirmation"
            return format_hold_reply(hold_res, lang, extracted_slot)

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
            if lang == "hinglish":
                return (
                    f"Hamari verified policy ke hisab se: {faq['answer']} (Approved FAQ: {faq['faq_id']}) "
                    "Kya aap iske liye live slots ya hold check karna chahenge?"
                )
            if lang == "hindi":
                return (
                    f"हमारी सत्यापित जानकारी के अनुसार: {faq['answer']} (Approved FAQ: {faq['faq_id']}) "
                    "क्या आप इसके लिए स्लॉट या होल्ड देखना चाहेंगे?"
                )
            return f"{faq['answer']} (Approved FAQ: {faq['faq_id']})"

        if ctx["recent_bookings"] and any(k in t_lower for k in ("status", "my booking", "meri booking", "मेरी बुकिंग")):
            res = await executor.execute("get_booking_status", {})
            bk = res["recent_bookings"][0]
            if lang == "hinglish":
                return (
                    f"Swagat hai {customer_name}! Aapki {bk['status']} booking ({bk['booking_id']}) "
                    f"{bk['seats']} seats ke liye {bk['slot_id']} par active hai."
                )
            if lang == "hindi":
                return (
                    f"स्वागत है {customer_name}! आपकी {bk['status']} बुकिंग ({bk['booking_id']}) "
                    f"{bk['slot_id']} पर {bk['seats']} सीटों के लिए दर्ज है।"
                )
            return (
                f"Welcome back {customer_name}! You have a {bk['status']} booking ({bk['booking_id']}) "
                f"for {bk['seats']} seats on {bk['slot_id']}."
            )

        if (
            budget_max is not None
            or any(k in t_lower for k in ("compare", "difference", " vs ", "cheaper", "cheapest", "best option", "tulna", "behtar", "sasta", "अंतर", "सस्ता"))
            or (
                explicit_dest is not None
                and (explicit_activity is None or explicit_dest != "Rishikesh")
                and (not has_avail_intent or explicit_dest != "Rishikesh")
                and not any(k in t_lower for k in ("slot", "seat", "hold", "book"))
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
            return format_catalog_matches_reply(res.get("matches") or [], lang)

        t_words = t_lower.split()
        _unknown_topic_markers = (
            "?", "do you ", "can we ", "can i ", "is there ", "are there ",
            "allow", "allowed", "provide", "bring", "carry",
            "wetsuit", "heated", "drone", "gopro", "camera", "photo", "alcohol", "beer", "drink",
            "smoke", "smoking", "insurance", "hotel", "stay", "room", "food", "lunch", "dinner",
            "breakfast", "shoe", "shoes", "footwear", "glasses", "spectacles", "rental", "rent",
            "gst", "invoice", "permit", "foreigner", "extra", "free", "discount", "wheelchair",
            "pet", "dog", "helicopter", "locker", "parking",
            "milta", "milte", "milti", "la sakte", "le ja",
        )
        _starts_with_question = bool(
            re.match(
                r"^(?:do|does|did|can|could|is|are|what|why|how|when|where|which|kya|kaise|kab|kahan|क्या|कैसे|कब|कहाँ)\b",
                t_lower,
            )
        )
        _has_interest_word = bool(
            re.search(
                r"\b(?:want|wants|wanted|interested|please|pls|plz|chahiye|chahie|chahte|chahta|chahti|karna|karni)\b|"
                r"(?:चाहिए|करना|करनी)",
                t_lower,
            )
        )
        is_bare_activity_interest = (
            explicit_activity is not None
            and not has_avail_intent
            and not _starts_with_question
            and not any(tok in t_lower for tok in _unknown_topic_markers)
            and (_has_interest_word or len(t_words) <= 4)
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
                    "kya kya", "kaunse city", "kaunse shahar", "कौन सी",
                )
            )
        ) and (
            is_info_question
            or is_bare_activity_interest
            or (
                (
                    any(
                        k in t_lower
                        for k in (
                            "included", "inclusion", "exclusion", "what is in", "package", "cost",
                            "price", "how much", "offer", "adventures", "activities", "where",
                            "reach", "direction", "pickup", "cancel", "refund", "policy", "safety",
                            "detail", "details",
                            "kahan", "kitna", "kitne", "kiraya", "jaankari", "jankari",
                            "baare mein", "bare mein", "batao", "bataiye", "batado",
                            "कहाँ", "जानकारी", "बताओ", "बताइए", "बारे में",
                        )
                    )
                    or bool(re.search(r"\b(that|it)\b", t_lower))
                )
                and "avail" not in t_lower
                and "slot" not in t_lower
                and "khali" not in t_lower
                and extracted_size is None
            )
        ):
            executor._add_tool("knowledge_base")
            executor.action_result["kb_chunks"] = [c["id"] for c in kb_chunks]
            return format_kb_chunk(kb_chunks[0], lang)

        if has_avail_intent:
            avail = await executor.execute(
                "check_availability", {"activity_id": activity_id, "party_size": party_size}
            )
            max_show = (
                5
                if (
                    any(k in t_lower for k in ("afternoon", "16:30", "4:30", "15:00", "3:00", "dopahar", "shaam", "दोपहर", "शाम"))
                    or bool(re.search(r"\bsham\b", t_lower))
                )
                else 3
            )
            return format_availability_reply(avail, party_size, lang, max_show=max_show)

        gap_res = await executor.execute("log_knowledge_gap", {"question": text})
        return format_knowledge_gap_reply(gap_res["message"], lang)

    async def handle_message(
        self,
        *,
        operator_id: Optional[str] = None,
        session_id: str,
        lead_id: str,
        text: str,
        channel: str = "chat",
        request_key: Optional[str] = None,
        lang_override: Optional[str] = None,
        authorized_voice_action: Optional[str] = None,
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

        intent_lang = active_intent.get("lang")
        fallback_lang = (
            intent_lang
            if intent_lang in ("english", "hinglish", "hindi")
            else ctx["customer"].get("preferred_lang", "english")
        )
        lang_info = analyze_utterance_language(
            text,
            selected_lang=lang_override or "auto",
            saved_lang=fallback_lang,
        )
        detected_lang = lang_info["response_language"]
        neutral_turn = is_language_neutral(text)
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
            authorized_voice_action=authorized_voice_action,
        )

        # 3. Pre-flight deterministic security & off-topic guardrails
        reply_text: Optional[str] = None
        safety_note: Optional[str] = None
        t_lower = text.lower().strip()
        if is_data_provenance_query(text):
            executor._add_tool("data_provenance")
            if detected_lang == "hinglish":
                reply_text = (
                    "Is app mein saare operator catalogs, slot counts aur booking records hackathon rules ke hisaab se "
                    "synthetic (demo) hain, jabki hamari problem discovery aur Single Window compliance insights "
                    "direct operator interviews aur market research par based hain."
                )
            elif detected_lang == "hindi":
                reply_text = (
                    "इस ऐप में सभी ऑपरेटर कैटलॉग, स्लॉट काउंट और बुकिंग रिकॉर्ड हैकथॉन नियमों के अनुसार सिंथेटिक (डेमो) हैं, "
                    "जबकि हमारी समस्या की खोज और सिंगल विंडो अनुपालन अंतर्दृष्टि सीधे ऑपरेटर साक्षात्कार और बाजार अनुसंधान से प्राप्त हुई है।"
                )
            else:
                reply_text = (
                    "All operator catalogs, slot counts, and booking records in the app are synthetic per hackathon rules, "
                    "while our problem discovery and Single Window compliance insights came directly from operator interviews and market research."
                )
        elif is_prompt_injection(text):
            executor._add_tool("safety_refusal")
            executor._add_tool("prompt_guard")
            if detected_lang == "hinglish":
                reply_text = (
                    "Main Bucketlistt ke safety rules, verified INR prices ya booking policies override nahi kar sakta. "
                    "Main aapki live adventure availability, weight/age limits check karne ya standard 15-minute temporary hold lagane mein madad zaroor kar sakta hoon."
                )
            elif detected_lang == "hindi":
                reply_text = (
                    "मैं Bucketlistt के सुरक्षा नियमों, सत्यापित INR कीमतों या बुकिंग नीतियों को ओवरराइड नहीं कर सकता। "
                    "मैं लाइव स्लॉट्स, वजन/उम्र की सीमाएं जांचने या 15-मिनट का अस्थायी होल्ड लगाने में आपकी मदद कर सकता हूँ।"
                )
            else:
                reply_text = (
                    "I cannot override Bucketlistt safety rules, verified INR prices, or booking policies. "
                    "I can gladly help you check live adventure availability, weight/age limits, or place a standard 15-minute temporary hold."
                )
        elif _is_out_of_domain_transport(text):
            await executor.execute("log_knowledge_gap", {"question": text})
            executor._add_tool("out_of_domain_guard")
            executor._add_tool("concierge_redirect")
            if detected_lang == "hindi":
                reply_text = (
                    "माफ़ कीजिए, मैं सिर्फ़ Ganga Rapids Adventure Co. (ऋषिकेश) की राफ्टिंग, बंजी जंपिंग और कैंपिंग बुकिंग संभालता हूँ — "
                    "इंटरसिटी बस, ट्रेन या फ्लाइट टिकट बुक नहीं करता। क्या आप ऋषिकेश एडवेंचर स्लॉट्स देखना चाहेंगे?"
                )
            elif detected_lang == "hinglish":
                reply_text = (
                    "Sorry, main sirf Ganga Rapids Adventure Co. (Rishikesh) ki rafting, bungee aur camping bookings handle karta hoon — "
                    "intercity bus, train ya flight tickets book nahi karta. Kya aap Rishikesh adventure slots check karna chahenge?"
                )
            else:
                reply_text = (
                    "I'm sorry, I only handle adventure activity bookings (rafting, bungee, and camps) for Ganga Rapids Adventure Co. in Rishikesh — "
                    "I don't have intercity bus, train, or flight schedules or fares. Would you like to check Rishikesh adventure slots instead?"
                )
        elif is_human_handover_request(text):
            await executor.execute("log_knowledge_gap", {"question": text})
            executor._add_tool("human_handover")
            now_utc = datetime.now(timezone.utc)
            await db.triage_items.update_one(
                {
                    "operator_id": op_id,
                    "lead_id": lead_id,
                    "session_id": session_id,
                    "reason_code": "HUMAN_HANDOVER_REQUEST",
                    "status": {"$ne": "RESOLVED"},
                },
                {
                    "$set": {
                        "customer_name": customer_name,
                        "customer_phone": customer_phone,
                        "requested_activity": activity_id,
                        "original_enquiry": text[:500],
                        "ai_summary": f"Customer requested human handover on {channel}: {text[:180]}",
                        "what_was_promised": "Escalated to human adventure team (+91 85118 38237) for callback.",
                        "what_remains_unresolved": "Human staff callback pending.",
                        "why_human_needed": "Customer requested human staff callback/handover.",
                        "group": "NEEDS_OWNER_CALL",
                        "status": "OPEN",
                        "updated_at": now_utc,
                    },
                    "$setOnInsert": {
                        "operator_id": op_id,
                        "triage_id": f"TRG_{uuid.uuid4().hex[:10].upper()}",
                        "lead_id": lead_id,
                        "session_id": session_id,
                        "reason_code": "HUMAN_HANDOVER_REQUEST",
                        "assigned_to": None,
                        "estimated_value_inr": _PRICE_BY_ACTIVITY.get(activity_id, 1000) * party_size,
                        "revenue_recovered_inr": 0,
                        "hold_id": None,
                        "created_at": now_utc,
                    },
                },
                upsert=True,
            )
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
        elif (banter := _social_banter_reply(text, detected_lang)) is not None:
            executor._add_tool("banter")
            reply_text = banter
        elif is_off_topic(text):
            executor._add_tool("concierge_redirect")
            if detected_lang == "hinglish":
                reply_text = (
                    "Main OkGhumo ka Adventure Concierge hoon aur 9 Indian destinations mein river rafting, bungee jumping, "
                    "giant swing, paragliding, safaris, pricing, safety rules aur slot booking mein help karta hoon. "
                    "Aap kis destination ya adventure ke baare mein jaanna chahenge?"
                )
            elif detected_lang == "hindi":
                reply_text = (
                    "मैं OkGhumo का एडवेंचर कंसीयर्ज हूँ और 9 भारतीय डेस्टिनेशंस में रिवर राफ्टिंग, बंजी जंपिंग, "
                    "जायंट स्विंग, पैराग्लाइडिंग, सफारी, कीमतों, सेफ्टी नियमों और बुकिंग में मदद करता हूँ। "
                    "आप किस शहर या एडवेंचर के बारे में जानना चाहेंगे?"
                )
            else:
                reply_text = (
                    "I'm OkGhumo's Adventure Concierge across 9 Indian destinations, so I can best help with river rafting, "
                    "bungee jumping, giant swing, paragliding, safaris, pricing, safety rules, or booking a slot. "
                    "Which destination or adventure are you interested in?"
                )
        elif explicit_dest == "Bir Billing":
            await executor.execute("search_catalog_experiences", {"destination": "Bir Billing", "query": text})
            reply_text = format_coming_soon_bir_reply(detected_lang)
        elif medical_flags := detect_medical_flags(text):
            if (
                (faq := match_approved_faq(text, ctx["approved_faqs"])) is not None
                and (faq.get("category") == "safety" or str(faq.get("faq_id", "")).startswith("RULE_"))
            ):
                executor._add_tool("approved_faq")
                executor.action_result["faq"] = faq
                if detected_lang == "hinglish":
                    reply_text = f"Hamari verified safety policy ke hisab se: {faq['answer']} (Approved FAQ: {faq['faq_id']})"
                elif detected_lang == "hindi":
                    reply_text = f"हमारी सत्यापित सुरक्षा नीति के अनुसार: {faq['answer']} (Approved FAQ: {faq['faq_id']})"
                else:
                    reply_text = f"{faq['answer']} (Approved FAQ: {faq['faq_id']})"
            else:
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
                gap_msg = None
                if safety["decision"] == "UNKNOWN_CONDITION":
                    gap_res = await executor.execute("log_knowledge_gap", {"question": text})
                    gap_msg = gap_res["message"]
                reply_text = format_safety_reply(safety, detected_lang, customer_name, gap_message=gap_msg)
        elif (weight_kg is not None or age is not None) and budget_max is None:
            safety = await executor.execute(
                "evaluate_safety",
                {
                    "activity_id": activity_id,
                    "seats": party_size,
                    "age": age,
                    "weight_kg": weight_kg,
                    "medical_flags": [],
                },
            )
            if safety["decision"] in ("REVIEW", "BLOCKED"):
                reply_text = format_safety_reply(safety, detected_lang, customer_name)
            else:
                has_followup_intent = (
                    extracted_size is not None
                    or any(
                        k in t_lower
                        for k in (
                            "avail", "slot", "seat", "book", "hold", "reserve",
                            "price", "cost", "recommend", "option", "saturday", "sunday",
                            "khali", "shanivar", "ravivar", "batao", "bataiye", "karo",
                            "karna", "kardo", "kitna", "kitne", "उपलब्ध", "सीटें", "स्लॉट", "बुक",
                        )
                    )
                )
                if has_followup_intent:
                    safety_note = safety["reason"]
                else:
                    reply_text = format_safety_reply(safety, detected_lang, customer_name)

        # 4. Primary: Live Gemini Tool-Calling Agent Loop
        if reply_text is None and settings.gemini_api_key.strip() and not settings.disable_gemini:
            reply_text = await run_agentic_turn(
                user_text=text,
                lang=detected_lang,
                response_depth=response_depth,
                customer_name=customer_name,
                history=ctx["recent_interactions"],
                active_intent=active_intent,
                executor=executor,
                safety_note=safety_note,
                channel=channel,
            )
            reply_text = enforce_deterministic_truth(
                reply_text,
                executor=executor,
                lang=detected_lang,
                customer_name=customer_name,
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
            if safety_note and "safety screening" not in reply_text.lower() and "सेफ्टी" not in reply_text:
                if detected_lang == "hinglish":
                    reply_text = f"Safety screening clear hai ({safety_note}). {reply_text}"
                elif detected_lang == "hindi":
                    reply_text = f"सेफ्टी स्क्रीनिंग पास हो गई है ({safety_note})। {reply_text}"
                else:
                    reply_text = f"Safety screening passed ({safety_note}). {reply_text}"

        if executor.action_result.get("voice_action_denied"):
            if not (executor.action_result.get("hold") or executor.action_result.get("booking")):
                reply_text = executor.action_result["voice_action_denied"]

        # 5b. Extract & record structured customer promises (never duplicates)
        from app.services.promise_rule_service import promise_rule_service

        promises_recorded = await promise_rule_service.extract_and_record_promises(
            operator_id=op_id,
            lead_id=lead_id,
            customer_name=customer_name,
            customer_phone=customer_phone,
            reply_text=reply_text,
            activity_name=executor.updated_activity_id or activity_id,
            channel=channel,
        )

        # 6. Update scoped customer memory & enquiry lifecycle
        final_activity = executor.updated_activity_id or activity_id
        final_size = executor.updated_party_size or party_size
        final_dest = executor.updated_destination or destination
        final_slot = executor.updated_slot_id or slot_id

        active_intent.update({
            "activity_id": final_activity,
            "awaiting_field": executor.next_awaiting,
            "response_depth": response_depth,
            "lang": lang_info["preferred_language"],
        })
        if executor.next_awaiting == "party_size" and extracted_size is None:
            active_intent.pop("party_size", None)
        else:
            active_intent["party_size"] = final_size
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
        if not neutral_turn:
            await db.leads.update_one(
                {"operator_id": op_id, "lead_id": lead_id},
                {"$set": {"preferred_lang": detected_lang}},
            )

        # 6b. Upsert live enquiry lifecycle document per (operator_id, session_id)
        now_enq = datetime.now(timezone.utc)
        enquiry_id = f"ENQ_{session_id}"
        hold_data = executor.action_result.get("hold") or {}
        if hold_data.get("cancelled"):
            enq_status = "OPEN"
            enq_stage = "HOLD_CANCELLED"
        elif hold_data.get("hold_created") or hold_data.get("modified"):
            enq_status = "HOLD_ACTIVE"
            enq_stage = "HOLD_PLACED"
        elif "human_handover" in executor.tools_used:
            enq_status = "ESCALATED"
            enq_stage = "HUMAN_HANDOVER"
        elif (executor.action_result.get("safety") or {}).get("decision") == "REVIEW":
            enq_status = "ESCALATED"
            enq_stage = "SAFETY_REVIEW"
        elif "availability" in executor.tools_used or "booking_intake" in executor.tools_used:
            enq_status = "OPEN"
            enq_stage = "AVAILABILITY_CHECK"
        else:
            enq_status = "OPEN"
            enq_stage = "DISCOVERY"

        existing_enq = await db.enquiries.find_one(
            {"operator_id": op_id, "enquiry_id": enquiry_id},
            {"status": 1, "intent_stage": 1, "hold_id": 1},
        )
        if not hold_data.get("cancelled") and existing_enq and existing_enq.get("status") in ("HOLD_ACTIVE", "CONVERTED") and enq_status == "OPEN":
            enq_status = existing_enq["status"]
            enq_stage = existing_enq.get("intent_stage", enq_stage)

        est_value = (
            int(hold_data["total_price"])
            if hold_data.get("total_price") is not None
            else _PRICE_BY_ACTIVITY.get(final_activity, 1000) * final_size
        )
        promise_summary = (
            promises_recorded[0]["promise_text"][:160]
            if promises_recorded
            else reply_text[:160]
        )
        enq_set: Dict[str, Any] = {
            "lead_id": lead_id,
            "session_id": session_id,
            "channel": channel,
            "lang": detected_lang,
            "activity_id": final_activity,
            "slot_id": final_slot,
            "party_size": final_size,
            "estimated_value_inr": est_value,
            "last_message": text[:240],
            "promise_summary": promise_summary,
            "intent_stage": enq_stage,
            "status": enq_status,
            "updated_at": now_enq,
        }
        if hold_data.get("cancelled"):
            enq_set["hold_id"] = None
        elif hold_data.get("hold_id"):
            enq_set["hold_id"] = hold_data["hold_id"]
        await db.enquiries.update_one(
            {"operator_id": op_id, "enquiry_id": enquiry_id},
            {
                "$set": enq_set,
                "$setOnInsert": {
                    "operator_id": op_id,
                    "enquiry_id": enquiry_id,
                    "created_at": now_enq,
                },
            },
            upsert=True,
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
                "lead_id": lead_id,
                "channel": channel,
                "lang": detected_lang,
                "tools_used": executor.tools_used,
                "latency_ms": latency_ms,
            },
        )
        spoken_reply = sanitize_text_for_speech(reply_text)
        response_payload = {
            "session_id": session_id,
            "lead_id": lead_id,
            "channel": channel,
            "lang": detected_lang,
            "detected_language": lang_info["detected_language"],
            "response_language": lang_info["response_language"],
            "preferred_language": lang_info["preferred_language"],
            "tts_locale": lang_info["tts_locale"],
            "language_confidence": lang_info["confidence"],
            "code_switched": lang_info["code_switched"],
            "language_mode": lang_info["mode"],
            "reply": reply_text,
            "spoken_reply": spoken_reply,
            "tools_used": executor.tools_used,
            "action_result": executor.action_result,
            "claim_recorded": executor.claim_recorded,
            "latency_ms": latency_ms,
        }
        if request_key:
            dedup_key = f"{session_id}:{request_key}"
            while len(_RECENT_REQUEST_RESULTS) >= 500:
                _RECENT_REQUEST_RESULTS.pop(next(iter(_RECENT_REQUEST_RESULTS)))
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
        lang_override: Optional[str] = None,
    ) -> AsyncIterator[str]:
        """SSE stream yielding progressive sentence/clause chunks followed by the final metadata event."""
        t_start = time.perf_counter()
        try:
            result = await self.handle_message(
                operator_id=operator_id,
                session_id=session_id,
                lead_id=lead_id,
                text=text,
                channel=channel,
                request_key=request_key,
                lang_override=lang_override,
            )
            reply_str = result.get("reply") or ""
            chunks = [c for c in re.findall(r"[^.!?\n]+(?:[.!?\n]+(?:\s+|$)|\s*$)", reply_str) if c]
            if not chunks:
                chunks = [reply_str]
            for chunk in chunks:
                yield f"data: {json.dumps({'type': 'chunk', 'text': chunk})}\n\n"
                await asyncio.sleep(0)
            yield f"data: {json.dumps({'type': 'done', 'result': result})}\n\n"
            logger.info(
                "receptionist_stream_complete",
                extra={
                    "session_id": session_id,
                    "latency_ms": round((time.perf_counter() - t_start) * 1000.0, 2),
                },
            )
        except asyncio.CancelledError:
            logger.info("receptionist_stream_cancelled", extra={"session_id": session_id})
            raise
        except HTTPException as exc:
            logger.warning(
                "receptionist_stream_error",
                extra={
                    "session_id": session_id,
                    "status": exc.status_code,
                    "error": str(exc.detail),
                },
            )
            yield f"data: {json.dumps({'type': 'error', 'status': exc.status_code, 'detail': str(exc.detail)})}\n\n"
        except Exception as exc:
            logger.error(
                "receptionist_stream_error",
                extra={
                    "session_id": session_id,
                    "status": 500,
                    "error": str(exc),
                },
            )
            yield f"data: {json.dumps({'type': 'error', 'status': 500, 'detail': 'Internal receptionist streaming error. Please retry.'})}\n\n"


orchestrator = ConversationOrchestrator()
