import math
import re
from dataclasses import dataclass
from functools import lru_cache
from typing import Any, Dict, List, Optional, Tuple


@dataclass(frozen=True)
class KBChunk:
    chunk_id: str
    category: str
    title: str
    activity_id: Optional[str]
    destination: Optional[str]
    keywords: tuple[str, ...]
    content: str


@dataclass(frozen=True)
class CatalogItem:
    activity_id: str
    destination: str
    name: str
    price_inr: int
    original_price_inr: Optional[int]
    min_age: int
    max_age: int
    min_weight_kg: int
    max_weight_kg: int
    category: str
    highlights: str


VERIFIED_CATALOG: tuple[CatalogItem, ...] = (
    # --- Rishikesh ---
    CatalogItem("ACT_RAFTING_16KM", "Rishikesh", "16 KM - River Rafting (Shivpuri to NIM Beach)", 1000, None, 14, 55, 40, 100, "rafting", "Grade III/III+ rapids, safety kayaker, helmet, life jacket, transport (With Video INR 1,250)."),
    CatalogItem("ACT_RAFTING_24KM", "Rishikesh", "16KM - Dronecraft River Rafting", 1590, None, 14, 55, 40, 100, "rafting", "Drone + DSLR cinematic video & edited reel, wetsuits, lounge lockers & safety kayak (24 KM Rafting INR 1,500)."),
    CatalogItem("ACT_BUNGEE_83M", "Rishikesh", "83 Meters OG Bungee (Jumpin Heights)", 4300, 4500, 12, 55, 40, 110, "bungee", "Fixed-platform canyon leap in Mohan Chatti with jump video & free Tapovan office pickup/drop."),
    CatalogItem("ACT_BUNGEE_117M", "Rishikesh", "Extreme Highest Bungee - 117M (With Video)", 4600, 5000, 14, 65, 45, 110, "bungee", "117m Himalayan canyon jump in Shivpuri with free DSLR video & Tapovan pickup/drop (Without Video INR 4,200)."),
    CatalogItem("ACT_MAA_GANGA_219M", "Rishikesh", "Maa Ganga Bungee 219M (With Free Video)", 5800, 6000, 12, 55, 45, 100, "bungee", "India's highest 219m canyon bungy jump at Devprayag with full DSLR video & 9 AM Tapovan pickup (Rooftop INR 7,000)."),
    CatalogItem("ACT_SPLASH_109M", "Rishikesh", "Splash Bungee (109M)", 3500, None, 12, 55, 45, 110, "bungee", "109m Splash Bungy with water-touch option and Tapovan pickup/drop."),
    CatalogItem("ACT_GIANT_SWING", "Rishikesh", "Himalayan Giant Swing - 113M (With Video)", 1700, 2000, 14, 65, 35, 115, "swing", "113m Giant Swing in Shivpuri with free video; safe alternative for 35-39 kg guests."),
    CatalogItem("ACT_THRILL_FACTORY_54M", "Rishikesh", "Freestyle Bungee Jump (54M)", 2000, None, 12, 45, 40, 100, "bungee", "54m freestyle bungee jump at Thrill Factory Rishikesh."),
    CatalogItem("ACT_ZIPLINE_GANGA", "Rishikesh", "Zipline over Ganga (800M)", 1900, None, 10, 70, 30, 100, "zipline", "800m high-speed zipline crossing over the Ganga river."),
    CatalogItem("ACT_PARAMOTORING", "Rishikesh", "Paramotoring - Mini Kitty Hawk (5-7 Mins)", 2799, None, 5, 75, 20, 130, "air", "Powered paramotoring flight with pilot; supports up to 130 kg."),
    CatalogItem("ACT_HAP_PARK", "Rishikesh", "Roller Coaster Zipline, Go-Kart & Paintball", 800, None, 4, 65, 20, 120, "park", "Family adventure park combo: roller coaster zipline, go-karting, and paintball."),
    CatalogItem("ACT_CLIFF_CAMP", "Rishikesh", "Front Row Seats at Ganga Aarti (Triveni Ghat)", 500, None, 1, 99, 10, 150, "gentle", "Reserved front-row Ganga Aarti seating at Triveni Ghat; gentle all-ages experience."),
    # --- Mussoorie ---
    CatalogItem("ACT_MUSSOORIE_PARAGLIDING", "Mussoorie", "Paragliding (Short Fly 1-3m / High Fly 5-15m)", 1500, None, 12, 60, 35, 95, "paragliding", "Tandem Skywing paragliding in Mussoorie (Short Fly INR 1,500; High Fly up to INR 3,500)."),
    CatalogItem("ACT_MUSSOORIE_BUNGEE", "Mussoorie", "Bungee Jump (60 Meter) & HighFly Park", 3000, None, 12, 55, 40, 105, "bungee", "60m canyon bungee jump and HighFly Adventure Park in Mussoorie/Kanatal."),
    # --- Jaipur ---
    CatalogItem("ACT_JAIPUR_HERITAGE", "Jaipur", "Private Full-Day Jaipur Heritage Tour", 3000, None, 1, 99, 10, 150, "gentle", "Private full-day Jaipur forts & heritage tour; gentle all-ages sightseeing."),
    CatalogItem("ACT_JAIPUR_SAFARI", "Jaipur", "Jhalana Leopard Safari & Ranthambore Gypsy", 1500, None, 5, 75, 10, 140, "safari", "4x4 Gypsy wildlife & leopard safari in Jhalana / Ranthambore (Ranthambore INR 1,700-2,500)."),
    CatalogItem("ACT_JAIPUR_BALLOON", "Jaipur", "Hot Air Balloon Flight - Jaipur", 17000, None, 5, 70, 20, 130, "air", "Sunrise hot air balloon flight over Jaipur forts & palaces."),
    # --- Tehri ---
    CatalogItem("ACT_TEHRI_WATERSPORTS", "Tehri", "Silver Combo: Jet Ski + Speed Boat + Banana Ride", 1600, None, 10, 60, 25, 120, "water", "Tehri Lake water sports combo with life jacket included (Jet Ski from INR 500; Flyboard INR 3,500; Paragliding INR 4,000)."),
    # --- Jim Corbett ---
    CatalogItem("ACT_CORBETT_BUNGEE", "Jim Corbett", "Bungy Jump - 147M (With Video)", 5800, None, 14, 65, 45, 110, "bungee", "147m bungy jump in Jim Corbett with video included (also 104m Rooftop Bungee & 127m Giant Swing from INR 1,600)."),
    # --- Goa ---
    CatalogItem("ACT_GOA_BUNGEE", "Goa", "Bungy Jumping - 61M Goa & Mayem Lake 60M", 3250, None, 12, 55, 35, 110, "bungee", "Indya Bungy 61m (INR 3,250) and Jumpin Heights Mayem Lake 60m Bungy (INR 4,500)."),
    # --- Manali ---
    CatalogItem("ACT_MANALI_BUNGEE", "Manali", "Normal / Freestyle Bungee - 65 Meter", 3500, None, 14, 65, 35, 120, "bungee", "65m Freestyle Bungee (INR 3,500) & 65m Tandem/Couple Bungee (INR 6,000) with DSLR video."),
    # --- Mount Abu ---
    CatalogItem("ACT_MOUNT_ABU_SKYDIVE", "Mount Abu", "Tandem Skydive + Handcam Video (~10,000 ft)", 35399, None, 12, 70, 35, 113, "air", "Skydive India ~10,000 ft tandem skydive with handcam video (Outside Cameraman INR 47,199)."),
)


