import pytest
from httpx import ASGITransport, AsyncClient

from app.core.config import get_settings
from app.db.mongo import mongo
from app.main import app
from app.services.seed_service import reset_and_seed_demo_data


@pytest.mark.asyncio
async def test_pure_greeting_does_not_dump_availability():
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            sess = (
                await client.post(
                    "/api/conversations",
                    json={"phone": "+919800000101", "name": "Rohit Verma", "channel": "chat"},
                )
            ).json()
            headers = {"X-Session-Token": sess["session_token"]}

            for greet in ("hi'", "hello", "Namaste!"):
                resp = await client.post(
                    f"/api/conversations/{sess['session_id']}/messages",
                    headers=headers,
                    json={"text": greet},
                )
                assert resp.status_code == 200
                data = resp.json()
                assert "greeting" in data["tools_used"]
                assert "availability" not in data["tools_used"]
                assert "seats left" not in data["reply"].lower()
                assert len(data["reply"]) > 15
    finally:
        await mongo.close()


@pytest.mark.asyncio
async def test_support_chat_stream_and_autopilot_pause():
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        settings = get_settings()
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            init = (await client.post("/api/support_chat", json={"customer_name": "StreamGuest"})).json()
            cid, tok = init["id"], init["chat_token"]

            # 1. Stream greeting
            s1 = await client.post(
                f"/api/support_chat/{cid}/messages/stream",
                headers={"X-Chat-Token": tok},
                json={"content": "hi", "client_msg_id": "sg_1"},
            )
            assert s1.status_code == 200
            assert '"type": "done"' in s1.text

            # 2. Deduplicated retry
            s_dup = await client.post(
                f"/api/support_chat/{cid}/messages/stream",
                headers={"X-Chat-Token": tok},
                json={"content": "hi", "client_msg_id": "sg_1"},
            )
            assert s_dup.status_code == 200
            assert '"deduplicated": true' in s_dup.text

            # 3. Human handoff via stream
            s_hum = await client.post(
                f"/api/support_chat/{cid}/messages/stream",
                headers={"X-Chat-Token": tok},
                json={"content": "I want to talk to human", "client_msg_id": "sg_2"},
            )
            assert s_hum.status_code == 200
            assert "human_handoff" in s_hum.text

            # 4. Pause AI autopilot and verify stream does not generate AI reply
            login = await client.post(
                "/api/auth/login",
                json={"username": settings.owner_username, "password": settings.owner_password},
            )
            admin_h = {"Authorization": f"Bearer {login.json()['access_token']}"}
            await client.patch(
                f"/api/admin/chats/{cid}/autopilot",
                headers=admin_h,
                json={"ai_autopilot": False},
            )
            s_paused = await client.post(
                f"/api/support_chat/{cid}/messages/stream",
                headers={"X-Chat-Token": tok},
                json={"content": "Are you there?", "client_msg_id": "sg_3"},
            )
            assert s_paused.status_code == 200
            assert '"ai_paused": true' in s_paused.text

            # 5. Whitespace-only message rejected cleanly
            s_blank = await client.post(
                f"/api/support_chat/{cid}/messages/stream",
                headers={"X-Chat-Token": tok},
                json={"content": "   "},
            )
            assert s_blank.status_code == 400
    finally:
        await mongo.close()


def test_guardrails_do_not_misclassify_weight_or_word_one():
    from app.orchestrator.guardrails import extract_activity_id, extract_party_size, is_pure_greeting

    assert extract_activity_id("My weight is 54 kg, can I do rafting?") == "ACT_RAFTING_16KM"
    assert extract_activity_id("Can we do rafting in Mussoorie?") == "ACT_RAFTING_16KM"
    assert extract_activity_id("Tell me about 54m bungee") == "ACT_THRILL_FACTORY_54M"
    assert extract_party_size("Which one is better for rafting?") is None
    assert extract_party_size("for four people") == 4
    assert extract_party_size("Six.") == 6
    assert is_pure_greeting("hi there!") is True


@pytest.mark.asyncio
async def test_composite_weight_and_availability_runs_both():
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            sess = (
                await client.post(
                    "/api/conversations",
                    json={"phone": "+919800000102", "name": "Priya Nair", "channel": "chat"},
                )
            ).json()
            resp = await client.post(
                f"/api/conversations/{sess['session_id']}/messages",
                headers={"X-Session-Token": sess["session_token"]},
                json={"text": "My weight is 65 kg, can you check availability for 83m bungee for 3 people?"},
            )
            assert resp.status_code == 200
            data = resp.json()
            assert "safety_validate" in data["tools_used"]
            assert "availability" in data["tools_used"]
            assert "11:30" in data["reply"] or "seats" in data["reply"].lower()
    finally:
        await mongo.close()
