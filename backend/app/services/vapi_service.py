import asyncio
import hmac
import json
import re
import secrets
import time
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import quote

import httpx
import jwt
from fastapi import HTTPException
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from app.core.config import get_settings
from app.core.logging import get_logger
from app.core.security import hash_token
from app.db.mongo import get_db
from app.models.schemas import VapiVoiceSessionRequest
from app.orchestrator.receptionist import orchestrator
from app.services.session_service import session_service
from app.services.voice_moderation import (
    ModerationUnavailable, authorized_voice_action, classify_transcript, normalize_transcript,
)

logger = get_logger("okghumo.vapi")
VAPI_API = "https://api.vapi.ai"
TOOL_NAME = "ask_okghumo"
START_WINDOW = timedelta(minutes=2)
TOOL_TIMEOUT = 15
RECENT_TRANSCRIPT = timedelta(seconds=30)
MUTATION_RETRY_WINDOW = timedelta(seconds=60)
CALL_FIELDS = {
    "_id": 0, "call_id": 1, "vapi_call_id": 1, "status": 1, "created_at": 1,
    "started_at": 1, "ended_at": 1, "ended_reason": 1, "transcript": 1, "history": 1,
}


async def start_call(body: VapiVoiceSessionRequest, origin: str) -> dict:
    settings = get_settings()
    if not body.consent_given:
        raise HTTPException(403, "Voice consent is required to start a call.")
    if not settings.vapi_configured:
        raise HTTPException(503, "Voice calling is currently unavailable. You can use web chat.")
    web_origin = settings.vapi_web_origin.strip()
    allowed_origins = [web_origin] if web_origin else settings.cors_origin_list
    if origin not in allowed_origins or origin == "*":
        raise HTTPException(403, "Voice calling is unavailable from this site.")

    # An unverified phone number must not grant access to a returning customer's history.
    session = await session_service.create_session(
        operator_id=settings.default_operator_id,
        phone=None if settings.is_production else body.phone,
        name=body.name,
        channel="voice",
    )
    now = datetime.now(timezone.utc)
    launch = secrets.token_urlsafe(32)
    expires = now + START_WINDOW
    db = get_db()
    await db.customer_sessions.update_one(
        {"session_id": session["session_id"]},
        {"$set": {
            "customer_name": session["customer_name"],
            "consent_voice_recorded": True,
            "consent_lang": body.consent_lang,
            "consent_recorded_at": now,
        }},
    )
    await db.voice_calls.insert_one({
        "operator_id": session["operator_id"],
        "call_id": session["session_id"],
        "lead_id": session["lead_id"],
        "voice_provider": "VAPI",
        "consent_given": True,
        "consent_lang": body.consent_lang,
        "launch_hash": hash_token(launch),
        "launch_expires_at": expires,
        "status": "QUEUED",
        "created_at": now,
        "updated_at": now,
    })
    assistant_id = settings.vapi_assistant_id.strip()
    public_token = jwt.encode(
        {
            "orgId": settings.vapi_org_id.strip(),
            "exp": expires,
            "token": {
                "tag": "public",
                "restrictions": {"allowedOrigins": [origin], "allowedAssistantIds": [assistant_id]},
            },
        },
        settings.vapi_private_api_key.strip(),
        algorithm="HS256",
    )
    return {
        "session_id": session["session_id"],
        "session_token": session["session_token"],
        "lead_id": session["lead_id"],
        "assistant_id": assistant_id,
        "public_token": public_token,
        "variables": {
            "okghumoLaunch": launch,
            "preferredLanguage": body.consent_lang,
        },
    }


async def call_details(session_id: str, token: str | None) -> dict:
    session = await session_service.validate_session(session_id, token)
    call = await get_db().voice_calls.find_one(
        {"operator_id": session["operator_id"], "call_id": session_id, "voice_provider": "VAPI"},
        CALL_FIELDS,
    )
    if not call:
        raise HTTPException(404, "Voice call not found.")
    created = call["created_at"]
    if created.tzinfo is None:
        created = created.replace(tzinfo=timezone.utc)
    if call["status"] == "QUEUED" and datetime.now(timezone.utc) - created > START_WINDOW:
        call["status"] = "EXPIRED"
    return call


def verify_signature(body: bytes, timestamp: str, signature: str) -> None:
    secret = get_settings().vapi_webhook_secret.strip()
    if len(secret) < 32 or not timestamp.isascii() or not timestamp.isdecimal() or len(timestamp) != 13:
        raise HTTPException(401, "Invalid Vapi signature.")
    if abs(time.time() - int(timestamp) / 1000) > 300:
        raise HTTPException(401, "Expired Vapi signature.")
    expected = hmac.digest(secret.encode(), timestamp.encode() + b"." + body, "sha256").hex()
    if len(signature) != 64 or not signature.isascii() or not hmac.compare_digest(expected, signature):
        raise HTTPException(401, "Invalid Vapi signature.")