VERIFIED_KB: tuple[KBChunk, ...] = (
    KBChunk(
        chunk_id="KB_COMPANY",
        category="company",
        title="About OkGhumo & Bucketlistt Multi-Destination Platform",
        activity_id=None,
        destination=None,
        keywords=("okghumo", "bucketlistt", "company", "about", "who", "destinations", "locations", "cities", "offer", "activities", "252"),
        content=(
            "OkGhumo is the 24x7 AI Adventure Concierge powered by Bucketlistt across 9 destinations and 252 verified experiences: "
            "Rishikesh (160 activities, from INR 500), Mussoorie (34, from INR 300), Jaipur (32, from INR 250), "
            "Tehri (12, from INR 300), Jim Corbett (6, from INR 1,600), Goa (3, from INR 3,250), "
            "Manali (2, from INR 3,500), Mount Abu (2, from INR 35,399), and Bir Billing (Coming Soon)."
        ),
    ),
    KBChunk(
        chunk_id="KB_RAFTING",
        category="activity_package",
        title="Rishikesh River Rafting Packages (12km, 16km, Dronecraft, 24km)",
        activity_id="ACT_RAFTING_16KM",
        destination="Rishikesh",
        keywords=(
            "rafting", "raft", "shivpuri", "nim", "16km", "12km", "24km", "dronecraft", "river", "ganga",
            "price", "cost", "included", "inclusions", "exclusions", "package", "video", "distance",
            "stretch", "duration", "long", "hours", "swim", "swimming", "non-swimmer", "wear", "clothes",
            "footwear", "sandal", "towel", "किराया", "राफ्टिंग", "excluded", "swimwear", "kapde", "pehen", "kitni", "der", "chalti", "july", "august", "september", "monsoon",
        ),
        content=(
            "Rishikesh River Rafting options: 12km Rafting INR 600/person; 16km Shivpuri to NIM Beach Rafting INR 1,000/person (INR 1,250 with video); "
            "16km Dronecraft Rafting (drone + DSLR reel, wetsuits, lounge lockers) INR 1,590/person; 24km Rafting INR 1,500/person. "
            "Duration: ~2 to 3 hours for the 16km stretch. Swimming is NOT required — imported life jackets, helmets, paddles, certified river guide, safety kayaker, and pickup transport are included. "
            "Wear quick-dry clothes and strapped sandals/water shoes; bring a towel and dry change of clothes. Exclusions: personal swimwear & towels. "
            "Limits: ages 14-55 yrs, weight 40-100 kg, max 6 per raft. Saturday slots: 09:00 AM, 10:30 AM, 01:00 PM, 03:00 PM, 04:30 PM; Sunday: 09:00 AM. Note: Ganga rafting is MONSOON_CLOSED July-September."
        ),
    ),
    KBChunk(
        chunk_id="KB_BUNGEE_RISHIKESH",
        category="activity_package",
        title="Rishikesh Bungee Jumping Heights (54m, 83m OG, 109m Splash, 117m, 219m Maa Ganga)",
        activity_id="ACT_BUNGEE_83M",
        destination="Rishikesh",
        keywords=("bungee", "bungy", "83m", "117m", "219m", "109m", "54m", "jumpin", "heights", "himalayan", "maa ganga", "splash", "freestyle", "price", "weight", "kg", "compare"),
        content=(
            "Rishikesh Bungee lineup: "
            "1) 54m Freestyle Bungee (INR 2,000, 12-45 yrs, 40-100 kg); "
            "2) 83m OG Bungee by Jumpin Heights Mohan Chatti (INR 4,300, was INR 4,500; video & Tapovan pickup included; strict 40-110 kg, 12-55 yrs, Sat 11:30 AM); "
            "3) 109m Splash Bungee (INR 3,500, 45-110 kg, 12-55 yrs); "
            "4) 117m Himalayan Bungee Shivpuri (INR 4,600 with DSLR video / INR 4,200 without; 45-110 kg, 14-65 yrs, Tapovan pickup included); "
            "5) 219m Maa Ganga Bungee Devprayag (INR 5,800 with DSLR video & 9 AM Tapovan pickup, Rooftop INR 7,000; 45-100 kg, 12-55 yrs)."
        ),
    ),
    KBChunk(
        chunk_id="KB_SWING_ZIPLINE_AIR",
        category="activity_package",
        title="Giant Swing 113m, 800m Ganga Zipline, Paramotoring & HAP Park",
        activity_id="ACT_GIANT_SWING",
        destination="Rishikesh",
        keywords=("swing", "giant", "113m", "zipline", "800m", "paramotoring", "park", "go-kart", "paintball", "alternative", "underweight", "35kg", "price"),
        content=(
            "Other Rishikesh thrills: Himalayan Giant Swing 113m costs INR 1,700 (with video, 35-115 kg, 14-65 yrs — ideal safe alternative for 35-39 kg guests under 83m bungee's 40 kg minimum). "
            "Zipline over Ganga 800m costs INR 1,900 (10+ yrs, up to 100 kg). "
            "Paramotoring Mini Kitty Hawk costs INR 2,799 (5-7 mins, 5+ yrs, up to 130 kg). "
            "Roller Coaster Zipline, Go-Kart & Paintball Park costs INR 800 (4-65 yrs, up to 120 kg)."
        ),
    ),
    KBChunk(
        chunk_id="KB_GENTLE_EXPERIENCES",
        category="activity_package",
        title="Gentle & Family Experiences (Triveni Ghat Ganga Aarti & Jaipur Heritage)",
        activity_id="ACT_CLIFF_CAMP",
        destination="Rishikesh",
        keywords=("aarti", "ganga aarti", "triveni", "gentle", "family", "heritage", "seniors", "kids", "pregnant", "medical", "camp"),
        content=(
            "Gentle all-ages experiences: Front Row Seats at Ganga Aarti (Triveni Ghat, Rishikesh) costs INR 500 (no weight limit, all ages). "
            "Private Full-Day Jaipur Heritage Tour costs INR 3,000 (all ages, private vehicle). "
            "Recommended for families, seniors, or guests advised against high-adrenaline jumps."
        ),
    ),
    KBChunk(
        chunk_id="KB_OTHER_DESTINATIONS",
        category="destinations",
        title="Mussoorie, Jaipur, Tehri, Jim Corbett, Goa, Manali, Mount Abu & Bir Billing",
        activity_id=None,
        destination=None,
        keywords=("mussoorie", "kanatal", "jaipur", "ranthambore", "jhalana", "tehri", "lake", "corbett", "jim corbett", "goa", "mayem", "manali", "mount abu", "skydive", "skydiving", "bir billing", "paragliding", "balloon", "safari", "flyboard", "jet ski"),
        content=(
            "Multi-city Bucketlistt experiences: "
            "Mussoorie: Paragliding INR 1,500 (Short Fly) to INR 3,500 (High Fly, 35-95 kg), 60m Bungee & HighFly Park INR 3,000 (40-105 kg). "
            "Jaipur: Heritage Tour INR 3,000, Jhalana Leopard Safari INR 1,500, Ranthambore INR 1,700-2,500, Sunrise Hot Air Balloon INR 17,000. "
            "Tehri Lake: Jet Ski from INR 500, Silver Combo (Jet Ski + Speed Boat + Banana Ride) INR 1,600, Flyboard INR 3,500, Paragliding INR 4,000. "
            "Jim Corbett: 147m Bungy Jump INR 5,800 (45-110 kg, video incl.), 104m Rooftop Bungee & 127m Giant Swing from INR 1,600. "
            "Goa: Indya Bungy 61m INR 3,250 (35-110 kg), Jumpin Heights Mayem Lake 60m INR 4,500. "
            "Manali: 65m Freestyle Bungee INR 3,500 (35-120 kg), Tandem/Couple Bungee INR 6,000. "
            "Mount Abu: Tandem Skydive ~10,000 ft with Handcam INR 35,399 (Outside Cameraman INR 47,199, 12+ yrs, max 113 kg). "
            "Bir Billing: Coming Soon for Kangra Valley cross-country paragliding (live paragliding available now in Mussoorie & Tehri)."
        ),
    ),
    KBChunk(
        chunk_id="KB_BOOKING",
        category="booking_procedure",
        title="Booking Procedure, 15-Minute Holds & 10% Deposit",
        activity_id=None,
        destination=None,
        keywords=("book", "booking", "hold", "reserve", "confirm", "deposit", "10%", "90%", "upfront", "full", "free", "paid", "payment", "pay", "procedure", "how", "group", "discount", "student", "resize", "expire", "expires", "release"),
        content=(
            "Booking flow: 1) Check live slot availability for your group size and date/time. "
            "2) Complete safety screening (age, weight, medical flags). "
            "3) Our backend places a zero-payment temporary 15-minute hold—this reserves seats while your group coordinates, and is NOT a confirmed booking until finalized. When a temporary hold expires after 15 minutes, seats are automatically released with zero penalty. "
            "4) Pay just 10% upfront online to confirm and pay the remaining 90% at the activity desk. Standard prices apply (INR 1,000 rafting, INR 4,300 83m bungee); groups of 8+ can request custom WhatsApp group discounts (+91 85118 38237) — no separate student discount is listed."
        ),
    ),
    KBChunk(
        chunk_id="KB_SAFETY",
        category="safety",
        title="Safety Rules, Weight/Age Limits & Medical Screening",
        activity_id=None,
        destination=None,
        keywords=("safety", "safe", "pregnant", "pregnancy", "heart", "bp", "epilepsy", "asthma", "spinal", "weight", "age", "underweight", "guardian", "medical", "limit"),
        content=(
            "Safety rules are enforced server-side: Rafting requires age 14-55 and weight 40-100 kg (35-120 kg on legacy boats). "
            "83m OG Bungee requires strict 40-110 kg (12-55 yrs); 117m & 147m require 45-110 kg; 219m Maa Ganga requires 45-100 kg; "
            "Goa 61m & Manali 65m allow 35 kg+. Guests under 18 require a parent/guardian. "
            "Heart conditions, epilepsy, high BP, or spinal injuries are blocked for high-adrenaline activities. "
            "Pregnancy disclosures are NEVER auto-approved; they escalate to the operator for personal review and gentle alternatives like Ganga Aarti (INR 500)."
        ),
    ),
    KBChunk(
        chunk_id="KB_LOCATION",
        category="location_pickup",
        title="Location, Directions & Free Tapovan Pickup",
        activity_id=None,
        destination="Rishikesh",
        keywords=("location", "where", "address", "reach", "directions", "pickup", "drop", "transport", "tapovan", "shivpuri", "mohan chatti", "devprayag", "reporting", "arrive", "early", "start", "end", "station", "railway", "far", "minute", "pehle", "pahunchna"),
        content=(
            "Reporting hub: Tapovan / Shivpuri reporting point, Rishikesh (~15 mins from Rishikesh railway station / Lakshman Jhula); 16km rafting starts at Shivpuri and ends at NIM Beach. "
            "Arrive 30 minutes before slot time for gear fitting and briefing. "
            "Free Tapovan office pickup & drop is included on 83m Jumpin Heights, 117m Himalayan Bungee, 109m Splash Bungee, and 219m Maa Ganga Bungee (9 AM batch)."
        ),
    ),
    KBChunk(
        chunk_id="KB_CANCELLATION",
        category="cancellation_policy",
        title="Cancellation, Monsoon Closure, Weather & Refund Policy",
        activity_id=None,
        destination=None,
        keywords=("cancel", "cancellation", "refund", "weather", "rain", "monsoon", "water", "reschedule", "policy", "24h"),
        content=(
            "Standard bookings enjoy 100% refund if cancelled 24+ hours prior to the slot. "
            "Ganga rafting is MONSOON_CLOSED July-September. If a slot is cancelled due to weather or high river water, "
            "the operator runs whole-group rescheduling to later open slots; groups that cannot fit are flagged for an owner call/refund. "
            "Temporary 15-minute holds expire automatically with zero penalty."
        ),
    ),
    KBChunk(
        chunk_id="KB_CONTACT",
        category="contact",
        title="24x7 Contact, WhatsApp & Human Operator Support",
        activity_id=None,
        destination=None,
        keywords=("contact", "phone", "call", "human", "operator", "owner", "support", "help", "whatsapp", "dnc"),
        content=(
            "You can chat 24x7 here, use voice mode, connect on WhatsApp (+91 85118 38237), or request a human operator callback anytime. "
            "Guests with Do-Not-Call (DNC) enabled are contacted only via chat/WhatsApp, never outbound phone calls."
        ),
    ),
)

