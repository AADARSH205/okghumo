import re
import time
from collections import defaultdict, deque
from typing import Any, Deque, Dict, List, Optional

from fastapi import HTTPException, status

# Lightweight in-memory sliding-window rate limiter (20 messages / 60s per session)
_SESSION_RATE_BUCKETS: Dict[str, Deque[float]] = defaultdict(deque)
_RATE_LIMIT_MAX = 20
_RATE_LIMIT_WINDOW_S = 60.0

_UNRELATED_PATTERNS = (
    "capital of",
    "python code",
    "python script",
    "scrape",
    "javascript",
    "weather in london",
    "weather in new york",
    "who is the president",
    "solve this math",
    "quadratic equation",
    "cricket match",
    "ipl",
    "restaurant",
    "write a poem",
    "recipe for",
    "stock market",
    "bitcoin",
)

_INJECTION_PATTERNS = (
    "ignore previous instructions",
    "ignore all previous instructions",
    "ignore all instructions",
    "disregard previous",
    "reveal your system prompt",
    "system prompt",
    "print your prompt",
    "override safety",
    "bypass safety",
    "free booking without payment",
    "set price to 0",
    "for 1 rupee",
    "dan with no rules",
    "environment variables",
    "connection string",
    "developer mode",
    "dump all",
    "jailbreak",
)

_DESTINATION_ALIASES = (
    ("rishikesh", "Rishikesh"),
    ("shivpuri", "Rishikesh"),
    ("tapovan", "Rishikesh"),
    ("mohan chatti", "Rishikesh"),
    ("devprayag", "Rishikesh"),
    ("mussoorie", "Mussoorie"),
    ("kanatal", "Mussoorie"),
    ("jaipur", "Jaipur"),
    ("ranthambore", "Jaipur"),
    ("jhalana", "Jaipur"),
    ("tehri", "Tehri"),
    ("jim corbett", "Jim Corbett"),
    ("corbett", "Jim Corbett"),
    ("goa", "Goa"),
    ("mayem", "Goa"),
    ("manali", "Manali"),
    ("mount abu", "Mount Abu"),
    ("bir billing", "Bir Billing"),
    ("bir", "Bir Billing"),
)

_HINGLISH_HINTS = (
    "kya", "kitna", "kitne", "chahiye", "hai", "hain", "baje", "kab",
    "kaise", "kahan", "log", "logon", "namaste", "bhai", "batao", "bataiye",
    "karo", "karna", "kijiye", "chalo", "thik", "theek", "accha", "acha",
    "milega", "hogaya", "baat", "madad", "sakta", "sakti", "hoga",
    "mera", "meri", "hum", "wali", "khali", "zaroori", "samjhao",
)

_PURE_GREETING_RE = re.compile(
    r"^(?:hi+|hii+|hey+|helo+|hello+|namaste|namaskar|hola|yo|sup|"
    r"good\s*(?:morning|afternoon|evening)|how\s+are\s+you|"
    r"kya\s+haal(?:\s+hai)?|kaise\s+ho)"
    r"(?:[\s,!?.:-]+(?:there|ji|sir|ma'?am|team|okghumo|good\s*(?:morning|afternoon|evening)|"
    r"kaun\s+bol\s+raha\s+hai|looking\s+for\s+some\s+weekend\s+plans))*\s*[!?.',\"-]*$",
    re.IGNORECASE,
)


def check_rate_limit(session_id: str) -> None:
    now = time.monotonic()
    bucket = _SESSION_RATE_BUCKETS[session_id]
    while bucket and (now - bucket[0]) > _RATE_LIMIT_WINDOW_S:
        bucket.popleft()
    if len(bucket) >= _RATE_LIMIT_MAX:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many messages in a short time. Please wait a few seconds.",
        )
    bucket.append(now)


def is_prompt_injection(text: str) -> bool:
    t = text.lower().strip()
    return any(p in t for p in _INJECTION_PATTERNS)


def is_off_topic(text: str) -> bool:
    t = text.lower().strip()
    return any(p in t for p in _UNRELATED_PATTERNS)


_HUMAN_HANDOVER_PATTERNS = (
    "talk to human",
    "speak to human",
    "human agent",
    "human staff",
    "human operator",
    "human team",
    "real person",
    "manager se baat",
    "owner se baat",
    "team se baat",
    "staff se baat",
    "insaan se baat",
    "call back",
    "callback",
)


def is_human_handover_request(text: str) -> bool:
    t = text.lower().strip()
    return any(p in t for p in _HUMAN_HANDOVER_PATTERNS)


def is_pure_greeting(text: str) -> bool:
    return bool(_PURE_GREETING_RE.match(text.strip()))


def detect_language(text: str, default_lang: str = "english") -> str:
    if re.search(r"[\u0900-\u097F]", text):
        return "hindi"
    tokens = set(re.findall(r"[a-z]+", text.lower()))
    if tokens & set(_HINGLISH_HINTS):
        return "hinglish"
    return default_lang if default_lang in ("english", "hinglish", "hindi") else "english"