async def vapi_api(method: str, path: str, **kwargs: Any) -> dict:
    async with httpx.AsyncClient(
        base_url=VAPI_API,
        headers={"Authorization": f"Bearer {get_settings().vapi_private_api_key.strip()}"},
        timeout=10,
    ) as client:
        response = await client.request(method, path, **kwargs)
        response.raise_for_status()
        return response.json()


async def _bind_call(provider_call: dict, now: datetime) -> dict | None:
    settings = get_settings()
    provider_id = provider_call["id"]
    calls = get_db().voice_calls
    identity = {"operator_id": settings.default_operator_id, "voice_provider": "VAPI"}
    call = await calls.find_one({**identity, "vapi_call_id": provider_id})
    if call:
        return call

    launch = _launch_value(provider_call)
    if not launch or not all(provider_call.get(field) for field in ("type", "assistantId", "createdAt")):
        # Some server messages carry an abbreviated call object.
        try:
            provider_call = await vapi_api("GET", f"/call/{quote(provider_id, safe='')}")
        except httpx.HTTPStatusError as exc:
            if exc.response.status_code == 404:
                return None
            raise
        if not isinstance(provider_call, dict):
            return None
        launch = _launch_value(provider_call)
    if not isinstance(launch, str) or len(launch) != 43:
        return None
    if provider_call.get("type") != "webCall" or provider_call.get("assistantId") != settings.vapi_assistant_id.strip():
        return None
    if provider_call.get("orgId") and provider_call["orgId"] != settings.vapi_org_id.strip():
        return None

    try:
        return await calls.find_one_and_update(
            {
                **identity,
                "launch_hash": hash_token(launch),
                # A signed Vapi event can be delayed. The provider creation time still must be within the launch window.
                "launch_expires_at": {"$gte": _date(provider_call.get("createdAt")) or now},
                "$or": [{"vapi_call_id": {"$exists": False}}, {"vapi_call_id": provider_id}],
            },
            {"$set": {"vapi_call_id": provider_id}, "$unset": {"launch_hash": ""}},
            return_document=ReturnDocument.AFTER,
        ) or await calls.find_one({**identity, "vapi_call_id": provider_id})
    except DuplicateKeyError:
        return await calls.find_one({**identity, "vapi_call_id": provider_id})


def _launch_value(provider_call: dict) -> str | None:
    overrides = provider_call.get("assistantOverrides")
    variables = overrides.get("variableValues") if isinstance(overrides, dict) else None
    value = variables.get("okghumoLaunch") if isinstance(variables, dict) else None
    return value if isinstance(value, str) else None


def _date(value: Any) -> datetime | None:
    if isinstance(value, datetime):
        return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value
    if isinstance(value, str):
        try:
            date = datetime.fromisoformat(value.replace("Z", "+00:00"))
            if date.tzinfo is not None:
                return date
        except ValueError:
            return None
    return None


def _spoken_turns(message: dict) -> list[dict]:
    artifact = message.get("artifact")
    history = artifact.get("messages") if isinstance(artifact, dict) else None
    if not isinstance(history, list):
        return []
    return [
        {"role": turn["role"], "text": turn["message"]}
        for turn in history
        if isinstance(turn, dict) and turn.get("role") in ("user", "bot", "assistant")
        and isinstance(turn.get("message"), str) and turn["message"].strip()
    ]


async def _moderation_error(call: dict, spoken_text: str) -> str | None:
    category = await classify_transcript(spoken_text)
    if category == "allow":
        return None
    updated = await get_db().voice_calls.find_one_and_update(
        {"call_id": call["call_id"], "operator_id": call["operator_id"]},
        {"$inc": {"moderation_strikes": 1}},
        return_document=ReturnDocument.AFTER,
        projection={"moderation_strikes": 1},
    )
    strikes = updated["moderation_strikes"]
    if strikes >= get_settings().vapi_abuse_strike_limit:
        return "Booking tools are restricted for this call. Please contact staff for assistance."
    if category == "personal_abuse":
        if strikes == 1:
            return "Easy, yaar. Let's keep it friendly. What can I help you plan?"
        return "I can help with your trip when we keep the conversation respectful."
    return "I can't help with that request. I can help with general trip questions."


