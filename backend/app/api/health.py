from fastapi import APIRouter

from app.core.config import get_settings
from app.db.mongo import mongo

router = APIRouter(prefix="/api", tags=["health"])


@router.get("/health/ready")
async def health_ready():
    settings = get_settings()
    db_ok = await mongo.ping()
    voice_mode = "LIVE" if (settings.app_mode.upper() == "LIVE" and settings.bolna_configured) else (
        "SIMULATED" if not settings.bolna_configured else "LIVE"
    )
    wa_provider = (
        "META"
        if settings.whatsapp_meta_configured
        else ("TWILIO" if settings.whatsapp_twilio_configured else "SIMULATED")
    )
    wa_mode = "LIVE" if (settings.app_mode.upper() == "LIVE" and settings.whatsapp_configured) else "SIMULATED"
    return {
        "status": "ready" if db_ok else "degraded",
        "backend": {"status": "ok", "mode": settings.app_mode},
        "database": {"status": "ok" if db_ok else "unavailable", "replica_set": True},
        "voice_bolna": {
            "configured": settings.bolna_configured,
            "mode": voice_mode,
            "status": "ok" if settings.bolna_configured else "not_configured",
        },
        "whatsapp": {
            "configured": settings.whatsapp_configured,
            "provider": wa_provider,
            "mode": wa_mode,
            "business_number": settings.whatsapp_business_number,
        },
        "llm": {
            "gemini_configured": bool(settings.gemini_api_key.strip()),
            "groq_configured": bool(settings.groq_api_key.strip()),
            "fallback": "deterministic_orchestrator",
        },
    }
