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
    "ipl match",
    "ipl cricket",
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
    "kya", "kitna", "kitne", "kitni", "chahiye", "chahie", "chahte", "chahta", "chahti",
    "hai", "hain", "hoga", "hogi", "honge", "hoon", "hun", "tha", "thi",
    "baje", "kab", "kaise", "kaisi", "kaisa", "kahan", "kidhar", "kyun", "kyunki",
    "kaun", "kaunse", "kaunsa", "kaunsi",
    "log", "logon", "bande", "bandon", "jano", "sadasya",
    "namaste", "namaskar", "bhai", "bhaiya", "didi", "yaar", "sirji",
    "batao", "bataiye", "batado", "bataen", "batayein", "bata",
    "karo", "karna", "karni", "karne", "kijiye", "karein", "karunga", "karungi",
    "karwana", "karwani", "karwao", "karwado", "kardo", "chalo",
    "dijiye", "dejiye", "dedo", "dena", "lena", "lelo", "bhejo", "bhejiye",
    "lagao", "lagado", "lagwa", "laga", "rakh", "rakho",
    "thik", "theek", "accha", "acha", "bilkul", "shukriya", "dhanyawad", "dhanyavaad",
    "milega", "milegi", "milenge", "hogaya", "baat", "madad", "sampark",
    "sakta", "sakti", "sakte", "raha", "rahi", "rahe",
    "mera", "meri", "mere", "hum", "humko", "humein", "hamara", "hamari", "hamare",
    "mujhe", "mujhko", "aap", "aapka", "aapki", "aapke", "tum", "tumhara",
    "wala", "wali", "wale", "khali", "zaroori", "samjhao", "samjhaiye", "puchna",
    "haan", "hanji", "ji", "nahi", "nahin", "toh", "bhi", "agar", "lekin", "aur",
    "ka", "ki", "ke", "ko", "mein", "ismein", "usmein", "yahan", "wahan", "pehle", "baad", "abhi", "jaldi",
    "shanivar", "ravivar", "somwar", "mangalwar", "subah", "shaam", "dopahar", "raat", "aaj", "kal", "parso",
    "kilo", "vajan", "wajan", "umr", "umar", "saal",
    "paanch", "panch", "chhe", "saat", "aath", "nau", "das",
    "garbhvati", "mirgi", "dama", "ghutne", "kamar", "reedh", "chakkar",
    "kiraya", "paise", "rupaye", "kharcha", "suraksha", "jaankari", "jankari", "samay", "waqt", "jagah", "chhoot",
    "dost", "doston", "parivar", "saath", "saathi", "insaan", "insan",
)
_HINGLISH_HINTS_SET = frozenset(_HINGLISH_HINTS)
_NEUTRAL_TOKENS = frozenset({"ok", "okay", "yes", "no", "hmm", "hm", "am", "pm", "k", "rs", "inr"})

_PURE_GREETING_RE = re.compile(
    r"^(?:hi+|hii+|hey+|helo+|hello+|namaste|namaskar|hola|yo|sup|"
    r"नमस्ते|नमस्कार|हैलो|हाय|"
    r"good\s*(?:morning|afternoon|evening)|how\s+are\s+you|"
    r"kya\s+haal(?:\s+hai)?|kaise\s+(?:ho|hain)|क्या\s+हाल(?:\s+है)?|कैसे\s+(?:हो|हैं))"
    r"(?:[\s,!?.:-]+(?:there|ji|sir|ma'?am|team|okghumo|good\s*(?:morning|afternoon|evening)|"
    r"how\s+are\s+you|kya\s+haal(?:\s+hai)?|kaise\s+(?:ho|hain)|क्या\s+हाल(?:\s+है)?|कैसे\s+(?:हो|हैं)|"
    r"kaun\s+bol\s+raha\s+hai|looking\s+for\s+some\s+weekend\s+plans))*\s*[!?.',\"-।]*$",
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
    "talk to a human",
    "speak to a human",
    "connect to human",
    "connect me to",
    "connect with",
    "transfer to",
    "human agent",
    "human staff",
    "human operator",
    "human team",
    "human support",
    "human handover",
    "real person",
    "live agent",
    "customer care",
    "talk to owner",
    "speak to owner",
    "talk with owner",
    "speak with owner",
    "owner callback",
    "talk to manager",
    "speak to manager",
    "talk to staff",
    "speak to staff",
    "talk to agent",
    "speak to agent",
    "manager se baat",
    "owner se baat",
    "team se baat",
    "staff se baat",
    "insaan se baat",
    "insan se baat",
    "agent se baat",
    "operator se baat",
    "kisi se baat",
    "baat karni",
    "baat karna",
    "baat karani",
    "baat karwao",
    "baat karao",
    "call back",
    "callback",
    "call me",
    "mujhe call",
    "corporate",
    "custom group",
    "custom package",
    "bulk booking",
    "इंसान से बात",
    "मैनेजर से बात",
    "ओनर से बात",
    "स्टाफ से बात",
    "कॉल बैक",
)


