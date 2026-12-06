from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from httpx import ASGITransport, AsyncClient

from app.core.config import Settings, get_settings
from app.db.mongo import MongoManager, mongo
from app.main import app
from app.services.availability_service import availability_service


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


@pytest.mark.asyncio
async def test_health_returns_service_unavailable_when_database_is_down(monkeypatch):
    monkeypatch.setattr(mongo, "ping", AsyncMock(return_value=False))
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        response = await client.get("/api/health/ready")

    assert response.status_code == 503
    assert response.json()["database"]["status"] == "unavailable"


@pytest.mark.asyncio
async def test_production_health_reconnects_without_running_demo_setup(monkeypatch):
    manager = MongoManager()
    database = SimpleNamespace(operators=SimpleNamespace(count_documents=AsyncMock(return_value=0)))

    async def connect():
        manager.client = SimpleNamespace(admin=SimpleNamespace(command=AsyncMock()))
        return database

    monkeypatch.setattr(manager, "connect", connect)
    monkeypatch.setattr("app.db.mongo.get_settings", lambda: Settings.model_construct(app_env="production"))

    assert await manager.ping() is True
    database.operators.count_documents.assert_not_awaited()


@pytest.mark.asyncio
async def test_public_departures_use_default_operator_and_expose_public_inventory(monkeypatch):
    availability = AsyncMock(return_value={
        "slots": [{
            "slot_id": "SLOT_RAFT_0900",
            "available": 3,
            "capacity": 12,
            "price_per_person": 1200,
            "can_fit_party": True,
            "held_seats": 2,
        }],
    })
    monkeypatch.setattr(availability_service, "check_availability", availability)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        response = await client.get("/api/departures")

    assert response.status_code == 200
    assert response.json() == {"slots": [{
        "slot_id": "SLOT_RAFT_0900",
        "available": 3,
        "capacity": 12,
        "price_per_person": 1200,
        "can_fit_party": True,
    }]}
    availability.assert_awaited_once_with()
