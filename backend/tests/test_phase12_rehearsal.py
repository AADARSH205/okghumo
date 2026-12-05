import asyncio

import pytest
from httpx import ASGITransport, AsyncClient

from app.core.config import get_settings
from app.db.mongo import mongo
from app.main import app


async def _run_full_8_moment_demo(client: AsyncClient) -> None:
    settings = get_settings()
    login = await client.post(
        "/api/auth/login",
        json={"username": settings.owner_username, "password": settings.owner_password},
    )
    assert login.status_code == 200
    owner_headers = {"Authorization": f"Bearer {login.json()['access_token']}"}

    # 1. Reset
    reset = await client.post("/api/demo/reset", headers=owner_headers)
    assert reset.status_code == 200

    # 2. New Hold (6 seats on SLOT_RAFT_1030)
    s_rohit = (
        await client.post(
            "/api/conversations",
            json={"phone": "+919800000103", "name": "Rohit Verma", "channel": "chat"},
        )
    ).json()
    r_headers = {"X-Session-Token": s_rohit["session_token"]}
    m_hold = await client.post(
        f"/api/conversations/{s_rohit['session_id']}/messages",
        headers=r_headers,
        json={"text": "Please hold 6 seats for 10:30 AM rafting"},
    )
    assert m_hold.json()["action_result"]["hold"]["hold_created"] is True

    # 3. 6-to-9 Group Resize
    m_resize = await client.post(
        f"/api/conversations/{s_rohit['session_id']}/messages",
        headers=r_headers,
        json={"text": "Resize my hold to 9 people"},
    )
    assert m_resize.json()["action_result"]["hold"]["seats"] == 9

    # 4. Race for last 3 seats (SLOT_RAFT_1300)
    s_r1 = (await client.post("/api/conversations", json={"phone": "+919800000801", "name": "R1"})).json()
    s_r2 = (await client.post("/api/conversations", json={"phone": "+919800000802", "name": "R2"})).json()
    res1, res2 = await asyncio.gather(
        client.post(
            f"/api/conversations/{s_r1['session_id']}/messages",
            headers={"X-Session-Token": s_r1["session_token"]},
            json={"text": "Hold 3 seats at 1:00 PM rafting"},
        ),
        client.post(
            f"/api/conversations/{s_r2['session_id']}/messages",
            headers={"X-Session-Token": s_r2["session_token"]},
            json={"text": "Hold 3 seats at 1:00 PM rafting"},
        ),
    )
    holds_ok = [
        x for x in (res1.json(), res2.json())
        if x["action_result"].get("hold", {}).get("hold_created") is True
    ]
    assert len(holds_ok) == 1

    # 5. Underweight block (38 kg bungee)
    s_kabir = (await client.post("/api/conversations", json={"phone": "+919800000105", "name": "Kabir Das"})).json()
    m_uw = await client.post(
        f"/api/conversations/{s_kabir['session_id']}/messages",
        headers={"X-Session-Token": s_kabir["session_token"]},
        json={"text": "Can I book 83m bungee? My weight is 38 kg."},
    )
    assert m_uw.json()["action_result"]["safety"]["decision"] == "BLOCKED"

    # 6. Pregnancy escalation
    s_meera = (await client.post("/api/conversations", json={"phone": "+919800000104", "name": "Meera Joshi"})).json()
    m_preg = await client.post(
        f"/api/conversations/{s_meera['session_id']}/messages",
        headers={"X-Session-Token": s_meera["session_token"]},
        json={"text": "Hi, I want rafting for 2 people, I am pregnant."},
    )
    assert m_preg.json()["action_result"]["safety"]["decision"] == "REVIEW"

    # 7. 3 PM Cancellation preview + execute
    prev = (
        await client.post(
            "/api/reschedules/preview",
            headers=owner_headers,
            json={"slot_id": "SLOT_RAFT_1500", "reason": "WEATHER / HIGH WATER"},
        )
    ).json()
    exe = (
        await client.post(
            f"/api/reschedules/{prev['job_id']}/execute",
            headers=owner_headers,
            json={"confirmation_text": prev["exact_confirmation_phrase"], "preview_version": prev["preview_version"]},
        )
    ).json()
    assert exe["status"] == "COMPLETED"

    # 8. Owner 8 PM Review (dashboard state, FAQ approval, claim verify)
    dash = await client.get("/api/dashboard/state", headers=owner_headers)
    assert dash.status_code == 200
    assert len(dash.json()["metrics"]) == 7


@pytest.mark.asyncio
async def test_phase12_two_full_demo_rehearsal_runs():
    await mongo.connect()
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            await _run_full_8_moment_demo(client)
            await _run_full_8_moment_demo(client)
    finally:
        await mongo.close()