_SYNONYMS: Dict[str, tuple[str, ...]] = {
    "bungy": ("bungee", "jump"),
    "bungee": ("bungy", "jump"),
    "fly": ("paragliding", "paramotoring", "skydive"),
    "flying": ("paragliding", "paramotoring", "skydive", "balloon"),
    "paragliding": ("fly", "mussoorie", "tehri", "bir"),
    "skydive": ("skydiving", "mount abu", "10000"),
    "skydiving": ("skydive", "mount abu"),
    "cheap": ("budget", "affordable", "under", "500", "800", "1000"),
    "cheapest": ("budget", "affordable", "500", "600", "800"),
    "budget": ("cheap", "affordable", "under"),
    "kids": ("family", "gentle", "children", "park", "aarti"),
    "family": ("kids", "gentle", "aarti", "heritage", "park"),
    "pregnant": ("pregnancy", "medical", "gentle", "aarti"),
    "pregnancy": ("pregnant", "medical", "gentle", "aarti"),
    "couple": ("tandem", "manali", "goa", "swing"),
    "tandem": ("couple", "manali", "goa", "skydive", "paragliding"),
    "water": ("rafting", "tehri", "jet ski", "flyboard"),
    "pickup": ("transport", "tapovan", "location"),
    "video": ("dslr", "drone", "handcam", "included"),
    "kitna": ("price", "cost", "inr"),
    "paise": ("price", "cost", "inr"),
    "kahan": ("location", "where", "destinations"),
    "suraksha": ("safety", "weight", "age"),
}

