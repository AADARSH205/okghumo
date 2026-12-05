import pytest
from httpx import ASGITransport, AsyncClient

from app.core.config import get_settings
from app.db.mongo import get_db, mongo
from app.main import app
from app.orchestrator.guardrails import _SESSION_RATE_BUCKETS
from app.services.seed_service import reset_and_seed_demo_data


@pytest.mark.asyncio
async def test_multiturn_slot_only_selection_creates_hold():
    """Reproducer: after availability sets awaiting_field='slot_selection', a slot-only reply like '10:30 AM' must create the hold, not log a knowledge gap."""
    await mongo.connect()
    settings = get_settings()
    orig_gemini = settings.gemini_api_key
    orig_groq = settings.groq_api_key
    settings.gemini_api_key = ""
    settings.groq_api_key = ""
    created_sids: list[str] = []
    try:
        await reset_and_seed_demo_data()
        db = get_db()
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            for phone, opener, expected_lang in (
                ("+919855500001", "Mujhe rafting book karni hai", "hinglish"),
                ("+919855500002", "I want to book rafting", "english"),
            ):
                sess = (
                    await client.post(
                        "/api/conversations",
                        json={"phone": phone, "name": "SlotGuest", "channel": "chat"},
                    )
                ).json()
                sid = sess["session_id"]
                created_sids.append(sid)
                headers = {"X-Session-Token": sess["session_token"]}

                r1 = await client.post(f"/api/conversations/{sid}/messages", headers=headers, json={"text": opener})
                assert r1.status_code == 200
                assert r1.json()["lang"] == expected_lang

                r2 = await client.post(f"/api/conversations/{sid}/messages", headers=headers, json={"text": "4"})
                assert r2.status_code == 200
                assert r2.json()["lang"] == expected_lang
                assert "availability" in r2.json()["tools_used"]

                r3 = await client.post(f"/api/conversations/{sid}/messages", headers=headers, json={"text": "10:30 AM"})
                assert r3.status_code == 200
                d3 = r3.json()
                assert d3["lang"] == expected_lang
                assert "log_unanswered" not in d3["tools_used"], f"Logged spurious gap on slot-only turn: {d3}"
                assert "validate_and_hold" in d3["tools_used"], f"Expected hold creation on slot-only turn, got: {d3}"
                hold = d3["action_result"].get("hold") or {}
                assert hold.get("hold_created") is True
                assert hold.get("slot_id") == "SLOT_RAFT_1030"
                assert hold.get("seats") == 4

                gap = await db.knowledge_gaps.find_one({"operator_id": "OP_GANGA_RAPIDS", "question": "10:30 AM"})
                assert gap is None
                # Reset demo slots between Hinglish and English runs
                await reset_and_seed_demo_data()
    finally:
        for sid in created_sids:
            _SESSION_RATE_BUCKETS.pop(sid, None)
        await reset_and_seed_demo_data()
        settings.gemini_api_key = orig_gemini
        settings.groq_api_key = orig_groq
        await mongo.close()


@pytest.mark.asyncio
async def test_bare_activity_interest_does_not_log_knowledge_gap():
    """Reproducer: bare activity interest like 'Jane wants rafting' or 'I want rafting' must explain verified packages, not log a knowledge gap."""
    await mongo.connect()
    settings = get_settings()
    orig_gemini = settings.gemini_api_key
    orig_groq = settings.groq_api_key
    settings.gemini_api_key = ""
    settings.groq_api_key = ""
    created_sids: list[str] = []
    try:
        await reset_and_seed_demo_data()
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            for idx, text in enumerate(("Jane wants rafting", "I want rafting", "Rafting please")):
                sess = (
                    await client.post(
                        "/api/conversations",
                        json={"phone": f"+91985550010{idx}", "name": "Jane", "channel": "chat"},
                    )
                ).json()
                sid = sess["session_id"]
                created_sids.append(sid)
                r = await client.post(
                    f"/api/conversations/{sid}/messages",
                    headers={"X-Session-Token": sess["session_token"]},
                    json={"text": text},
                )
                assert r.status_code == 200
                d = r.json()
                assert d["lang"] == "english"
                assert "log_unanswered" not in d["tools_used"], f"Spurious knowledge gap for {text!r}: {d}"
                assert "1,000" in d["reply"] or "rafting" in d["reply"].lower()
    finally:
        for sid in created_sids:
            _SESSION_RATE_BUCKETS.pop(sid, None)
        await reset_and_seed_demo_data()
        settings.gemini_api_key = orig_gemini
        settings.groq_api_key = orig_groq
        await mongo.close()
