import json
import pytest
from httpx import ASGITransport, AsyncClient

from app.core.config import get_settings
from app.db.mongo import get_db, mongo
from app.main import app
from app.orchestrator.receptionist import orchestrator
from app.services.seed_service import reset_and_seed_demo_data


@pytest.mark.asyncio
async def test_24x7_hinglish_and_english_desk_qa():
    """Verify all 10 QA scenarios for the 24x7 Hinglish & English Desk."""
    await mongo.connect()
    settings = get_settings()
    orig_gemini = settings.gemini_api_key
    orig_groq = settings.groq_api_key
    settings.gemini_api_key = ""
    settings.groq_api_key = ""
    try:
        await reset_and_seed_demo_data()
        db = get_db()

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            # Create isolated customer session
            s1 = (
                await client.post(
                    "/api/conversations",
                    json={"phone": "+919800008801", "name": "Riya", "channel": "chat"},
                )
            ).json()
            sid = s1["session_id"]
            h1 = {"X-Session-Token": s1["session_token"]}

            # 1. English customer enquiry + 5. Activity enquiry
            r_en = await client.post(
                f"/api/conversations/{sid}/messages",
                headers=h1,
                json={"text": "What activities do you offer in Rishikesh?"},
            )
            assert r_en.status_code == 200
            assert "1,000" in r_en.json()["reply"] or "4,300" in r_en.json()["reply"]

            # 2. Hinglish customer enquiry + 4. Pricing question
            r_hing = await client.post(
                f"/api/conversations/{sid}/messages",
                headers=h1,
                json={"text": "River rafting ka price kya hai?"},
            )
            assert r_hing.status_code == 200
            assert "1,000" in r_hing.json()["reply"] or "1000" in r_hing.json()["reply"]

            # 3. Mixed-language message + availability
            r_mix = await client.post(
                f"/api/conversations/{sid}/messages",
                headers=h1,
                json={"text": "Saturday ko 4 logon ke liye rafting slots available hain kya?"},
            )
            assert r_mix.status_code == 200
            d_mix = r_mix.json()
            assert d_mix["lang"] == "hinglish"
            assert "09:00" in d_mix["reply"] or "10:30" in d_mix["reply"]

            # 6. Multi-turn booking conversation (hold -> resize -> status) + 10. Duplicate request_key dedup
            r_hold = await client.post(
                f"/api/conversations/{sid}/messages",
                headers=h1,
                json={
                    "text": "4 logon ke liye Saturday 10:30 AM rafting hold kar do",
                    "request_key": "req_dedup_hold_1",
                },
            )
            assert r_hold.status_code == 200
            hold_1 = r_hold.json()["action_result"]["hold"]
            assert hold_1["seats"] == 4

            # Duplicate submission with identical request_key must not create a second hold
            r_hold_dup = await client.post(
                f"/api/conversations/{sid}/messages",
                headers=h1,
                json={
                    "text": "4 logon ke liye Saturday 10:30 AM rafting hold kar do",
                    "request_key": "req_dedup_hold_1",
                },
            )
            assert r_hold_dup.status_code == 200
            assert r_hold_dup.json()["action_result"]["hold"]["hold_id"] == hold_1["hold_id"]

            # Resize hold to 7 seats
            r_resize = await client.post(
                f"/api/conversations/{sid}/messages",
                headers=h1,
                json={"text": "Actually make it 7 people instead."},
            )
            assert r_resize.status_code == 200
            assert r_resize.json()["action_result"]["hold"]["seats"] == 7

            # 7. Unknown question -> knowledge gap logged
            r_unk = await client.post(
                f"/api/conversations/{sid}/messages",
                headers=h1,
                json={"text": "Do you provide helicopter charter transfers from Dehradun airport?"},
            )
            assert r_unk.status_code == 200
            assert "log_unanswered" in r_unk.json()["tools_used"]

            # 8. Unavailable booking slot (14 seats exceeds max 10)
            r_unavail = await client.post(
                f"/api/conversations/{sid}/messages",
                headers=h1,
                json={"text": "Check Saturday rafting availability for 14 people."},
            )
            assert r_unavail.status_code == 200
            assert "14" in r_unavail.json()["reply"]

            # 9. Human handover request
            r_human = await client.post(
                f"/api/conversations/{sid}/messages",
                headers=h1,
                json={"text": "Manager se baat karni hai, please arrange a callback."},
            )
            assert r_human.status_code == 200
            assert "human_handover" in r_human.json()["tools_used"]
            assert "85118 38237" in r_human.json()["reply"]

            # 10b. Streaming SSE endpoint + session isolation check
            r_stream = await client.post(
                f"/api/conversations/{sid}/messages/stream",
                headers=h1,
                json={"text": "What is my current booking status?"},
            )
            assert r_stream.status_code == 200
            assert "text/event-stream" in r_stream.headers["content-type"]
            events = [
                json.loads(line[5:].strip())
                for line in r_stream.text.splitlines()
                if line.startswith("data:")
            ]
            assert any(e.get("type") == "chunk" for e in events)
            assert any(e.get("type") == "done" for e in events)

            # Session isolation: invalid token rejected with 401/403
            r_bad_tok = await client.post(
                f"/api/conversations/{sid}/messages",
                headers={"X-Session-Token": "wrong_token"},
                json={"text": "Hi"},
            )
            assert r_bad_tok.status_code in (401, 403)

        # Verify lead + interactions persisted in MongoDB
        lead_doc = await db.leads.find_one({"operator_id": "OP_GANGA_RAPIDS", "phone": "+919800008801"})
        assert lead_doc is not None
    finally:
        settings.gemini_api_key = orig_gemini
        settings.groq_api_key = orig_groq
        await mongo.close()
