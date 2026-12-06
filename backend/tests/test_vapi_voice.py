import asyncio
import hmac
import json
import time
from datetime import datetime, timezone
from unittest.mock import AsyncMock

import jwt
import pytest
from httpx import ASGITransport, AsyncClient
from pymongo.errors import ServerSelectionTimeoutError

from app.core.config import get_settings
from app.db.mongo import get_db, mongo
from app.main import app
from app.models.schemas import ModifyHoldRequest, ValidateAndHoldRequest
from app.services import vapi_service
from app.services.hold_service import hold_service
from app.services.seed_service import reset_and_seed_demo_data
from configure_vapi import assistant_config
from vapi_qa import disconnected_target, simulation_body

ORIGIN = "http://localhost:5173"
HOOK = "/api/webhooks/vapi/browser"


def signed(message, secret, *, age_seconds=0):
    body = json.dumps({"message": message}).encode()
    timestamp = str(int((time.time() - age_seconds) * 1000))
    signature = hmac.digest(secret.encode(), timestamp.encode() + b"." + body, "sha256").hex()
    return {"content": body, "headers": {"x-timestamp": timestamp, "x-signature": signature}}


def test_saved_assistant_configuration():
    cfg = assistant_config("https://api.example.com/api/webhooks/vapi/browser", "test-credential")
    assert cfg["server"] == cfg["model"]["tools"][0]["server"]
    assert cfg["model"]["tools"][0]["function"]["name"] == "ask_okghumo"
    assert cfg["artifactPlan"]["recordingEnabled"] is False
    assert cfg["artifactPlan"]["transcriptPlan"]["enabled"] is True
    assert cfg["stopSpeakingPlan"]["voiceSeconds"] > 0
    assert cfg["firstMessageInterruptionsEnabled"] is True
    assert "user-interrupted" in cfg["clientMessages"]
    assert "fallbackPlan" not in cfg["voice"]
    assert {"end-of-call-report", "status-update", "tool-calls", "transcript"} == set(cfg["serverMessages"])


def test_hosted_qa_has_no_live_callbacks_or_unmocked_tools():
    assert not disconnected_target()["assistant"]["model"]["tools"]
    body = simulation_body("synthetic-personality", "voice", 2)
    assistant = body["target"]["assistant"]
    assert not assistant["serverMessages"]
    assert "server" not in assistant
    tool = assistant["model"]["tools"][0]
    assert "server" not in tool
    assert all(sim["scenario"]["toolMocks"][0]["toolName"] == tool["function"]["name"]
               and sim["scenario"]["toolMocks"][0]["enabled"] for sim in body["simulations"])


@pytest.mark.asyncio
async def test_storage_failure_returns_retryable_status(monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "vapi_webhook_secret", "unique-vapi-hmac-secret-for-tests")
    for function in ("start_call", "call_details", "handle_event"):
        monkeypatch.setattr(vapi_service, function, AsyncMock(side_effect=ServerSelectionTimeoutError("private host")))
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        requests = (
            await client.post("/api/voice/vapi/session", json={"name": "QA guest", "consent_given": True}),
            await client.get("/api/voice/vapi/session/qa-session"),
            await client.post(HOOK, **signed({"type": "end-of-call-report"}, settings.vapi_webhook_secret)),
        )
        for response in requests:
            assert response.status_code == 503
            assert "private host" not in response.text


@pytest.mark.asyncio
async def test_parallel_voice_launches_obey_admission_budget(monkeypatch):
    async def simulated_launch(*_):
        await asyncio.sleep(0)
        return {"session_id": "synthetic-launch"}

    launch = AsyncMock(side_effect=simulated_launch)
    monkeypatch.setattr(vapi_service, "start_call", launch)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        requests = await asyncio.gather(*(
            client.post("/api/voice/vapi/session", json={"name": "QA guest", "consent_given": True},
                        headers={"X-Forwarded-For": "198.51.100.249"})
            for _ in range(24)
        ))
    assert launch.await_count == 6
    assert sum(response.status_code == 200 for response in requests) == 6
    assert sum(response.status_code == 429 for response in requests) == 18


