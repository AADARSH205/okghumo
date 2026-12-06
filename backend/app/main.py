from contextlib import asynccontextmanager
import re

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.analytics import router as analytics_router
from app.api.auth import router as auth_router
from app.api.conversations import router as conversations_router
from app.api.dashboard import router as dashboard_router
from app.api.demo import router as demo_router
from app.api.health import router as health_router
from app.api.mcp_server import router as mcp_router
from app.api.passport import router as passport_router
from app.api.promises import router as promises_router
from app.api.reschedules import router as reschedules_router
from app.api.rescue import router as rescue_router
from app.api.support_chat import router as support_chat_router
from app.api.tools import public_router as departures_router
from app.api.tools import router as tools_router
from app.api.voice import router as voice_router
from app.api.whatsapp import router as whatsapp_router
from app.api.ws import router as ws_router
from app.core.config import get_settings, validate_production_security
from app.core.logging import get_logger
from app.core.rate_limit import match_rate_limit, rate_limiter
from app.db.mongo import mongo

logger = get_logger("okghumo.main")


RATE_LIMITS = {
    # A short burst of successful owner sign-ins is normal during page reloads
    # and operations handovers; keep credential-stuffing resistance without
    # locking a legitimate operator out of the console.
    "/api/auth/login": (60, 60),
    "/api/departures": (30, 60),
    "/api/conversations": (120, 60),
    "/api/support_chat": (120, 60),
    "/api/voice/session": (20, 60),
    "/api/voice/livekit/token": (30, 60),
    "/api/voice/vapi/session": (6, 60),
    "/api/voice/stt": (30, 60),
    "/api/voice/tts": (40, 60),
    "/api/whatsapp/inbound": (20, 60),
    "/api/mcp": (60, 60),
    "/api/conversations": (120, 60),
    "/api/support_chat": (120, 60),
}

PATTERN_RATE_LIMITS = (
    (
        re.compile(r"/api/support_chat/[^/]+/messages(?:/stream)?"),
        "/api/support_chat/{chat_id}/messages",
        (60, 60),
    ),
)


@asynccontextmanager
async def lifespan(app: FastAPI):
    try:
        settings = get_settings()
        db = await mongo.connect()
        from app.services.seed_service import DATASET_VERSION, reset_and_seed_demo_data

        if not settings.is_production and await db.operators.count_documents({}) == 0:
            await reset_and_seed_demo_data()
        else:
            demo_op = await db.operators.find_one(
                {"operator_id": settings.default_operator_id},
                {"_id": 0, "is_concept_demo": 1, "dataset_version": 1},
            )
            if demo_op and demo_op.get("is_concept_demo") is True and demo_op.get("dataset_version") != DATASET_VERSION:
                await reset_and_seed_demo_data(
                    operator_id=settings.default_operator_id,
                    allow_concept_upgrade=True,
                )
    except Exception as exc:
        logger.error("Startup MongoDB connect/seed failed: %s", exc)
    yield
    await mongo.close()


def create_app() -> FastAPI:
    settings = get_settings()
    validate_production_security(settings)
    app = FastAPI(
        title="OkGhumo AI Receptionist & Owner Console",
        version="1.0.0",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_origin_regex=settings.cors_origin_regex,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.middleware("http")
    async def enforce_rate_limits(request: Request, call_next):
        # Public AI and authentication endpoints are common abuse targets. Keep
        # this before route handlers so rejected requests do not spend AI credits.
        matched = match_rate_limit(request.url.path, RATE_LIMITS, PATTERN_RATE_LIMITS)
        if request.method == "POST" and matched:
            scope, rule = matched
            forwarded = request.headers.get("x-forwarded-for", "")
            client_id = forwarded.split(",", 1)[0].strip() or (request.client.host if request.client else "unknown")
            allowed, retry_after = rate_limiter.allow(scope, client_id, *rule)
            if not allowed:
                return JSONResponse(
                    status_code=429,
                    content={"error": "rate_limited", "message": "Too many requests. Please try again shortly."},
                    headers={"Retry-After": str(retry_after)},
                )
        return await call_next(request)

    @app.exception_handler(Exception)
    async def unhandled_exception_handler(request: Request, exc: Exception):
        logger.exception("Unhandled error on %s %s", request.method, request.url.path)
        headers = {}
        origin = request.headers.get("origin", "")
        if origin and (
            origin in settings.cors_origin_list
            or re.fullmatch(settings.cors_origin_regex, origin)
        ):
            headers["Access-Control-Allow-Origin"] = origin
            headers["Access-Control-Allow-Credentials"] = "true"
        return JSONResponse(
            status_code=500,
            content={
                "error": "internal_server_error",
                "message": "Unable to process request right now. Please try again or contact the operator.",
            },
            headers=headers,
        )

    app.include_router(health_router)
    app.include_router(auth_router)
    app.include_router(demo_router)
    app.include_router(tools_router)
    app.include_router(departures_router)
    app.include_router(conversations_router)
    app.include_router(support_chat_router)
    app.include_router(mcp_router)
    app.include_router(dashboard_router)
    app.include_router(analytics_router)
    app.include_router(voice_router)
    app.include_router(whatsapp_router)
    app.include_router(reschedules_router)
    app.include_router(rescue_router)
    app.include_router(promises_router)
    app.include_router(passport_router)
    app.include_router(ws_router)
    return app


app = create_app()
