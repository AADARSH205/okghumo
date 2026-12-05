import hashlib
import hmac
import json

import pytest
from httpx import ASGITransport, AsyncClient

from app.core.config import get_settings
from app.db.mongo import mongo
from app.main import app
from app.services.seed_service import reset_and_seed_demo_data


@pytest.mark.asyncio
async def test_whatsapp_webhook_and_dnc_dispatch():
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        settings = get_settings()

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            # 1. Readiness check
            ready = await client.get("/api/whatsapp/readiness")
            assert ready.status_code == 200
            r_data = ready.json()
            assert r_data["dnc_safe_channel"] is True
            assert "wa.me/" in r_data["wa_me_base"]

            # 2. Meta webhook GET verification challenge
            verify_ok = await client.get(
                "/api/webhooks/whatsapp",
                params={
                    "hub.mode": "subscribe",
                    "hub.verify_token": settings.whatsapp_verify_token,
                    "hub.challenge": "987654321",
                },
            )
            assert verify_ok.status_code == 200
            assert verify_ok.text == "987654321"

            verify_bad = await client.get(
                "/api/webhooks/whatsapp",
                params={
                    "hub.mode": "subscribe",
                    "hub.verify_token": "wrong-token",
                    "hub.challenge": "987654321",
                },
            )
            assert verify_bad.status_code == 403

            # 3. Demo/Frontend inbound WhatsApp turn creates a real 15-min hold
            inbound = await client.post(
                "/api/whatsapp/inbound",
                json={
                    "from_phone": "+919800000103",
                    "profile_name": "Rohit Verma",
                    "text": "Please hold 4 seats for 10:30 AM rafting",
                    "message_id": "wamid.test.hold.001",
                },
            )
            assert inbound.status_code == 200
            in_data = inbound.json()
            assert in_data["status"] == "processed"
            assert in_data["channel"] == "whatsapp"
            assert "validate_and_hold" in in_data["tools_used"]
            assert in_data["action_result"]["hold"]["hold_created"] is True

            # Idempotent retry of same message_id does not double-hold
            dup = await client.post(
                "/api/whatsapp/inbound",
                json={
                    "from_phone": "+919800000103",
                    "profile_name": "Rohit Verma",
                    "text": "Please hold 4 seats for 10:30 AM rafting",
                    "message_id": "wamid.test.hold.001",
                },
            )
            assert dup.status_code == 200
            assert dup.json()["status"] == "duplicate_ignored"

            # 4. Meta Cloud API signed POST webhook
            meta_payload = {
                "object": "whatsapp_business_account",
                "entry": [
                    {
                        "id": "WABA_1",
                        "changes": [
                            {
                                "field": "messages",
                                "value": {
                                    "contacts": [
                                        {"wa_id": "919800000105", "profile": {"name": "Kabir Das"}}
                                    ],
                                    "messages": [
                                        {
                                            "id": "wamid.meta.bungee.38kg",
                                            "from": "919800000105",
                                            "type": "text",
                                            "text": {"body": "Can I book 83m bungee? My weight is 38 kg."},
                                        }
                                    ],
                                },
                            }
                        ],
                    }
                ],
            }
            raw_bytes = json.dumps(meta_payload).encode("utf-8")
            sig = "sha256=" + hmac.new(
                settings.whatsapp_webhook_secret.encode("utf-8"),
                raw_bytes,
                hashlib.sha256,
            ).hexdigest()

            meta_resp = await client.post(
                "/api/webhooks/whatsapp",
                content=raw_bytes,
                headers={
                    "Content-Type": "application/json",
                    "X-Hub-Signature-256": sig,
                },
            )
            assert meta_resp.status_code == 200
            m_data = meta_resp.json()
            assert m_data["processed_count"] == 1
            assert m_data["messages"][0]["action_result"]["safety"]["decision"] == "BLOCKED"

            # 5. Twilio WhatsApp webhook returns valid TwiML XML
            twilio_resp = await client.post(
                "/api/webhooks/whatsapp/twilio",
                data={
                    "From": "whatsapp:+919800000102",
                    "Body": "Hi, what is my booking status?",
                    "ProfileName": "Priya Nair",
                    "MessageSid": "SM_TWILIO_001",
                },
                headers={"X-Webhook-Secret": settings.whatsapp_webhook_secret},
            )
            assert twilio_resp.status_code == 200
            assert "<Response><Message>" in twilio_resp.text
            assert "BK_0900_PRIYA" in twilio_resp.text

            # 6. DNC-safe owner WhatsApp dispatch succeeds even for Do-Not-Call guest (Vikram Singh)
            login_resp = await client.post(
                "/api/auth/login",
                json={"username": settings.owner_username, "password": settings.owner_password},
            )
            owner_token = login_resp.json()["access_token"]

            wa_send = await client.post(
                "/api/whatsapp/send",
                headers={"Authorization": f"Bearer {owner_token}"},
                json={
                    "triage_id": "TRG_VIKRAM_DNC",
                    "text": "Hi Vikram, high water update: your 3 PM raft group is safely shifted to Sun 9 AM.",
                },
            )
            assert wa_send.status_code == 200
            send_data = wa_send.json()
            assert send_data["dnc_compliant"] is True
            assert send_data["triage_status"] == "RESOLVED"
            assert "wa.me/919800000107" in send_data["wa_me_url"]
    finally:
        await mongo.close()