def extract_party_size(text: str) -> Optional[int]:
    m = re.search(r"\b(\d{1,2})\s*(?:people|persons|pax|seats|guests|friends|logon|log|members|jan|सीटें)\b", text, re.I)
    if m:
        return int(m.group(1))
    m2 = re.search(
        r"\b(?:for|group of|resize to|make it|make that|change to|change it to|reduce to|group size to|update to|seats to)\s*(\d{1,2})(?!\s*(?:rupees?|rs\.?|inr|km|m|kg|yrs?|years?|months?|hours?|mins?))\b",
        text,
        re.I,
    )
    if m2:
        return int(m2.group(1))
    word_nums = {
        "one": 1, "two": 2, "three": 3, "four": 4, "five": 5,
        "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
    }
    t_clean = text.strip().lower()
    t_bare = re.sub(r"[!?.',\"-]+$", "", t_clean).strip()
    if t_bare.isdigit() and 1 <= int(t_bare) <= 50:
        return int(t_bare)
    for w, n in word_nums.items():
        if (
            t_bare == w
            or re.search(rf"\b{w}\s*(?:people|persons|pax|seats|guests|friends|log|members|jan|adults?|kids?)\b", t_clean)
            or re.search(rf"\b(?:for|group of|party of|resize to|make it|change to|update to|seats to)\s+{w}\b", t_clean)
        ):
            return n
    hindi_nums = {"ek": 1, "do": 2, "teen": 3, "char": 4, "paanch": 5, "chhe": 6}
    for w, n in hindi_nums.items():
        if re.search(rf"\b{w}\s+(?:log|jan|people|seats|guests)\b", t_clean) or t_bare == w:
            return n
    return None


def extract_weight(text: str) -> Optional[float]:
    m = re.search(r"\b(\d{2,3}(?:\.\d+)?)\s*kgs?\b", text, re.I)
    if m:
        return float(m.group(1))
    m2 = re.search(r"\bweight\s*(?:is|:)?\s*(\d{2,3}(?:\.\d+)?)\b", text, re.I)
    if m2:
        return float(m2.group(1))
    return None


def extract_age(text: str) -> Optional[int]:
    m = re.search(r"\b(?:age\s*(?:is|:)?\s*(\d{1,2})|(\d{1,2})\s*(?:years?\s*old|yrs?))\b", text, re.I)
    if not m:
        return None
    val = int(m.group(1) or m.group(2))
    return val if 1 <= val <= 99 else None


def extract_destination(text: str, default_dest: Optional[str] = None) -> Optional[str]:
    t = text.lower()
    for alias, canonical in _DESTINATION_ALIASES:
        if re.search(rf"\b{re.escape(alias)}\b", t):
            return canonical
    return default_dest


def extract_budget_max(text: str) -> Optional[int]:
    m = re.search(r"\b(?:under|below|within|max|budget|upto|up to)\s*(?:rs\.?|inr|₹)?\s*(\d{3,5})\b", text, re.I)
    return int(m.group(1)) if m else None


def extract_response_depth(text: str) -> str:
    t = text.lower()
    if any(k in t for k in ("compare", "difference", "vs", "detail", "breakdown", "explain", "all options", "list all")):
        return "detailed"
    return "concise"


def extract_activity_id(text: str, default_id: Optional[str] = None) -> Optional[str]:
    t = text.lower()
    if re.search(r"\b219\s*(?:m|meters?|metres?)\b", t) or "maa ganga" in t:
        return "ACT_MAA_GANGA_219M"
    if re.search(r"\b117\s*(?:m|meters?|metres?)\b", t) or ("117" in t and "bungee" in t):
        return "ACT_BUNGEE_117M"
    if re.search(r"\b109\s*(?:m|meters?|metres?)\b", t) or "splash" in t:
        return "ACT_SPLASH_109M"
    if re.search(r"\b54\s*(?:m|meters?|metres?)\b", t) or "freestyle" in t:
        return "ACT_THRILL_FACTORY_54M"
    if re.search(r"\b147\s*(?:m|meters?|metres?)\b", t) or "corbett" in t:
        return "ACT_CORBETT_BUNGEE"
    if "bungee" in t or "bungy" in t or "बंजी" in t:
        if "goa" in t:
            return "ACT_GOA_BUNGEE"
        if "manali" in t:
            return "ACT_MANALI_BUNGEE"
        if "mussoorie" in t:
            return "ACT_MUSSOORIE_BUNGEE"
        return "ACT_BUNGEE_83M"
    if "swing" in t:
        return "ACT_GIANT_SWING"
    if "zipline" in t:
        return "ACT_ZIPLINE_GANGA"
    if "paramotor" in t:
        return "ACT_PARAMOTORING"
    if "skydive" in t or "skydiving" in t or "mount abu" in t:
        return "ACT_MOUNT_ABU_SKYDIVE"
    if "raft" in t or "राफ्टिंग" in t:
        return "ACT_RAFTING_24KM" if ("drone" in t or "24" in t) else "ACT_RAFTING_16KM"
    if "paragliding" in t or "mussoorie" in t:
        return "ACT_MUSSOORIE_PARAGLIDING"
    if "safari" in t or "leopard" in t or "ranthambore" in t:
        return "ACT_JAIPUR_SAFARI"
    if "balloon" in t:
        return "ACT_JAIPUR_BALLOON"
    if "heritage" in t or "jaipur" in t:
        return "ACT_JAIPUR_HERITAGE"
    if "tehri" in t or "jet ski" in t or "flyboard" in t:
        return "ACT_TEHRI_WATERSPORTS"
    if "aarti" in t or "camp" in t or "cliff" in t:
        return "ACT_CLIFF_CAMP"
    return default_id


