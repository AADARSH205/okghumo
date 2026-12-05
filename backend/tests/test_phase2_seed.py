import pytest
from httpx import ASGITransport, AsyncClient

from app.core.config import get_settings
from app.db.mongo import mongo
from app.main import app
from app.services.seed_service import reset_and_seed_demo_data


@pytest.mark.asyncio
async def test_phase2_seed_and_reset_idempotent():
    await mongo.connect()
    try:
        res1 = await reset_and_seed_demo_data()
        assert res1["status"] == "reset_complete"
        assert res1["activities_count"] == 4
        assert res1["slots_count"] == 7
        assert res1["leads_count"] == 8
        assert res1["bookings_count"] == 9

        # Repeated reset works cleanly without deleting indexes
        res2 = await reset_and_seed_demo_data()
        assert res2["slots_count"] == 7

        db = mongo.db
        assert db is not None
        slot_1030 = await db.slots.find_one({"slot_id": "SLOT_RAFT_1030"})
        assert slot_1030 is not None
        assert slot_1030["capacity"] == 12
        assert slot_1030["confirmed_seats"] == 3
        assert slot_1030["available"] == 9

        slot_1300 = await db.slots.find_one({"slot_id": "SLOT_RAFT_1300"})
        assert slot_1300 is not None
        assert slot_1300["available"] == 3

        slot_1500 = await db.slots.find_one({"slot_id": "SLOT_RAFT_1500"})
        assert slot_1500 is not None
        assert slot_1500["confirmed_seats"] == 11
        assert slot_1500["available"] == 1

        # Verify demo/reset endpoint requires owner auth and works when authenticated
        settings = get_settings()
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            unauth = await client.post("/api/demo/reset")
            assert unauth.status_code == 401

            login = await client.post(
                "/api/auth/login",
                json={"username": settings.owner_username, "password": settings.owner_password},
            )
            token = login.json()["access_token"]
            auth_reset = await client.post(
                "/api/demo/reset",
                headers={"Authorization": f"Bearer {token}"},
            )
            assert auth_reset.status_code == 200
            assert auth_reset.json()["status"] == "reset_complete"
    finally:
        await mongo.close()
