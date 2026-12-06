from fastapi import APIRouter, Response

from app.core.config import get_settings
from app.db.mongo import mongo

router = APIRouter(prefix="/api", tags=["health"])


@router.get("/health/ready")
async def health_ready(response: Response):
    settings = get_settings()
    db_ok = await mongo.ping()
    if not db_ok:
        response.status_code = 503
    wa_provider = (
        "META"
        if settings.whatsapp_meta_configured
        else ("TWILIO" if settings.whatsapp_twilio_configured else "SIMULATED")
    )
    wa_mode = "LIVE" if (settings.app_mode.upper() == "LIVE" and settings.whatsapp_configured) else "SIMULATED"
    lk_mode = "LIVE" if (settings.app_mode.upper() == "LIVE" and settings.livekit_configured) else (
        "SIMULATED" if not settings.livekit_configured else "LIVE"
    )
    return {
        "status": "ready" if db_ok else "degraded",
        "backend": {"status": "ok", "mode": settings.app_mode},
        "database": {
            "status": "ok" if db_ok else "unavailable",
            "replica_set": True,
            **({} if db_ok else {"reason": "Database connection unavailable"}),
        },
        "voice_vapi": {
            "configured": settings.vapi_configured,
            "mode": "LIVE" if settings.vapi_configured else "NOT_CONFIGURED",
            "status": "ok" if settings.vapi_configured else "not_configured",
        },
        "voice_livekit": {
            "configured": settings.livekit_configured,
            "mode": lk_mode,
            "deepgram_configured": bool(settings.deepgram_api_key.strip()),
            "cartesia_configured": bool(settings.cartesia_api_key.strip()),
            "gemini_live_configured": bool(settings.gemini_api_key.strip()) and not settings.disable_gemini,
            "status": "ok" if settings.livekit_configured else "not_configured",
        },
        "whatsapp": {
            "configured": settings.whatsapp_configured,
            "provider": wa_provider,
            "mode": wa_mode,
            "business_number": settings.whatsapp_business_number,
        },
        "llm": {
            "gemini_configured": bool(settings.gemini_api_key.strip()) and not settings.disable_gemini,
            "groq_configured": bool(settings.groq_api_key.strip()),
            "fallback": "deterministic_orchestrator",
        },
    }