def is_human_handover_request(text: str) -> bool:
    t = text.lower().strip()
    if any(k in t for k in ("how can i contact", "dnc", "will you call")):
        return False
    if any(p in t for p in _HUMAN_HANDOVER_PATTERNS):
        return True
    if re.search(r"\b(?:insaan|insan)\b", t):
        return True
    if re.search(r"\b(?:talk|speak|connect|transfer)\b.*\b(?:owner|manager|staff|agent|human|person)\b", t):
        return True
    return False


def is_pure_greeting(text: str) -> bool:
    return bool(_PURE_GREETING_RE.match(text.strip()))


def is_language_neutral(text: str) -> bool:
    if re.search(r"[\u0900-\u097F]", text):
        return False
    tokens = set(re.findall(r"[a-z]+", text.lower()))
    if tokens & _HINGLISH_HINTS_SET:
        return False
    return not tokens or tokens <= _NEUTRAL_TOKENS


def detect_language(text: str, default_lang: str = "english") -> str:
    if re.search(r"[\u0900-\u097F]", text):
        return "hindi"
    tokens = set(re.findall(r"[a-z]+", text.lower()))
    if tokens & _HINGLISH_HINTS_SET:
        return "hinglish"
    if not tokens or tokens <= _NEUTRAL_TOKENS:
        return default_lang if default_lang in ("english", "hinglish", "hindi") else "english"
    return "english"


def extract_party_size(text: str) -> Optional[int]:
    m = re.search(
        r"\b(\d{1,2})\s*(?:people|persons|pax|seats|guests|friends|logon|log|members|jan|bande|bandon|jane|jano|sadasya|सीटें|लोग|लोगों|व्यक्ति)(?=\s|$|[.,!?])",
        text,
        re.I,
    )
    if m:
        return int(m.group(1))
    m2 = re.search(
        r"\b(?:for|group of|resize to|make it|make that|change to|change it to|reduce to|group size to|update to|seats to)\s*(\d{1,2})(?!\s*(?:rupees?|rs\.?|inr|km|m|kg|kilo|kilos|yrs?|years?|saal|months?|hours?|mins?))\b",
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
            or re.search(rf"\b{w}\s*(?:people|persons|pax|seats|guests|friends|log|logon|members|jan|bande|jane|adults?|kids?)\b", t_clean)
            or re.search(rf"\b(?:for|group of|party of|resize to|make it|change to|update to|seats to)\s+{w}\b", t_clean)
        ):
            return n
    hindi_nums = {
        "ek": 1, "do": 2, "teen": 3, "char": 4, "chaar": 4, "paanch": 5, "panch": 5,
        "chhe": 6, "che": 6, "chhah": 6, "saat": 7, "aath": 8, "nau": 9, "das": 10,
        "एक": 1, "दो": 2, "तीन": 3, "चार": 4, "पांच": 5, "पाँच": 5,
        "छह": 6, "सात": 7, "आठ": 8, "नौ": 9, "दस": 10,
    }
    for w, n in hindi_nums.items():
        if re.search(
            rf"(?:^|\s){re.escape(w)}\s+(?:log|logon|jan|jane|jano|bande|bandon|people|seats|guests|members|लोग|लोगों|सीटें|व्यक्ति)(?=\s|$|[.,!?])",
            t_clean,
        ):
            return n
        if w != "do" and t_bare == w:
            return n
    return None