async def _reserve_voice_mutation(call: dict, spoken_text: str) -> bool:
    now = datetime.now(timezone.utc)
    field = f"voice_mutation_attempts.{hash_token(' '.join(_speech_words(spoken_text)))}"
    updated = await get_db().voice_calls.update_one(
        {
            "operator_id": call["operator_id"], "call_id": call["call_id"],
            "status": {"$nin": ["ENDED", "FAILED"]},
            "$or": [{field: {"$exists": False}}, {field: {"$lt": now - MUTATION_RETRY_WINDOW}}],
        },
        {"$set": {field: now}},
    )
    return bool(updated.modified_count)


async def _tool_result(call: dict, item: dict, spoken_text: str | None) -> dict:
    tool_id = item["id"]
    function = item.get("function") or {}
    args = function.get("arguments") or {}
    if isinstance(args, str):
        try:
            args = json.loads(args)
        except ValueError:
            args = {}
    utterance = args.get("utterance") if isinstance(args, dict) else None
    if (
        function.get("name") != TOOL_NAME or not isinstance(utterance, str)
        or set(args) != {"utterance"} or not 1 <= len(utterance.strip()) <= 2000
    ):
        return {"toolCallId": tool_id, "error": "Unsupported tool or invalid utterance."}
    events = get_db().voice_events
    key = {"call_id": call["call_id"], "event_id": tool_id}
    if call["status"] in {"ENDED", "FAILED"}:
        previous = await events.find_one(key)
        return (previous or {}).get("result") or {"toolCallId": tool_id, "error": "This voice call has ended."}
    try:
        await events.insert_one({
            **key, "operator_id": call["operator_id"], "event_type": "vapi.tool",
            "created_at": datetime.now(timezone.utc),
        })
    except DuplicateKeyError:
        previous = await events.find_one(key)
        return (previous or {}).get("result") or {
            "toolCallId": tool_id, "error": "This request was already submitted. Do not repeat the action.",
        }

    result = {"toolCallId": tool_id}
    settings = get_settings()
    strikes = call.get("moderation_strikes", 0)
    try:
        if strikes >= settings.vapi_abuse_strike_limit:
            result["error"] = "Booking tools are restricted for this call. Please contact staff for assistance."
        elif not isinstance(spoken_text, str) or not 1 <= len(spoken_text.strip()) <= 2000:
            result["error"] = "I could not verify the latest spoken request. Please repeat it briefly."
        else:
            error = await _moderation_error(call, spoken_text)
            action = authorized_voice_action(spoken_text)
            if error:
                result["error"] = error
            elif _speech_words(spoken_text) != _speech_words(utterance):
                result["error"] = "I could not verify the latest spoken request. Please repeat it briefly."
            elif action != "read" and not await _reserve_voice_mutation(call, spoken_text):
                result["error"] = "That booking change was already requested or this call ended. Check its status before trying again."
            else:
                response = await asyncio.wait_for(orchestrator.handle_message(
                    operator_id=call["operator_id"],
                    session_id=call["call_id"],
                    lead_id=call["lead_id"],
                    text=spoken_text.strip(),
                    channel="voice",
                    request_key=tool_id,
                    lang_override=call["consent_lang"],
                    authorized_voice_action=action,
                ), timeout=TOOL_TIMEOUT)
                result["result"] = response.get("spoken_reply") or response["reply"]
    except ModerationUnavailable:
        result["error"] = "I could not verify that request. Please contact staff for help."
    except Exception as exc:
        logger.warning("Vapi tool failed for session %s (%s)", call["call_id"], type(exc).__name__)
        result["error"] = "The booking desk could not verify the result. Ask the guest to check with staff before retrying."

    await events.update_one(key, {"$set": {"result": result}})
    logger.info("Vapi booking tool completed call=%s success=%s", call.get("vapi_call_id"), "result" in result)
    return result


def _speech_words(text: str) -> list[str]:
    return re.findall(r"[\w\u0900-\u097f]+(?:'[\w]+)?", normalize_transcript(text))


def _latest_speech(message: dict, call: dict, now: datetime) -> str | None:
    for turn in reversed(_spoken_turns(message)):
        if turn["role"] == "user":
            return turn["text"]
    received = _date(call.get("latest_transcript_at"))
    if received and now - RECENT_TRANSCRIPT <= received <= now:
        return call.get("latest_transcript")
    return None