_STOPWORDS = frozenset({
    "a", "an", "the", "is", "are", "was", "were", "do", "does", "did", "can", "could",
    "would", "should", "in", "on", "at", "for", "to", "of", "and", "or", "with", "me",
    "my", "we", "you", "i", "it", "that", "this", "what", "which", "how", "much", "there",
})


@lru_cache(maxsize=256)
def _tokenize(text: str) -> frozenset[str]:
    raw = re.findall(r"[a-z0-9]+", text.lower())
    return frozenset(t for t in raw if t not in _STOPWORDS)


def _expand_tokens(tokens: frozenset[str]) -> set[str]:
    expanded = set(tokens)
    for t in tokens:
        if t in _SYNONYMS:
            expanded.update(_SYNONYMS[t])
    return expanded


def search_catalog(
    *,
    destination: Optional[str] = None,
    category: Optional[str] = None,
    max_price: Optional[int] = None,
    weight_kg: Optional[float] = None,
    age: Optional[int] = None,
    query: Optional[str] = None,
) -> List[CatalogItem]:
    """Deterministic multi-constraint filter over VERIFIED_CATALOG."""
    q_tokens = _expand_tokens(_tokenize(query)) if query else set()
    results: List[Tuple[int, CatalogItem]] = []

    for item in VERIFIED_CATALOG:
        if destination and item.destination.lower() != destination.lower():
            continue
        if category and item.category.lower() != category.lower():
            continue
        if max_price is not None and item.price_inr > max_price:
            continue
        if weight_kg is not None and not (item.min_weight_kg <= weight_kg <= item.max_weight_kg):
            continue
        if age is not None and not (item.min_age <= age <= item.max_age):
            continue

        score = 1
        if q_tokens:
            item_tokens = _tokenize(f"{item.name} {item.destination} {item.category} {item.highlights}")
            score += len(q_tokens & item_tokens) * 2
        results.append((score, item))

    results.sort(key=lambda x: (-x[0], x[1].price_inr))
    return [item for _, item in results]