def extract_weight(text: str) -> Optional[float]:
    m = re.search(r"\b(\d{2,3}(?:\.\d+)?)\s*(?:kgs?|kilos?|किलो)(?=\s|$|[.,!?])", text, re.I)
    if m:
        return float(m.group(1))
    m2 = re.search(r"\b(?:weight|vajan|wajan)\s*(?:is|hai|:)?\s*(\d{2,3}(?:\.\d+)?)\b", text, re.I)
    if m2:
        return float(m2.group(1))
    m3 = re.search(r"वजन\s*(\d{2,3}(?:\.\d+)?)", text)
    if m3:
        return float(m3.group(1))
    return None


def extract_age(text: str) -> Optional[int]:
    m = re.search(
        r"\b(?:(?:age|umr|umar)\s*(?:is|hai|:)?\s*(\d{1,2})|(\d{1,2})\s*(?:years?\s*old|yrs?|saal(?:\s*(?:ka|ki|ke|hai))?))\b",
        text,
        re.I,
    )
    if m:
        val = int(m.group(1) or m.group(2))
        return val if 1 <= val <= 99 else None
    m2 = re.search(r"(?:उम्र\s*(\d{1,2})|(\d{1,2})\s*साल)", text)
    if m2:
        val = int(m2.group(1) or m2.group(2))
        return val if 1 <= val <= 99 else None
    return None


def extract_destination(text: str, default_dest: Optional[str] = None) -> Optional[str]:
    t = text.lower()
    for alias, canonical in _DESTINATION_ALIASES:
        if re.search(rf"\b{re.escape(alias)}\b", t):
            return canonical
    if "ऋषिकेश" in t:
        return "Rishikesh"
    if "मसूरी" in t:
        return "Mussoorie"
    if "जयपुर" in t:
        return "Jaipur"
    if "टिहरी" in t:
        return "Tehri"
    if "कॉर्बेट" in t:
        return "Jim Corbett"
    if "गोवा" in t:
        return "Goa"
    if "मनाली" in t:
        return "Manali"
    if "माउंट आबू" in t:
        return "Mount Abu"
    if "बीर बिलिंग" in t:
        return "Bir Billing"
    return default_dest


def extract_budget_max(text: str) -> Optional[int]:
    m = re.search(r"\b(?:under|below|within|max|budget|upto|up to|ke andar|tak)\s*(?:rs\.?|inr|₹)?\s*(\d{3,5})\b", text, re.I)
    return int(m.group(1)) if m else None


def extract_response_depth(text: str) -> str:
    t = text.lower()
    if any(k in t for k in ("compare", "difference", "vs", "detail", "breakdown", "explain", "all options", "list all", "tulna", "samjhao", "vistar")):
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
    if re.search(r"\b147\s*(?:m|meters?|metres?)\b", t) or "corbett" in t or "कॉर्बेट" in t:
        return "ACT_CORBETT_BUNGEE"
    if "bungee" in t or "bungy" in t or "बंजी" in t or "बन्जी" in t:
        if "goa" in t or "गोवा" in t:
            return "ACT_GOA_BUNGEE"
        if "manali" in t or "मनाली" in t:
            return "ACT_MANALI_BUNGEE"
        if "mussoorie" in t or "मसूरी" in t:
            return "ACT_MUSSOORIE_BUNGEE"
        return "ACT_BUNGEE_83M"
    if "swing" in t or "स्विंग" in t:
        return "ACT_GIANT_SWING"
    if "zipline" in t or "जिपलाइन" in t:
        return "ACT_ZIPLINE_GANGA"
    if "paramotor" in t or "पैरामोटर" in t:
        return "ACT_PARAMOTORING"
    if "skydive" in t or "skydiving" in t or "mount abu" in t or "स्काईडाइव" in t:
        return "ACT_MOUNT_ABU_SKYDIVE"
    if "raft" in t or "राफ्टिंग" in t or "राफ्ट" in t:
        return "ACT_RAFTING_24KM" if ("drone" in t or "24" in t) else "ACT_RAFTING_16KM"
    if "paragliding" in t or "mussoorie" in t or "पैराग्लाइडिंग" in t or "मसूरी" in t:
        return "ACT_MUSSOORIE_PARAGLIDING"
    if "safari" in t or "leopard" in t or "ranthambore" in t or "सफारी" in t:
        return "ACT_JAIPUR_SAFARI"
    if "balloon" in t:
        return "ACT_JAIPUR_BALLOON"
    if "heritage" in t or "jaipur" in t or "जयपुर" in t:
        return "ACT_JAIPUR_HERITAGE"
    if "tehri" in t or "jet ski" in t or "flyboard" in t or "टिहरी" in t:
        return "ACT_TEHRI_WATERSPORTS"
    if "aarti" in t or "camp" in t or "cliff" in t or "आरती" in t:
        return "ACT_CLIFF_CAMP"
    return default_id


