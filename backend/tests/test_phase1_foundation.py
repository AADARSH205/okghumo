import pytest
from httpx import ASGITransport, AsyncClient

from app.core.config import get_settings
from app.db.mongo import mongo
from app.main import app


@pytest.mark.asyncio
async def test_phase1_health_and_auth():
    await mongo.connect()
    try:
        settings = get_settings()
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            resp = await client.get("/api/health/ready")
            assert resp.status_code == 200
            data = resp.json()
            assert data["status"] == "ready"
            assert data["database"]["status"] == "ok"
            assert data["database"]["replica_set"] is True
            assert data["voice_livekit"]["mode"] in ("SIMULATED", "LIVE")

            # Protected route rejects unauthenticated access
            me_unauth = await client.get("/api/auth/me")
            assert me_unauth.status_code == 401

            # Owner login succeeds with configured demo credentials
            login_resp = await client.post(
                "/api/auth/login",
                json={"username": settings.owner_username, "password": settings.owner_password},
            )
            assert login_resp.status_code == 200
            token = login_resp.json()["access_token"]

            me_auth = await client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
            assert me_auth.status_code == 200
            assert me_auth.json()["role"] == "owner"
    finally:
        await mongo.close()
