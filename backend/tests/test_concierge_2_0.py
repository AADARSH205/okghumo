import pytest
from httpx import ASGITransport, AsyncClient

from app.core.config import get_settings
from app.db.mongo import mongo
from app.main import app
from app.services.seed_service import reset_and_seed_demo_data


@pytest.mark.asyncio
async def test_concierge_2_0_all_scenarios():
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            s1 = (await client.post("/api/conversations", json={"phone": "+919800000777", "name": "Aarav"})).json()
            h1 = {"X-Session-Token": s1["session_token"]}
            sid = s1["session_id"]

            # 1. What adventures do you offer?
            r1 = await client.post(f"/api/conversations/{sid}/messages", headers=h1, json={"text": "What adventures do you offer?"})
            assert r1.status_code == 200
            assert "knowledge_base" in r1.json()["tools_used"]

            # 2. How much does rafting cost?
            r2 = await client.post(f"/api/conversations/{sid}/messages", headers=h1, json={"text": "How much does rafting cost?"})
            assert r2.status_code == 200
            assert "1,500" in r2.json()["reply"] or "1500" in r2.json()["reply"]

            # 3. Follow-up: What is included in that?
            r3 = await client.post(f"/api/conversations/{sid}/messages", headers=h1, json={"text": "What is included in that?"})
            assert r3.status_code == 200
            assert r3.json()["tools_used"][0] in ("knowledge_base", "approved_faq")

            # 4. Can six people book for Saturday?
            r4 = await client.post(f"/api/conversations/{sid}/messages", headers=h1, json={"text": "Can six people book for Saturday?"})
            assert r4.status_code == 200
            assert "availability" in r4.json()["tools_used"]

            # 5. Multi-turn booking intake across messages
            s2 = (await client.post("/api/conversations", json={"phone": "+919800000778", "name": "Neha"})).json()
            h2 = {"X-Session-Token": s2["session_token"]}
            r5a = await client.post(f"/api/conversations/{s2['session_id']}/messages", headers=h2, json={"text": "I want to book rafting."})
            assert r5a.status_code == 200
            assert "booking_intake" in r5a.json()["tools_used"]
            r5b = await client.post(f"/api/conversations/{s2['session_id']}/messages", headers=h2, json={"text": "Six."})
            assert r5b.status_code == 200
            assert "availability" in r5b.json()["tools_used"]

            # 6. Unrelated question -> polite redirect, not knowledge gap
            r6 = await client.post(f"/api/conversations/{sid}/messages", headers=h1, json={"text": "What is the capital of France?"})
            assert r6.status_code == 200
            assert "concierge_redirect" in r6.json()["tools_used"]

            # 7. Unverified business question -> knowledge gap
            r7 = await client.post(f"/api/conversations/{sid}/messages", headers=h1, json={"text": "Do you provide heated wetsuits?"})
            assert r7.status_code == 200
            assert "log_unanswered" in r7.json()["tools_used"]

            # 8. Hinglish query -> detected hinglish
            r8 = await client.post(f"/api/conversations/{sid}/messages", headers=h1, json={"text": "16km rafting ka price kitna hai?"})
            assert r8.status_code == 200
            assert r8.json()["lang"] == "hinglish"

            # 9. SSE streaming endpoint
            r9 = await client.post(
                f"/api/conversations/{sid}/messages/stream",
                headers=h1,
                json={"text": "Where is the reporting location?"},
            )
            assert r9.status_code == 200
            assert "data: " in r9.text
            assert '"type": "done"' in r9.text

            # 10. Gemini unavailable fallback
            settings = get_settings()
            orig_key = settings.gemini_api_key
            settings.gemini_api_key = ""
            try:
                r10 = await client.post(f"/api/conversations/{sid}/messages", headers=h1, json={"text": "What is the cancellation policy?"})
                assert r10.status_code == 200
                assert len(r10.json()["reply"]) > 10
            finally:
                settings.gemini_api_key = orig_key
    finally:
        await mongo.close()