async def handle_event(message: dict) -> dict:
    event = message.get("type")
    is_transcript = event in ("transcript", 'transcript[transcriptType="final"]')
    if is_transcript and (
        message.get("role") != "user"
        or (event == "transcript" and message.get("transcriptType") != "final")
    ):
        return {}
    if not is_transcript and event not in {"status-update", "end-of-call-report", "tool-calls"}:
        return {}
    provider_call = message.get("call")
    provider_id = provider_call.get("id") if isinstance(provider_call, dict) else None
    if not isinstance(provider_id, str) or not provider_id or len(provider_id) > 128:
        raise HTTPException(422, "Vapi call identifier required.")
    items = message.get("toolCallList") if event == "tool-calls" else []
    if not isinstance(items, list) or len(items) > 8 or not all(
        isinstance(item, dict) and isinstance(item.get("id"), str) and 0 < len(item["id"]) <= 128
        and isinstance(item.get("function"), dict) for item in items
    ):
        raise HTTPException(422, "Invalid Vapi tool calls.")

    now = datetime.now(timezone.utc)
    try:
        call = await _bind_call(provider_call, now)
    except (httpx.HTTPError, ValueError) as exc:
        logger.warning("Vapi call lookup failed (%s)", type(exc).__name__)
        raise HTTPException(502, "Vapi call lookup unavailable.") from exc
    if not call:
        if items:
            return {"results": [{"toolCallId": item["id"], "error": "Open a consented voice call from OkGhumo."} for item in items]}
        return {}
    if event == "tool-calls":
        spoken_text = _latest_speech(message, call, now)
        if len(items) > 1:
            return {"results": [
                {"toolCallId": item["id"], "error": "Please send one booking desk request per spoken turn."}
                for item in items
            ]}
        return {"results": [await _tool_result(call, item, spoken_text) for item in items]}

    status = message.get("status") or provider_call.get("status")
    identity = {"operator_id": call["operator_id"], "call_id": call["call_id"]}
    if is_transcript:
        transcript = message.get("transcript")
        if isinstance(transcript, str) and transcript.strip():
            captured = now
            timestamp = message.get("timestamp")
            if type(timestamp) in (int, float):
                lower = (now - RECENT_TRANSCRIPT).timestamp() * 1000
                upper = (now + timedelta(seconds=5)).timestamp() * 1000
                if not lower <= timestamp <= upper:
                    return {}
                captured = min(now, datetime.fromtimestamp(timestamp / 1000, tz=timezone.utc))
            identity["status"] = {"$nin": ["ENDED", "FAILED"]}
            identity["$or"] = [
                {"latest_transcript_at": {"$exists": False}},
                {"latest_transcript_at": {"$lt": captured}},
            ]
            # Preserve an overlong turn as an explicit denial instead of reusing the previous turn.
            await get_db().voice_calls.update_one(identity, {"$set": {
                "latest_transcript": transcript if len(transcript) <= 2000 else None,
                "latest_transcript_at": captured,
            }})
        return {}

    updates: dict[str, Any] = {"updated_at": now}
    started = _date(message.get("startedAt") or provider_call.get("startedAt"))
    if started:
        updates["started_at"] = started
    if event == "end-of-call-report" or status == "ended":
        reason = message.get("endedReason") or provider_call.get("endedReason")
        if isinstance(reason, str):
            updates["ended_reason"] = reason[:256]
        failure_reason = isinstance(reason, str) and any(
            marker in reason.lower() for marker in ("error", "failed", "assistant-join-timed-out", "did-not-give-microphone")
        )
        updates["status"] = "FAILED" if failure_reason else "ENDED"
        updates["ended_at"] = _date(message.get("endedAt") or provider_call.get("endedAt")) or now
        if event == "end-of-call-report":
            artifact = message.get("artifact")
            transcript = artifact.get("transcript") if isinstance(artifact, dict) else None
            history = _spoken_turns(message)
            transcript = transcript if isinstance(transcript, str) else ""
            if not transcript.strip() and history:
                transcript = "\n".join(
                    f"{'Caller' if turn['role'] == 'user' else 'Oki'}: {turn['text']}" for turn in history
                )
            identity["report_received_at"] = {"$exists": False}
            if transcript.strip():
                # A report with spoken turns can repair an earlier empty report.
                identity.pop("report_received_at")
                identity["$or"] = [{"report_received_at": {"$exists": False}}, {"transcript": ""}]
            updates["transcript"] = transcript.strip()
            updates["history"] = history
            updates["report_received_at"] = now
        else:
            identity["status"] = {"$nin": ["ENDED", "FAILED"]}
    elif status == "in-progress":
        identity["status"] = "QUEUED"
        updates.update(status="ACTIVE", started_at=started or now)
    else:
        return {}
    changes = {"$set": updates}
    if "ended_at" in updates:
        changes["$unset"] = {"latest_transcript": "", "latest_transcript_at": ""}
    written = await get_db().voice_calls.update_one(identity, changes)
    if event == "end-of-call-report" and written.modified_count:
        logger.info("Vapi report stored call=%s transcript_characters=%d", provider_id, len(updates["transcript"]))
    return {}
