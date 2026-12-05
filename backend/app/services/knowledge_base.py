import re
from dataclasses import dataclass
from functools import lru_cache
from typing import Any, Dict, List, Optional


@dataclass(frozen=True)
class KBChunk:
    chunk_id: str
    category: str
    title: str
    activity_id: Optional[str]
    keywords: tuple[str, ...]
    content: str


VERIFIED_KB: tuple[KBChunk, ...] = (
    KBChunk(
        chunk_id="KB_COMPANY",
        category="company",
        title="About OkGhumo & Ganga Rapids Adventure Co.",
        activity_id=None,
        keywords=("okghumo", "company", "about", "who", "rishikesh", "operator", "ganga", "rapids", "adventures", "offer", "activities"),
        content=(
            "OkGhumo is the AI Adventure Concierge for Ganga Rapids Adventure Co. in Rishikesh, Uttarakhand. "
            "Verified adventure activities: 16km Shivpuri River Rafting (INR 1,500/person), "
            "83m Jumpin Heights Bungee (INR 3,700/person), Giant Swing (INR 3,500/person), "
            "and Riverside Cliff & Camp Experience (INR 1,200/person)."
        ),
    ),
    KBChunk(
        chunk_id="KB_RAFTING",
        category="activity_package",
        title="16km Shivpuri River Rafting Package",
        activity_id="ACT_RAFTING_16KM",
        keywords=("rafting", "raft", "shivpuri", "16km", "river", "price", "cost", "included", "inclusions", "exclusions", "duration", "package"),
        content=(
            "16km Shivpuri River Rafting costs INR 1,500 per person (approx. 2.5–3 hours on river). "
            "Inclusions: certified river guide, life jacket, helmet, paddle, and a shared guide dry bag for small essentials. "
            "Exclusions: personal swimwear, towels, GoPro/camera rentals (unless confirmed by operator), and personal transport beyond pickup point. "
            "Saturday slots: 09:00 AM, 10:30 AM, 01:00 PM, 03:00 PM, 04:30 PM; Sunday: 09:00 AM."
        ),
    ),
    KBChunk(
        chunk_id="KB_BUNGEE",
        category="activity_package",
        title="83m Jumpin Heights Bungee Package",
        activity_id="ACT_BUNGEE_83M",
        keywords=("bungee", "83m", "jump", "jumpin", "price", "cost", "included", "inclusions", "weight", "kg", "package"),
        content=(
            "83m Jumpin Heights Bungee costs INR 3,700 per person (Sat 11:30 AM slot). "
            "Inclusions: international-standard harness, certified jump master briefing, and safety gear. "
            "Exclusions: jump video/photos and personal transport. "
            "Strict safety limits: weight 40–110 kg, age 14–50 years (guardian required under 18)."
        ),
    ),
    KBChunk(
        chunk_id="KB_SWING",
        category="activity_package",
        title="Giant Swing Package",
        activity_id="ACT_GIANT_SWING",
        keywords=("swing", "giant", "price", "cost", "included", "alternative", "weight", "package"),
        content=(
            "Giant Swing costs INR 3,500 per person and can be done solo or tandem. "
            "Weight limit: 35–115 kg, age 14–55 years (guardian required under 18). "
            "Recommended safe alternative for guests under 40 kg who cannot do 83m Bungee."
        ),
    ),
    KBChunk(
        chunk_id="KB_CAMP",
        category="activity_package",
        title="Riverside Cliff & Camp Experience",
        activity_id="ACT_CLIFF_CAMP",
        keywords=("camp", "cliff", "riverside", "bonfire", "gentle", "family", "price", "cost", "included", "package"),
        content=(
            "Riverside Cliff & Camp Experience costs INR 1,200 per person. "
            "Inclusions: riverside camp access, bonfire, and guided nature walk. "
            "Suitable for ages 8–70 (20–130 kg). Gentle alternative for guests preferring non-water/non-jump activities."
        ),
    ),
    KBChunk(
        chunk_id="KB_BOOKING",
        category="booking_procedure",
        title="Booking Procedure & Temporary Holds",
        activity_id=None,
        keywords=("book", "booking", "hold", "reserve", "confirm", "payment", "pay", "procedure", "how", "group", "resize"),
        content=(
            "Booking flow: 1) Check live slot availability for your group size and date/time. "
            "2) Complete quick safety screening (age, weight, medical flags). "
            "3) Backend places a temporary 15-minute hold—this reserves seats while you finalize, and is NOT a confirmed booking until confirmed. "
            "Groups can resize active holds if contiguous seats are available."
        ),
    ),
    KBChunk(
        chunk_id="KB_SAFETY",
        category="safety",
        title="Safety Rules & Medical Screening",
        activity_id=None,
        keywords=("safety", "safe", "pregnant", "pregnancy", "heart", "bp", "epilepsy", "asthma", "weight", "age", "underweight", "guardian", "medical"),
        content=(
            "Safety rules are enforced server-side: Rafting requires age 14–60 and weight 35–120 kg; "
            "83m Bungee requires age 14–50 and strict 40–110 kg weight. Guests under 18 require a parent/guardian. "
            "Heart conditions, epilepsy, high BP, or spinal injuries are blocked for high-adrenaline activities. "
            "Pregnancy disclosures are NEVER auto-approved; they escalate to the operator for personal review and gentle alternatives."
        ),
    ),
    KBChunk(
        chunk_id="KB_LOCATION",
        category="location_pickup",
        title="Location, Directions & Pickup",
        activity_id=None,
        keywords=("location", "where", "address", "reach", "directions", "pickup", "transport", "tapovan", "shivpuri", "reporting", "arrive", "early"),
        content=(
            "Reporting hub: Tapovan / Shivpuri reporting point, Rishikesh, Uttarakhand. "
            "Guests should arrive 30 minutes before their slot time for gear fitting and safety briefing. "
            "Tapovan is ~15 minutes from Rishikesh railway station / Lakshman Jhula."
        ),
    ),
    KBChunk(
        chunk_id="KB_CANCELLATION",
        category="cancellation_policy",
        title="Cancellation, Weather & Refund Policy",
        activity_id=None,
        keywords=("cancel", "cancellation", "refund", "weather", "rain", "water", "reschedule", "policy"),
        content=(
            "If a slot is cancelled due to weather or high river water, the operator runs whole-group rescheduling to later open slots. "
            "Any group that cannot fit into a remaining slot is flagged for a direct owner call to arrange manual rescheduling or refund. "
            "Temporary holds expire automatically after 15 minutes with no penalty."
        ),
    ),
    KBChunk(
        chunk_id="KB_CONTACT",
        category="contact",
        title="Contact & Human Operator Support",
        activity_id=None,
        keywords=("contact", "phone", "call", "human", "operator", "owner", "support", "help", "whatsapp"),
        content=(
            "You can chat 24x7 here, use voice mode, or request a human operator callback anytime. "
            "Guests with Do-Not-Call (DNC) enabled are contacted only via chat/WhatsApp, never outbound phone calls."
        ),
    ),
)


