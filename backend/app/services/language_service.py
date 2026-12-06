import re
from typing import Any, Dict, List, Optional

from app.orchestrator.guardrails import collapse_stt_stutter, detect_language, is_language_neutral

# Centralized, extensible language matrix.
# Only languages verified end-to-end (STT locale + grounded AI + TTS locale) are marked "supported".
LANGUAGE_REGISTRY: Dict[str, Dict[str, Any]] = {
    "auto": {
        "id": "auto",
        "display_name": "Auto Detect",
        "bcp47": "en-IN",
        "stt_locale": "multi",
        "tts_locale": "en-IN",
        "cartesia_lang": "en",
        "preferred_voice": "Oki Multilingual (Auto)",
        "script": "Mixed",
        "transliteration": "preserve_code_switch",
        "fallback": "hinglish",
        "status": "supported",
    },
    "hinglish": {
        "id": "hinglish",
        "display_name": "Hinglish",
        "bcp47": "en-IN",
        "stt_locale": "en-IN",
        "tts_locale": "en-IN",
        "cartesia_lang": "en",
        "preferred_voice": "Indian English / Mixed (en-IN)",
        "script": "Latin + Devanagari",
        "transliteration": "roman_and_devanagari",
        "fallback": "english",
        "status": "supported",
    },
    "english": {
        "id": "english",
        "display_name": "English",
        "bcp47": "en-IN",
        "stt_locale": "en-IN",
        "tts_locale": "en-US",
        "cartesia_lang": "en",
        "preferred_voice": "English (en-US / en-IN)",
        "script": "Latin",
        "transliteration": "none",
        "fallback": "english",
        "status": "supported",
    },
    "hindi": {
        "id": "hindi",
        "display_name": "Hindi (हिन्दी)",
        "bcp47": "hi-IN",
        "stt_locale": "hi-IN",
        "tts_locale": "hi-IN",
        "cartesia_lang": "hi",
        "preferred_voice": "Hindi (hi-IN)",
        "script": "Devanagari",
        "transliteration": "preserve_devanagari_and_tech_terms",
        "fallback": "hinglish",
        "status": "supported",
    },
}

_UNAVAILABLE_LANGUAGES = [
    ("marathi", "Marathi", "mr-IN", "Devanagari"),
    ("gujarati", "Gujarati", "gu-IN", "Gujarati"),
    ("bengali", "Bengali", "bn-IN", "Bengali"),
    ("tamil", "Tamil", "ta-IN", "Tamil"),
    ("telugu", "Telugu", "te-IN", "Telugu"),
    ("kannada", "Kannada", "kn-IN", "Kannada"),
    ("malayalam", "Malayalam", "ml-IN", "Malayalam"),
    ("punjabi", "Punjabi", "pa-IN", "Gurmukhi"),
    ("urdu", "Urdu", "ur-PK", "Arabic"),
    ("spanish", "Spanish", "es-ES", "Latin"),
    ("french", "French", "fr-FR", "Latin"),
    ("german", "German", "de-DE", "Latin"),
    ("arabic", "Arabic", "ar-SA", "Arabic"),
    ("japanese", "Japanese", "ja-JP", "Japanese"),
    ("chinese", "Chinese", "zh-CN", "Han"),
]

for _lid, _name, _bcp, _script in _UNAVAILABLE_LANGUAGES:
    LANGUAGE_REGISTRY[_lid] = {
        "id": _lid,
        "display_name": _name,
        "bcp47": _bcp,
        "stt_locale": _bcp,
        "tts_locale": _bcp,
        "cartesia_lang": None,
        "preferred_voice": None,
        "script": _script,
        "transliteration": "none",
        "fallback": "english",
        "status": "unavailable",
    }

SUPPORTED_CONVERSATION_LANGS = {"english", "hinglish", "hindi"}

