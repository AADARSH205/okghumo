import pytest
from httpx import ASGITransport, AsyncClient

from app.db.mongo import mongo
from app.main import app
from app.services.seed_service import reset_and_seed_demo_data


@pytest.mark.asyncio
async def test_t6_t7_t9_orchestrator_flows_and_claim_evidence():
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            # T6: New customer flow -> availability -> temporary hold + claim evidence
            s_resp = await client.post(
                "/api/conversations",
                json={"phone": "+919800000333", "name": "New Guest", "channel": "chat"},
            )
            assert s_resp.status_code == 200
            sess = s_resp.json()
            headers = {"X-Session-Token": sess["session_token"]}

            m1 = await client.post(
                f"/api/conversations/{sess['session_id']}/messages",
                headers=headers,
                json={"text": "Hi, do you have rafting availability for 4 people on Saturday?"},
            )
            assert m1.status_code == 200
            assert "availability" in m1.json()["tools_used"]

            m2 = await client.post(
                f"/api/conversations/{sess['session_id']}/messages",
                headers=headers,
                json={"text": "Please hold 4 seats for 10:30 AM rafting"},
            )
            assert m2.status_code == 200
            d2 = m2.json()
            assert "validate_and_hold" in d2["tools_used"]
            assert d2["action_result"]["hold"]["hold_created"] is True
            assert "temporary hold" in d2["reply"].lower()
            assert "not a confirmed booking" in d2["reply"].lower()
            assert d2["claim_recorded"] is not None
            assert d2["claim_recorded"]["verification_status"] == "VERIFIED"

            # Timeline recorded events
            tl = await client.get(f"/api/conversations/{sess['session_id']}/timeline", headers=headers)
            assert tl.status_code == 200
            assert len(tl.json()["events"]) >= 4

            # T7: Returning customer flow (Priya Nair)
            s_priya = await client.post(
                "/api/conversations",
                json={"phone": "+919800000102", "name": "Priya Nair", "channel": "chat"},
            )
            p_sess = s_priya.json()
            m_ret = await client.post(
                f"/api/conversations/{p_sess['session_id']}/messages",
                headers={"X-Session-Token": p_sess["session_token"]},
                json={"text": "Hi, what is my booking status?"},
            )
            assert m_ret.status_code == 200
            assert "BK_0900_PRIYA" in m_ret.json()["reply"]

            # T9: Unanswered question logs knowledge gap
            m_gap = await client.post(
                f"/api/conversations/{sess['session_id']}/messages",
                headers=headers,
                json={"text": "Do you allow pet dogs on the riverside camp?"},
            )
            assert m_gap.status_code == 200
            assert "log_unanswered" in m_gap.json()["tools_used"]
            assert m_gap.json()["action_result"]["knowledge_gap"]["status"] == "PENDING"
    finally:
        await mongo.close()
