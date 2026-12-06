from datetime import datetime, timedelta, timezone

import jwt
import pytest
from httpx import ASGITransport, AsyncClient

from app.core.config import Settings, get_settings, validate_production_security
from app.db.mongo import get_db, mongo
from app.main import app
from app.services.seed_service import reset_and_seed_demo_data


def test_production_startup_rejects_dev_defaults_missing_reused_and_wildcard_cors():
    # 1. Default development secrets in production -> must fail
    with pytest.raises(RuntimeError, match="Production security validation failed"):
        validate_production_security(Settings(app_env="production", app_mode="LIVE"))

    # 2. Short/weak secrets -> must fail
    with pytest.raises(RuntimeError, match="JWT_SECRET"):
        validate_production_security(
            Settings(
                app_env="production",
                app_mode="LIVE",
                owner_username="prod_admin",
                owner_password="StrongProdPassword!2026",
                jwt_secret="too-short",
                internal_api_key="prod-internal-key-24chars-min-ok",
                voice_webhook_secret="prod-voice-webhook-24chars-ok",
                whatsapp_verify_token="prod-wa-verify-token-ok",
                whatsapp_webhook_secret="prod-wa-webhook-24chars-ok",
                cors_origins="https://okghumo-gemini.vercel.app",
            )
        )

    # 3. Reused secrets -> must fail
    reused = "shared-secret-value-at-least-32-chars!!"
    with pytest.raises(RuntimeError, match="must be distinct"):
        validate_production_security(
            Settings(
                app_env="production",
                app_mode="LIVE",
                owner_username="prod_admin",
                owner_password="StrongProdPassword!2026",
                jwt_secret=reused,
                internal_api_key=reused,
                voice_webhook_secret="prod-voice-webhook-24chars-ok",
                whatsapp_verify_token="prod-wa-verify-token-ok",
                whatsapp_webhook_secret="prod-wa-webhook-24chars-ok",
                cors_origins="https://okghumo-gemini.vercel.app",
            )
        )

    # 4. Wildcard CORS in production -> must fail
    with pytest.raises(RuntimeError, match="CORS_ORIGINS"):
        validate_production_security(
            Settings(
                app_env="production",
                app_mode="LIVE",
                owner_username="prod_admin",
                owner_password="StrongProdPassword!2026",
                jwt_secret="prod-jwt-secret-distinct-32-chars!!",
                internal_api_key="prod-internal-key-distinct-24!!",
                voice_webhook_secret="prod-voice-secret-distinct-24!!",
                whatsapp_verify_token="prod-wa-verify-token-ok",
                whatsapp_webhook_secret="prod-wa-webhook-distinct-24!!",
                cors_origins="*",
            )
        )

    # 5. Valid distinct production secrets -> passes
    validate_production_security(
        Settings(
            app_env="production",
            app_mode="LIVE",
            owner_username="prod_admin",
            owner_password="StrongProdPassword!2026",
            jwt_secret="prod-jwt-secret-distinct-32-chars!!",
            internal_api_key="prod-internal-key-distinct-24!!",
            voice_webhook_secret="prod-voice-secret-distinct-24!!",
            whatsapp_verify_token="prod-wa-verify-token-ok",
            whatsapp_webhook_secret="prod-wa-webhook-distinct-24!!",
            cors_origins="https://okghumo-gemini.vercel.app",
        )
    )


@pytest.mark.asyncio
async def test_demo_reset_and_simulation_blocked_in_production_and_scoped_in_demo():
    await mongo.connect()
    settings = get_settings()
    orig_env, orig_mode = settings.app_env, settings.app_mode
    try:
        settings.app_env = "development"
        settings.app_mode = "SIMULATED"
        await reset_and_seed_demo_data()

        # Insert another tenant's data
        db = get_db()
        await db.bookings.delete_many({"operator_id": "OP_OTHER_CORP"})
        await db.bookings.insert_one({
            "operator_id": "OP_OTHER_CORP",
            "booking_id": "BK_OTHER_1",
            "status": "CONFIRMED",
            "total_price": 9999,
        })

        # Demo reset in SIMULATED mode must preserve OP_OTHER_CORP
        await reset_and_seed_demo_data()
        other_bk = await db.bookings.find_one({"operator_id": "OP_OTHER_CORP", "booking_id": "BK_OTHER_1"})
        assert other_bk is not None

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            # Unauthenticated reset rejected
            unauth = await client.post("/api/demo/reset")
            assert unauth.status_code == 401

            login = await client.post(
                "/api/auth/login",
                json={"username": settings.owner_username, "password": settings.owner_password},
            )
            assert login.status_code == 200
            headers = {"Authorization": f"Bearer {login.json()['access_token']}"}

            # Switch to production -> reset & weather simulation MUST return 403
            settings.app_env = "production"
            settings.app_mode = "LIVE"
            prod_reset = await client.post("/api/demo/reset", headers=headers)
            assert prod_reset.status_code == 403
            prod_weather = await client.post("/api/demo/weather", headers=headers, json={"river_status": "WARNING_HOLD"})
            assert prod_weather.status_code == 403

            with pytest.raises(RuntimeError, match="forbidden"):
                await reset_and_seed_demo_data()
    finally:
        settings.app_env, settings.app_mode = orig_env, orig_mode
        await get_db().bookings.delete_many({"operator_id": "OP_OTHER_CORP"})
        await mongo.close()


@pytest.mark.asyncio
async def test_jwt_validation_expiration_cross_operator_and_health_secret_hygiene():
    await mongo.connect()
    settings = get_settings()
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            # Invalid JWT rejected
            bad = await client.get("/api/dashboard/state", headers={"Authorization": "Bearer invalid.jwt.token"})
            assert bad.status_code == 401

            # Expired JWT rejected
            expired_tok = jwt.encode(
                {
                    "sub": "owner",
                    "role": "owner",
                    "operator_id": settings.default_operator_id,
                    "iat": int((datetime.now(timezone.utc) - timedelta(hours=2)).timestamp()),
                    "exp": int((datetime.now(timezone.utc) - timedelta(hours=1)).timestamp()),
                },
                settings.jwt_secret,
                algorithm=settings.jwt_algorithm,
            )
            exp_resp = await client.get("/api/dashboard/state", headers={"Authorization": f"Bearer {expired_tok}"})
            assert exp_resp.status_code == 401

            # Cross-operator isolation: JWT scoped to OP_OTHER_CORP cannot see OP_GANGA_RAPIDS bookings
            other_tok = jwt.encode(
                {
                    "sub": "other_owner",
                    "role": "owner",
                    "operator_id": "OP_OTHER_CORP",
                    "iat": int(datetime.now(timezone.utc).timestamp()),
                    "exp": int((datetime.now(timezone.utc) + timedelta(hours=1)).timestamp()),
                },
                settings.jwt_secret,
                algorithm=settings.jwt_algorithm,
            )
            iso_resp = await client.get("/api/analytics/summary", headers={"Authorization": f"Bearer {other_tok}"})
            assert iso_resp.status_code == 200
            assert iso_resp.json()["revenue_summary"]["confirmed_booking_value_inr"] == 0

            # Health endpoint never exposes secret values
            health = await client.get("/api/health/ready")
            assert health.status_code == 200
            text = health.text
            for secret_val in (
                settings.owner_password,
                settings.jwt_secret,
                settings.internal_api_key,
                settings.voice_webhook_secret,
                settings.whatsapp_webhook_secret,
            ):
                if secret_val:
                    assert secret_val not in text
    finally:
        await mongo.close()
