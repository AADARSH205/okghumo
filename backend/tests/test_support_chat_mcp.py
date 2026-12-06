import pytest
from httpx import ASGITransport, AsyncClient

from app.core.config import get_settings
from app.db.mongo import mongo
from app.main import app
from app.services.seed_service import reset_and_seed_demo_data


@pytest.mark.asyncio
async def test_support_chat_flow_and_admin_reply():
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        settings = get_settings()
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            init = (await client.post("/api/support_chat", json={"customer_name": "Tester"})).json()
            cid, tok = init["id"], init["chat_token"]
            assert init["messages"][0]["sender_type"] == "assistant"

            # wrong token rejected
            bad = await client.post(
                f"/api/support_chat/{cid}/messages", headers={"X-Chat-Token": "nope"}, json={"content": "hi"}
            )
            assert bad.status_code == 403

            r = await client.post(
                f"/api/support_chat/{cid}/messages",
                headers={"X-Chat-Token": tok},
                json={"content": "Please hold 4 seats for 10:30 AM rafting", "client_msg_id": "m1"},
            )
            assert r.status_code == 200
            body = r.json()
            assert "validate_and_hold" in body["assistant_message"]["tools_used"]

            dup = await client.post(
                f"/api/support_chat/{cid}/messages",
                headers={"X-Chat-Token": tok},
                json={"content": "Please hold 4 seats for 10:30 AM rafting", "client_msg_id": "m1"},
            )
            assert dup.json()["deduplicated"] is True

            # admin side
            login = await client.post(
                "/api/auth/login", json={"username": settings.owner_username, "password": settings.owner_password}
            )
            h = {"Authorization": f"Bearer {login.json()['access_token']}"}
            assert (await client.get("/api/admin/chats")).status_code == 401
            chats = (await client.get("/api/admin/chats", headers=h)).json()["chats"]
            target_chat = next(c for c in chats if c["id"] == cid)
            assert target_chat["message_count"] >= 3
            assert target_chat["unread"] is True
            assert target_chat["last_message_preview"] is not None
            assert target_chat["last_message_sender"] == "assistant"

            rep = await client.post(
                f"/api/admin/chats/{cid}/messages", headers=h, json={"content": "Hello from base camp", "pause_ai": True}
            )
            assert rep.json()["message"]["sender_type"] == "admin"
            detail = (await client.get(f"/api/admin/chats/{cid}", headers=h)).json()
            assert detail["ai_autopilot"] is False

            chats_after = (await client.get("/api/admin/chats", headers=h)).json()["chats"]
            target_after = next(c for c in chats_after if c["id"] == cid)
            assert target_after["unread"] is False
            assert target_after["last_message_sender"] == "admin"

            # dashboard state & customer detail endpoints (parallelized queries)
            dash = await client.get("/api/dashboard/state", headers=h)
            assert dash.status_code == 200
            dash_body = dash.json()
            assert "metrics" in dash_body and "conversion_funnel" in dash_body and "bookings" in dash_body
            lead_id = target_after["lead_id"]
            cust = await client.get(f"/api/dashboard/customers/{lead_id}", headers=h)
            assert cust.status_code == 200
            cust_body = cust.json()
            assert cust_body["lead"]["lead_id"] == lead_id
            assert "timeline" in cust_body and "bookings" in cust_body
    finally:
        await mongo.close()


@pytest.mark.asyncio
async def test_mcp_endpoint_contract():
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            init = await client.post(
                "/api/mcp",
                json={"jsonrpc": "2.0", "id": 1, "method": "initialize",
                      "params": {"protocolVersion": "2025-11-25", "_meta": {"openai/locale": "en-IN"}}},
            )
            assert init.status_code == 200
            tools = (await client.post("/api/mcp", json={"jsonrpc": "2.0", "id": 2, "method": "tools/list"})).json()
            for t in tools["result"]["tools"]:
                a = t["annotations"]
                assert {"readOnlyHint", "destructiveHint", "openWorldHint"} <= set(a)
            call = await client.post(
                "/api/mcp",
                json={"jsonrpc": "2.0", "id": 3, "method": "tools/call",
                      "params": {"name": "evaluate_activity_safety",
                                 "arguments": {"activity_id": "ACT_BUNGEE_83M", "party_size": 1, "weights_kg": [38]},
                                 "_meta": {"openai/subject": "s1", "traceparent": "x"}}},
            )
            assert call.json()["result"]["structuredContent"]["decision"] == "BLOCKED"
            denied_mutation = await client.post(
                "/api/mcp",
                json={
                    "jsonrpc": "2.0",
                    "id": 31,
                    "method": "tools/call",
                    "params": {
                        "name": "create_seat_hold",
                        "arguments": {
                            "activity_id": "ACT_RAFTING_16KM",
                            "slot_id": "SLOT_RAF_1030",
                            "seats": 1,
                            "guest_name": "Unauthenticated caller",
                        },
                    },
                },
            )
            assert denied_mutation.json()["error"]["code"] == -32001
            v2 = await client.post(
                "/api/mcp", headers={"MCP-Protocol-Version": "2026-07-28"},
                json={"jsonrpc": "2.0", "id": 4, "method": "ping"},
            )
            assert v2.status_code == 400
    finally:
        await mongo.close()


def test_dashboard_ws_subprotocol_does_not_echo_jwt():
    from starlette.testclient import TestClient
    from app.core.security import create_owner_jwt

    settings = get_settings()
    token = create_owner_jwt(settings.owner_username, settings.default_operator_id)
    with TestClient(app) as client:
        with client.websocket_connect("/api/ws/dashboard", subprotocols=["okghumo-owner", token]) as ws:
            assert ws.accepted_subprotocol == "okghumo-owner"
            assert ws.accepted_subprotocol != token