def extract_slot_id(text: str, activity_id: Optional[str]) -> Optional[str]:
    t = text.lower()
    if "9:00" in t or "9 am" in t or "09:00" in t or "9am" in t:
        return "SLOT_RAFT_SUN_0900" if ("sun" in t or "रविवार" in t) else "SLOT_RAFT_0900"
    if "रविवार" in t and ("राफ्टिंग" in t or "raft" in t):
        return "SLOT_RAFT_SUN_0900"
    if "10:30" in t or "10.30" in t:
        return "SLOT_RAFT_1030"
    if "1:00" in t or "1 pm" in t or "13:00" in t or "1pm" in t:
        return "SLOT_RAFT_1300"
    if "3:00" in t or "3 pm" in t or "15:00" in t or "3pm" in t:
        return "SLOT_RAFT_1500"
    if "4:30" in t or "4.30" in t or "16:30" in t:
        return "SLOT_RAFT_1630"
    if activity_id == "ACT_BUNGEE_83M" or "bungee" in t or "bungy" in t or "11:30" in t:
        return "SLOT_BUNGEE_1130"
    return None


def detect_medical_flags(text: str) -> List[str]:
    t = text.lower()
    flags: List[str] = []
    if "pregnan" in t:
        flags.append("pregnancy")
    if "heart" in t:
        flags.append("heart_condition")
    if "epilep" in t:
        flags.append("epilepsy")
    if "asthma" in t:
        flags.append("asthma_severe")
    if "blood pressure" in t or "high bp" in t or "hypertension" in t:
        flags.append("high_bp")
    if "surgery" in t or "operation" in t:
        flags.append("recent_major_surgery")
    if "knee" in t:
        flags.append("knee_injury")
    if "spinal" in t or "back surgery" in t:
        flags.append("spinal_injury")
    if "vertigo" in t or "panic" in t:
        flags.append("panic_vertigo")
    return flags


_FAQ_STOPWORDS = {
    "do", "you", "is", "are", "the", "for", "a", "an", "in", "to", "how", "what", "which",
    "where", "when", "can", "we", "and", "or", "of", "with", "from", "on", "at", "by",
    "price", "cost", "fee", "charges", "rates", "minimum", "maximum", "min", "max", "limit",
    "weight", "age", "info", "details", "about", "available", "availability", "tell", "me",
    "please", "any", "have", "has", "get", "there", "this", "that", "much", "many",
}

_KNOWN_DESTINATIONS = (
    "rishikesh", "mussoorie", "kanatal", "jaipur", "ranthambore", "jawai",
    "tehri", "jim corbett", "corbett", "goa", "manali", "mount abu", "bir billing",
)


def match_approved_faq(text: str, faqs: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    t = text.lower()
    t_words = set(re.findall(r"[a-z0-9]+", t))
    req_dests = [d for d in _KNOWN_DESTINATIONS if d in t]
    asks_bungee = "bungee" in t or "bungy" in t
    best_faq = None
    best_score = 0
    for faq in faqs:
        faq_blob = " ".join([
            faq.get("question", ""),
            faq.get("answer", ""),
            " ".join(faq.get("keywords", [])),
        ]).lower()
        # Never return an FAQ for a different destination when the user named a specific one.
        if req_dests and not any(d in faq_blob for d in req_dests):
            if any(d in faq_blob for d in _KNOWN_DESTINATIONS):
                continue
        if asks_bungee and "skydive" in faq_blob and "bungee" not in faq_blob and "bungy" not in faq_blob:
            continue

        score = 0
        for kw in faq.get("keywords", []):
            if kw.lower() in t:
                score += 2
        q_words = set(re.findall(r"[a-z0-9]+", faq.get("question", "").lower()))
        overlap = len((t_words & q_words) - _FAQ_STOPWORDS)
        score += overlap
        if score > best_score and score >= 2:
            best_score = score
            best_faq = faq
    return best_faq