_SWITCH_ENGLISH_RE = re.compile(
    r"(?:\b(?:in|to|mein|me)\s+english\b|\benglish\s+(?:mein|me|please|pls|only)\b|\bswitch\s+to\s+english\b)",
    re.IGNORECASE,
)
_SWITCH_HINDI_RE = re.compile(
    r"(?:\b(?:in|to|mein|me)\s+hindi\b|\bhindi\s+(?:mein|me|please|pls|only)\b|\bswitch\s+to\s+hindi\b|हिंदी\s+में|हिन्दी\s+में)",
    re.IGNORECASE,
)
_SWITCH_HINGLISH_RE = re.compile(
    r"(?:\b(?:in|to|mein|me)\s+hinglish\b|\bhinglish\s+(?:mein|me|hi|please|pls|only)\b|\bswitch\s+to\s+hinglish\b)",
    re.IGNORECASE,
)

_DEVANAGARI_RE = re.compile(r"[\u0900-\u097F]")
_LATIN_WORD_RE = re.compile(r"[A-Za-z]+")


def list_languages() -> List[Dict[str, Any]]:
    return list(LANGUAGE_REGISTRY.values())


def get_language_config(lang: Optional[str]) -> Dict[str, Any]:
    key = (lang or "auto").strip().lower()
    return LANGUAGE_REGISTRY.get(key, LANGUAGE_REGISTRY["english"])


def detect_explicit_language_request(text: str) -> Optional[str]:
    if not text:
        return None
    if _SWITCH_HINGLISH_RE.search(text):
        return "hinglish"
    if _SWITCH_HINDI_RE.search(text):
        return "hindi"
    if _SWITCH_ENGLISH_RE.search(text):
        return "english"
    return None


def normalize_hinglish_text(text: str) -> str:
    """Clean STT stutters and zero-width artifacts while preserving code-switching, numbers, and technical terms."""
    cleaned = (text or "").replace("\u200b", "").replace("\ufeff", "").strip()
    cleaned = re.sub(r"\s+", " ", cleaned)
    return collapse_stt_stutter(cleaned)


def analyze_utterance_language(
    text: str,
    *,
    selected_lang: Optional[str] = "auto",
    saved_lang: Optional[str] = "hinglish",
) -> Dict[str, Any]:
    """Identify input language, code-switching, and effective response/TTS language without conflating them."""
    normalized_text = normalize_hinglish_text(text)
    saved = saved_lang if saved_lang in SUPPORTED_CONVERSATION_LANGS else "hinglish"
    selected = (selected_lang or "auto").strip().lower()
    explicit_switch = detect_explicit_language_request(normalized_text)

    has_devanagari = bool(_DEVANAGARI_RE.search(normalized_text))
    latin_words = _LATIN_WORD_RE.findall(normalized_text)
    neutral = is_language_neutral(normalized_text)

    detected_lang = detect_language(normalized_text, default_lang=saved)
    code_switched = (has_devanagari and len(latin_words) > 0) or detected_lang == "hinglish"

    if has_devanagari and latin_words:
        script = "Mixed"
    elif has_devanagari:
        script = "Devanagari"
    else:
        script = "Latin"

    if explicit_switch:
        confidence = 0.98
    elif has_devanagari:
        confidence = 0.95
    elif detected_lang == "hinglish":
        confidence = 0.88
    elif neutral:
        confidence = 0.50
    else:
        confidence = 0.85

    unsupported_requested = selected not in ("auto", *SUPPORTED_CONVERSATION_LANGS)

    if explicit_switch:
        response_lang = explicit_switch
        preferred_lang = explicit_switch
        mode = "explicit_switch"
    elif selected in SUPPORTED_CONVERSATION_LANGS:
        response_lang = selected
        preferred_lang = selected
        mode = "manual"
    elif unsupported_requested:
        response_lang = saved
        preferred_lang = saved
        mode = "fallback_unsupported"
    else:
        response_lang = detected_lang
        preferred_lang = saved if neutral else detected_lang
        mode = "auto"

    cfg = get_language_config(response_lang)
    return {
        "normalized_text": normalized_text,
        "detected_language": detected_lang,
        "user_selected_language": selected,
        "preferred_language": preferred_lang,
        "response_language": response_lang,
        "tts_locale": cfg["tts_locale"],
        "confidence": confidence,
        "script": script,
        "code_switched": code_switched,
        "explicit_switch": explicit_switch,
        "unsupported_requested": unsupported_requested,
        "mode": mode,
    }
