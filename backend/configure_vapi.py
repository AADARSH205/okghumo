"""Create or update OkGhumo's dedicated Vapi web assistant."""
import asyncio
from urllib.parse import quote, urlsplit

import httpx

from app.core.config import get_settings
from app.services.vapi_personality import VAPI_GREETING, VAPI_PERSONALITY
from app.services.vapi_service import TOOL_NAME, vapi_api


def assistant_config(webhook_url: str, credential_id: str) -> dict:
    server = {"url": webhook_url, "credentialId": credential_id, "timeoutSeconds": 20}
    return {
        "name": "OkGhumo Voice Receptionist",
        "firstMessage": VAPI_GREETING,
        "firstMessageMode": "assistant-speaks-first",
        "firstMessageInterruptionsEnabled": True,
        "model": {
            "provider": "openai",
            "model": "gpt-5-mini",
            "maxTokens": 350,
            "messages": [{
                "role": "system",
                "content": VAPI_PERSONALITY,
            }],
            "tools": [{
                "type": "function",
                "server": server,
                "function": {
                    "name": TOOL_NAME,
                    "description": "Get OkGhumo's verified booking desk answer or carry out a guest-requested booking action.",
                    "parameters": {
                        "type": "object",
                            "additionalProperties": False,
                        "properties": {
                            "utterance": {"type": "string", "description": "The guest's latest spoken request or reply, without inventing details."},
                        },
                        "required": ["utterance"],
                    },
                },
            }, {"type": "endCall"}],
        },
        "transcriber": {"provider": "deepgram", "model": "nova-3", "language": "multi"},
        "voice": {
            "provider": "vapi", "voiceId": "Elliot", "version": "2", "language": "auto",
        },
        "backgroundSound": "off",
        "startSpeakingPlan": {"waitSeconds": 0.4},
        "stopSpeakingPlan": {"numWords": 0, "voiceSeconds": 0.25, "backoffSeconds": 0.8},
        "silenceTimeoutSeconds": 45,
        "maxDurationSeconds": 600,
        "clientMessages": ["transcript", "status-update", "user-interrupted"],
        "serverMessages": ["status-update", "transcript", "tool-calls", "end-of-call-report"],
        "artifactPlan": {
            "recordingEnabled": False,
            "videoRecordingEnabled": False,
            "loggingEnabled": False,
            "transcriptPlan": {"enabled": True},
        },
        "analysisPlan": {
            "summaryPlan": {"enabled": False},
            "successEvaluationPlan": {"enabled": False},
        },
        "server": server,
    }


async def main() -> None:
    settings = get_settings()
    url = settings.vapi_webhook_url.strip()
    webhook = urlsplit(url)
    credential = settings.vapi_webhook_credential_id.strip()
    if (
        webhook.scheme != "https" or not webhook.hostname or webhook.username or webhook.password
        or webhook.query or webhook.fragment or webhook.path != "/api/webhooks/vapi/browser"
        or not credential or not settings.vapi_private_api_key.strip()
        or len(settings.vapi_webhook_secret.strip()) < 32
    ):
        raise SystemExit("Set VAPI_PRIVATE_API_KEY, VAPI_WEBHOOK_CREDENTIAL_ID, VAPI_WEBHOOK_SECRET and a public HTTPS VAPI_WEBHOOK_URL ending in /api/webhooks/vapi/browser.")
    existing = settings.vapi_assistant_id.strip()
    try:
        payload = assistant_config(url, credential)
        if existing:
            assistant = await vapi_api("PATCH", f"/assistant/{quote(existing, safe='')}", json=payload)
        else:
            assistant = await vapi_api("POST", "/assistant", json=payload)
    except httpx.HTTPStatusError as exc:
        raise SystemExit(
            f"Vapi rejected assistant configuration (HTTP {exc.response.status_code}). Check the key, webhook credential, and assistant ID in the dashboard."
        ) from None
    except httpx.RequestError:
        raise SystemExit("Could not reach the Vapi API.") from None
    print(f"VAPI_ASSISTANT_ID={assistant['id']}")


if __name__ == "__main__":
    asyncio.run(main())