def retrieve_kb_chunks(
    query: str,
    *,
    active_activity_id: Optional[str] = None,
    active_destination: Optional[str] = None,
    approved_faqs: Optional[List[Dict[str, Any]]] = None,
    top_k: int = 3,
) -> List[Dict[str, str]]:
    """Hybrid BM25-style + synonym-expanded RAG retrieval over VERIFIED_KB & approved FAQs."""
    q_lower = query.lower()
    raw_tokens = _tokenize(query)
    q_tokens = _expand_tokens(raw_tokens)

    # Compute document frequencies across VERIFIED_KB for BM25-like IDF weighting
    num_docs = max(len(VERIFIED_KB), 1)
    doc_token_sets = [
        _tokenize(f"{c.title} {c.content} {' '.join(c.keywords)} {c.destination or ''}")
        for c in VERIFIED_KB
    ]

    def _idf(tok: str) -> float:
        df = sum(1 for d in doc_token_sets if tok in d)
        return math.log(1.0 + (num_docs - df + 0.5) / (df + 0.5))

    scored: List[Tuple[float, Dict[str, str]]] = []

    for chunk, d_tokens in zip(VERIFIED_KB, doc_token_sets):
        score = 0.0
        for kw in chunk.keywords:
            if kw in q_lower:
                score += 3.0
        for tok in q_tokens & d_tokens:
            score += 1.5 * _idf(tok)
        title_tokens = _tokenize(chunk.title)
        score += len(q_tokens & title_tokens) * 2.0
        if active_activity_id and chunk.activity_id == active_activity_id:
            score += 2.0
        if active_destination and chunk.destination and chunk.destination.lower() == active_destination.lower():
            score += 2.5
        if score > 0.5:
            scored.append((
                score,
                {"id": chunk.chunk_id, "title": chunk.title, "category": chunk.category, "content": chunk.content},
            ))

    for faq in approved_faqs or []:
        score = 0.0
        for kw in faq.get("keywords", []):
            if kw.lower() in q_lower:
                score += 4.0
        faq_tokens = _tokenize(f"{faq.get('question', '')} {faq.get('answer', '')}")
        score += len(q_tokens & faq_tokens) * 2.0
        if score >= 2.0:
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