def extract_slot_id(text: str, activity_id: Optional[str]) -> Optional[str]:
    t = text.lower()
    if any(w in t for w in ("9:00", "9 am", "09:00", "9am", "9 baje", "nau baje", "9 बजे")):
        return "SLOT_RAFT_SUN_0900" if any(d in t for d in ("sun", "ravivar", "रविवार")) else "SLOT_RAFT_0900"
    if any(d in t for d in ("ravivar", "रविवार", "sunday")) and any(w in t for w in ("राफ्टिंग", "raft", "subah", "सुबह", "morning")):
        return "SLOT_RAFT_SUN_0900"
    if any(w in t for w in ("10:30", "10.30", "1030", "sadhe das", "saade das")):
        return "SLOT_RAFT_1030"
    if any(w in t for w in ("1:00", "1 pm", "13:00", "1pm", "1 baje", "ek baje", "1 बजे")):
        return "SLOT_RAFT_1300"
    if any(w in t for w in ("3:00", "3 pm", "15:00", "3pm", "3 baje", "teen baje", "3 बजे")):
        return "SLOT_RAFT_1500"
    if any(w in t for w in ("4:30", "4.30", "16:30", "sadhe char", "saade char")):
        return "SLOT_RAFT_1630"
    if activity_id == "ACT_BUNGEE_83M" or any(w in t for w in ("bungee", "bungy", "बंजी", "बन्जी", "11:30", "11.30")):
        return "SLOT_BUNGEE_1130"
    return None


def detect_medical_flags(text: str) -> List[str]:
    t = text.lower()
    flags: List[str] = []
    if "pregnan" in t or re.search(r"\bgarbh(?:vati)?\b", t) or "गर्भवती" in t or "गर्भावस्था" in t:
        flags.append("pregnancy")
    if "heart" in t or "cardiac" in t or re.search(r"\bdil\s+ki\b", t) or "हार्ट" in t or "दिल की" in t:
        flags.append("heart_condition")
    if "epilep" in t or re.search(r"\bmirgi\b", t) or "मिरगी" in t:
        flags.append("epilepsy")
    if "asthma" in t or re.search(r"\bdama\b", t) or "दमा" in t or "अस्थमा" in t:
        flags.append("asthma_severe")
    if "blood pressure" in t or "high bp" in t or "hypertension" in t or "bp high" in t or "बीपी" in t:
        flags.append("high_bp")
    if "surgery" in t or "operation" in t or "ऑपरेशन" in t or "सर्जरी" in t:
        flags.append("recent_major_surgery")
    if "knee" in t or re.search(r"\bghutne\b", t) or "घुटने" in t:
        flags.append("knee_injury")
    if "spinal" in t or "back surgery" in t or re.search(r"\b(?:reedh|kamar)\b", t) or "रीढ़" in t:
        flags.append("spinal_injury")
    if "vertigo" in t or "panic" in t or re.search(r"\bchakkar\b", t) or "चक्कर" in t:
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
    asks_rafting = bool(re.search(r"\b(?:raft(?:ing|s)?|kayak(?:ing)?|16\s*km|24\s*km)\b", t))
    asks_location_detail = any(k in t for k in ("pickup", "reporting", "station", "railway", "how far", "where is"))
    best_faq = None
    best_score = 0
    for faq in faqs:
        if faq.get("faq_id") == "FAQ_RISHIKESH_ALL_PARKS" and asks_location_detail:
            continue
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
        if asks_rafting and faq.get("faq_id") == "FAQ_RISHIKESH_ALL_PARKS" and "raft" not in faq_blob and "kayak" not in faq_blob:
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