@pytest.mark.asyncio
async def test_vapi_consent_scoped_launch_booking_and_signed_call_report(monkeypatch):
    settings = get_settings()
    for name, value in {
        "vapi_private_api_key": "vapi-private-key-only-for-tests-123",
        "vapi_org_id": "00000000-0000-4000-8000-000000000001",
        "vapi_assistant_id": "00000000-0000-4000-8000-000000000002",
        "vapi_webhook_secret": "unique-vapi-hmac-secret-for-tests",
        "cors_origins": ORIGIN,
        "disable_gemini": True,
        "groq_api_key": "",
    }.items():
        monkeypatch.setattr(settings, name, value)
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            launch_headers = {"Origin": ORIGIN, "X-Forwarded-For": "198.51.100.81"}
            outcome = await client.get("/api/health/ready")
            assert outcome.json()["voice_vapi"]["configured"] is True
            assert settings.vapi_private_api_key not in outcome.text

            body = {"phone": "+919800001999", "name": "Vapi guest", "consent_lang": "auto"}
            denied = await client.post("/api/voice/vapi/session", json={**body, "consent_given": False}, headers=launch_headers)
            assert denied.status_code == 403
            origin_denied = await client.post("/api/voice/vapi/session", json={**body, "consent_given": True})
            assert origin_denied.status_code == 403
            launched = await client.post("/api/voice/vapi/session", json={**body, "consent_given": True}, headers=launch_headers)
            assert launched.status_code == 200
            assert launched.headers["cache-control"] == "no-store"
            launch = launched.json()
            claims = jwt.decode(launch["public_token"], settings.vapi_private_api_key, algorithms=["HS256"])
            assert claims["orgId"] == settings.vapi_org_id
            assert claims["token"] == {
                "tag": "public",
                "restrictions": {"allowedAssistantIds": [settings.vapi_assistant_id], "allowedOrigins": [ORIGIN]},
            }
            assert launch["variables"]["preferredLanguage"] == "auto"
            assert settings.vapi_private_api_key not in launched.text

            call = {
                "id": "vapi-test-call",
                "type": "webCall",
                "assistantId": settings.vapi_assistant_id,
                "orgId": settings.vapi_org_id,
                "createdAt": datetime.now(timezone.utc).isoformat(),
                "assistantOverrides": {"variableValues": launch["variables"]},
            }
            event = {"type": "status-update", "status": "in-progress", "call": call}
            assert (await client.post(HOOK, json={"message": event})).status_code == 401
            expired = signed(event, settings.vapi_webhook_secret, age_seconds=400)
            assert (await client.post(HOOK, **expired)).status_code == 401
            forged = signed(event, settings.vapi_webhook_secret)
            forged["content"] += b" "
            assert (await client.post(HOOK, **forged)).status_code == 401
            assert (await client.post(HOOK, **signed(event, settings.vapi_webhook_secret))).status_code == 200

            other = {**call, "id": "second-call-with-same-launch"}
            assert (await client.post(HOOK, **signed({**event, "call": other}, settings.vapi_webhook_secret))).status_code == 200
            stored = await get_db().voice_calls.find_one({"call_id": launch["session_id"]})
            assert stored["vapi_call_id"] == call["id"]
            assert stored["status"] == "ACTIVE"
            assert "launch_hash" not in stored

            tool_call = {
                "type": "tool-calls",
                "call": {"id": call["id"]},
                "artifact": {"messages": [
                    {"role": "user", "message": "4 logon ke liye Saturday 10:30 AM rafting hold kar do"}
                ]},
                "toolCallList": [{
                    "id": "vapi-tool-booking",
                    "function": {
                        "name": "ask_okghumo",
                        "arguments": {"utterance": "4 logon ke liye Saturday 10:30 AM rafting hold kar do"},
                    },
                }],
            }
            tool_request = signed(tool_call, settings.vapi_webhook_secret)
            result = await client.post(HOOK, **tool_request)
            assert result.status_code == 200
            assert result.json()["results"][0]["toolCallId"] == "vapi-tool-booking"
            assert "result" in result.json()["results"][0], result.text
            hold = await get_db().holds.find_one({"lead_id": launch["lead_id"]})
            assert hold
            negated = "Do not cancel my hold"
            denied = {
                **tool_call,
                "artifact": {"messages": [{"role": "user", "message": negated}]},
                "toolCallList": [{
                    "id": "denied-cancel",
                    "function": {"name": "ask_okghumo", "arguments": {"utterance": negated}},
                }],
            }
            blocked = await client.post(HOOK, **signed(denied, settings.vapi_webhook_secret))
            assert "did not change" in blocked.json()["results"][0]["result"]
            after_denial = await get_db().holds.find_one({"hold_id": hold["hold_id"]})
            assert after_denial["status"] == hold["status"]
            assert (await hold_service.cancel_hold(hold["hold_id"], lead_id="OTHER_GUEST"))["cancelled"] is False
            resize = await hold_service.modify_hold(ModifyHoldRequest(
                call_id="other-guest-session", request_key="resize", hold_id=hold["hold_id"], new_party_size=5,
            ), lead_id="OTHER_GUEST")
            assert resize["modified"] is False
            wrong_activity = await hold_service.validate_and_hold(ValidateAndHoldRequest(
                call_id="other-guest-session", request_key="wrong-activity", phone="+919800001998",
                activity_id="ACT_BUNGEE_83M", slot_id=hold["slot_id"], seats=1, ages=[25], weights=[65],
            ))
            assert wrong_activity["status"] == "SLOT_ACTIVITY_MISMATCH"
            duplicate = await client.post(HOOK, **tool_request)
            assert duplicate.json() == result.json()
            repeated = {**tool_call, "toolCallList": [
                {**tool_call["toolCallList"][0], "id": "second-tool-id-same-utterance"}
            ]}
            resisted = await client.post(HOOK, **signed(repeated, settings.vapi_webhook_secret))
            assert "already requested" in resisted.json()["results"][0]["error"]
            assert await get_db().holds.count_documents({"lead_id": launch["lead_id"]}) == 1

            report = {
                "type": "end-of-call-report", "call": {"id": call["id"]},
                "endedReason": "customer-ended-call",
                "artifact": {"transcript": "Customer: Namaste", "messages": [
                    {"role": "system", "message": "private instructions"},
                    {"role": "user", "message": "Namaste"},
                ]},
            }
            assert (await client.post(HOOK, **signed(report, settings.vapi_webhook_secret))).status_code == 200
            assert (await client.post(HOOK, **signed(event, settings.vapi_webhook_secret))).status_code == 200
            path = f"/api/voice/vapi/session/{launch['session_id']}"
            assert (await client.get(path)).status_code == 401
            assert (await client.get(path, headers={"X-Session-Token": "another-session"})).status_code == 403
            details = await client.get(path, headers={"X-Session-Token": launch["session_token"]})
            assert details.headers["cache-control"] == "no-store"
            assert details.json()["status"] == "ENDED"
            assert details.json()["transcript"] == "Customer: Namaste"
            assert details.json()["history"] == [{"role": "user", "text": "Namaste"}]
    finally:
        await mongo.close()