@lru_cache(maxsize=128)
def _tokenize(text: str) -> frozenset[str]:
    return frozenset(re.findall(r"[a-z0-9]+", text.lower()))


def retrieve_kb_chunks(
    query: str,
    *,
    active_activity_id: Optional[str] = None,
    approved_faqs: Optional[List[Dict[str, Any]]] = None,
    top_k: int = 3,
) -> List[Dict[str, str]]:
    """Lightweight RAG retrieval returning only the top_k most relevant verified KB chunks."""
    q_tokens = _tokenize(query)
    scored: List[tuple[int, Dict[str, str]]] = []

    for chunk in VERIFIED_KB:
        score = 0
        for kw in chunk.keywords:
            if kw in query.lower():
                score += 3
        title_tokens = _tokenize(chunk.title)
        score += len(q_tokens & title_tokens) * 2
        if active_activity_id and chunk.activity_id == active_activity_id:
            score += 2
        if score > 0:
            scored.append((
                score,
                {"id": chunk.chunk_id, "title": chunk.title, "category": chunk.category, "content": chunk.content},
            ))

    for faq in approved_faqs or []:
        score = 0
        for kw in faq.get("keywords", []):
            if kw.lower() in query.lower():
                score += 4
        faq_tokens = _tokenize(faq.get("question", ""))
        score += len(q_tokens & faq_tokens) * 2
        if score >= 2:
            scored.append((
                score,
                {
                    "id": faq.get("faq_id", "FAQ"),
                    "title": faq.get("question", "Approved FAQ"),
                    "category": "approved_faq",
                    "content": faq.get("answer", ""),
                },
            ))

    scored.sort(key=lambda x: x[0], reverse=True)
    return [item for _, item in scored[:top_k]]
