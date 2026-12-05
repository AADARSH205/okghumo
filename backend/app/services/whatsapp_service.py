import hashlib
import hmac
import re
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional
from urllib.parse import quote
from xml.sax.saxutils import escape as xml_escape

import httpx
from fastapi import HTTPException, status

from app.core.config import get_settings
from app.core.logging import get_logger
from app.db.mongo import get_db
from app.orchestrator.receptionist import orchestrator
from app.services.session_service import session_service
from app.services.timeline_service import timeline_service
from app.services.triage_service import triage_service

logger = get_logger("okghumo.whatsapp")


def normalize_whatsapp_phone(raw_phone: str) -> str:
    """Normalize wa.me, Twilio ('whatsapp:+91...'), or bare phone strings to E.164 ('+91...')."""
    cleaned = re.sub(r"^whatsapp:", "", (raw_phone or "").strip(), flags=re.IGNORECASE)
    digits = re.sub(r"\D", "", cleaned)
    if not digits:
        return "+919999900099"
    if len(digits) == 10:
        return f"+91{digits}"
    return f"+{digits}"


def digits_only_phone(raw_phone: str) -> str:
    return re.sub(r"\D", "", normalize_whatsapp_phone(raw_phone))


def build_wa_me_url(phone: str, text: Optional[str] = None) -> str:
    digits = digits_only_phone(phone)
    base = f"https://wa.me/{digits}"
    if text and text.strip():
        return f"{base}?text={quote(text.strip())}"
    return base


class WhatsAppService:
    def get_readiness(self) -> Dict[str, Any]:
        settings = get_settings()
        provider = "SIMULATED"
        if settings.whatsapp_meta_configured:
            provider = "META"
        elif settings.whatsapp_twilio_configured:
            provider = "TWILIO"

        if settings.whatsapp_configured and settings.app_mode.upper() == "LIVE":
            mode = "LIVE"
        elif settings.whatsapp_configured:
            mode = "CONFIGURED"
        else:
            mode = "SIMULATED"

        norm_business = normalize_whatsapp_phone(settings.whatsapp_business_number)
        return {
            "mode": mode,
            "provider": provider,
            "configured": settings.whatsapp_configured,
            "meta_configured": settings.whatsapp_meta_configured,
            "twilio_configured": settings.whatsapp_twilio_configured,
            "business_number": norm_business,
            "wa_me_base": build_wa_me_url(norm_business),
            "dnc_safe_channel": True,
        }

    def verify_meta_challenge(
        self,
        *,
        hub_mode: Optional[str],
        hub_verify_token: Optional[str],
        hub_challenge: Optional[str],
    ) -> str:
        settings = get_settings()
        if (
            hub_mode == "subscribe"
            and hub_verify_token
            and hmac.compare_digest(hub_verify_token, settings.whatsapp_verify_token)
        ):
            return hub_challenge or ""
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Invalid WhatsApp webhook verification token.",
        )

    def verify_meta_signature(self, raw_body: bytes, signature_header: Optional[str]) -> bool:
        settings = get_settings()
        secret = settings.whatsapp_webhook_secret.strip()
        if not secret or not signature_header or not signature_header.startswith("sha256="):
            return False
        expected = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
        provided = signature_header.split("=", 1)[1].strip()
        return hmac.compare_digest(expected, provided)

    async def _get_or_create_whatsapp_session(
        self,
        *,
        operator_id: str,
        phone: str,
        name: str,
    ) -> Dict[str, Any]:
        db = get_db()
        norm_phone = normalize_whatsapp_phone(phone)
        lead = await db.leads.find_one({"operator_id": operator_id, "phone": norm_phone})
        if lead:
            existing_sess = await db.customer_sessions.find_one(
                {"operator_id": operator_id, "lead_id": lead["lead_id"], "channel": "whatsapp"},
                sort=[("last_active_at", -1)],
            )
            if existing_sess:
                await db.customer_sessions.update_one(
                    {"session_id": existing_sess["session_id"]},
                    {"$set": {"last_active_at": datetime.now(timezone.utc)}},
                )
                return {
                    "session_id": existing_sess["session_id"],
                    "lead_id": lead["lead_id"],
                    "operator_id": operator_id,
                    "customer_name": lead.get("name", name),
                    "phone": norm_phone,
                    "channel": "whatsapp",
                }

        created = await session_service.create_session(
            operator_id=operator_id,
            phone=norm_phone,
            name=name or "WhatsApp Guest",
            channel="whatsapp",
        )
        return {
            **created,
            "phone": norm_phone,
        }

    async def send_provider_message(self, *, to_phone: str, body_text: str) -> Dict[str, Any]:
        """Deliver outbound WhatsApp text via Meta Cloud API, Twilio, or deterministic simulation."""
        settings = get_settings()
        norm_to = normalize_whatsapp_phone(to_phone)

        if settings.whatsapp_meta_configured and settings.app_mode.upper() == "LIVE":
            url = (
                f"https://graph.facebook.com/{settings.whatsapp_graph_api_version}/"
                f"{settings.whatsapp_phone_number_id.strip()}/messages"
            )
            payload = {
                "messaging_product": "whatsapp",
                "recipient_type": "individual",
                "to": digits_only_phone(norm_to),
                "type": "text",
                "text": {"preview_url": False, "body": body_text},
            }
            try:
                async with httpx.AsyncClient(timeout=6.0) as client:
                    resp = await client.post(
                        url,
                        headers={"Authorization": f"Bearer {settings.whatsapp_access_token.strip()}"},
                        json=payload,
                    )
                    resp.raise_for_status()
                    data = resp.json()
                    provider_msg_id = (
                        ((data.get("messages") or [{}])[0]).get("id")
                        or f"wamid.{uuid.uuid4().hex[:16]}"
                    )
                    return {
                        "delivered": True,
                        "provider": "META",
                        "is_simulated": False,
                        "provider_message_id": provider_msg_id,
                    }
            except Exception as exc:
                logger.warning("Meta WhatsApp send failed, recording fallback state: %s", exc)
                return {
                    "delivered": False,
                    "provider": "META",
                    "is_simulated": False,
                    "error": str(exc),
                }

        if settings.whatsapp_twilio_configured and settings.app_mode.upper() == "LIVE":
            sid = settings.twilio_account_sid.strip()
            url = f"https://api.twilio.com/2010-04-01/Accounts/{sid}/Messages.json"
            from_addr = settings.twilio_whatsapp_from.strip()
            if not from_addr.startswith("whatsapp:"):
                from_addr = f"whatsapp:{normalize_whatsapp_phone(from_addr)}"
            try:
                async with httpx.AsyncClient(timeout=6.0) as client:
                    resp = await client.post(
                        url,
                        auth=(sid, settings.twilio_auth_token.strip()),
                        data={
                            "From": from_addr,
                            "To": f"whatsapp:{norm_to}",
                            "Body": body_text,
                        },
                    )
                    resp.raise_for_status()
                    data = resp.json()
                    return {
                        "delivered": True,
                        "provider": "TWILIO",
                        "is_simulated": False,
                        "provider_message_id": data.get("sid") or f"SM{uuid.uuid4().hex[:16]}",
                    }
            except Exception as exc:
                logger.warning("Twilio WhatsApp send failed, recording fallback state: %s", exc)
                return {
                    "delivered": False,
                    "provider": "TWILIO",
                    "is_simulated": False,
                    "error": str(exc),
                }

        return {
            "delivered": True,
            "provider": "SIMULATED",
            "is_simulated": True,
            "provider_message_id": f"sim_wa_{uuid.uuid4().hex[:12]}",
            "deep_link": build_wa_me_url(norm_to, body_text),
        }

    async def handle_inbound_message(
        self,
        *,
        from_phone: str,
        text: str,
        profile_name: str = "WhatsApp Guest",
        message_id: Optional[str] = None,
        operator_id: Optional[str] = None,
        provider: str = "SIMULATED",
        send_outbound_reply: bool = False,
    ) -> Dict[str, Any]:
        db = get_db()
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id
        now = datetime.now(timezone.utc)
        norm_phone = normalize_whatsapp_phone(from_phone)
        msg_id = (message_id or "").strip() or f"wamid_{uuid.uuid4().hex[:12]}"

        # Idempotency check across webhook retries
        existing = await db.whatsapp_events.find_one({"operator_id": op_id, "message_id": msg_id})
        if existing:
            return {
                "status": "duplicate_ignored",
                "message_id": msg_id,
                "from_phone": norm_phone,
                "result": existing.get("result"),
            }

        sess = await self._get_or_create_whatsapp_session(
            operator_id=op_id,
            phone=norm_phone,
            name=profile_name,
        )

        orch_res = await orchestrator.handle_message(
            operator_id=op_id,
            session_id=sess["session_id"],
            lead_id=sess["lead_id"],
            text=text.strip(),
            channel="whatsapp",
            request_key=msg_id,
        )

        delivery = None
        if send_outbound_reply and orch_res.get("reply"):
            delivery = await self.send_provider_message(
                to_phone=norm_phone,
                body_text=orch_res["reply"],
            )

        result_payload = {
            "session_id": sess["session_id"],
            "lead_id": sess["lead_id"],
            "customer_name": sess["customer_name"],
            "from_phone": norm_phone,
            "channel": "whatsapp",
            "provider": provider,
            "reply": orch_res["reply"],
            "tools_used": orch_res["tools_used"],
            "action_result": orch_res["action_result"],
            "claim_recorded": orch_res["claim_recorded"],
            "delivery": delivery,
        }

        await db.whatsapp_events.insert_one({
            "operator_id": op_id,
            "message_id": msg_id,
            "from_phone": norm_phone,
            "provider": provider,
            "text": text.strip(),
            "result": result_payload,
            "created_at": now,
        })

        return {
            "status": "processed",
            "message_id": msg_id,
            **result_payload,
        }

    async def parse_and_handle_meta_webhook(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        """Parse Meta WhatsApp Cloud API webhook notification payload and process text/interactive turns."""
        processed: List[Dict[str, Any]] = []
        entries = payload.get("entry") or []
        for entry in entries:
            for change in entry.get("changes") or []:
                value = change.get("value") or {}
                contacts = value.get("contacts") or []
                contact_names: Dict[str, str] = {}
                for c in contacts:
                    wa_id = str(c.get("wa_id") or "")
                    cname = ((c.get("profile") or {}).get("name")) or "WhatsApp Guest"
                    if wa_id:
                        contact_names[wa_id] = cname

                for msg in value.get("messages") or []:
                    from_wa = str(msg.get("from") or "")
                    msg_id = str(msg.get("id") or f"wamid_{uuid.uuid4().hex[:12]}")
                    msg_type = msg.get("type")
                    text_body = ""
                    if msg_type == "text":
                        text_body = str((msg.get("text") or {}).get("body") or "").strip()
                    elif msg_type == "interactive":
                        inter = msg.get("interactive") or {}
                        btn_reply = inter.get("button_reply") or inter.get("list_reply") or {}
                        text_body = str(btn_reply.get("title") or btn_reply.get("id") or "").strip()
                    elif msg_type == "button":
                        text_body = str((msg.get("button") or {}).get("text") or "").strip()

                    if from_wa and text_body:
                        res = await self.handle_inbound_message(
                            from_phone=from_wa,
                            text=text_body,
                            profile_name=contact_names.get(from_wa, "WhatsApp Guest"),
                            message_id=msg_id,
                            provider="META",
                            send_outbound_reply=True,
                        )
                        processed.append(res)

        return {
            "status": "ok",
            "processed_count": len(processed),
            "messages": processed,
        }

    def build_twiml_reply(self, reply_text: str) -> str:
        safe_body = xml_escape(reply_text or "")
        return f'<?xml version="1.0" encoding="UTF-8"?><Response><Message>{safe_body}</Message></Response>'

    async def send_owner_dispatch(
        self,
        *,
        owner_username: str,
        operator_id: Optional[str] = None,
        lead_id: Optional[str] = None,
        triage_id: Optional[str] = None,
        to_phone: Optional[str] = None,
        text: str,
        template_name: Optional[str] = None,
    ) -> Dict[str, Any]:
        """DNC-safe outbound WhatsApp dispatch from the Saturday Command Center."""
        db = get_db()
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id
        now = datetime.now(timezone.utc)

        triage_doc = None
        lead_doc = None

        if triage_id:
            triage_doc = await db.triage_items.find_one({"operator_id": op_id, "triage_id": triage_id})
            if not triage_doc:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Triage item not found.")
            lead_id = lead_id or triage_doc["lead_id"]

        if lead_id:
            lead_doc = await db.leads.find_one({"operator_id": op_id, "lead_id": lead_id})
            if not lead_doc:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Customer lead not found.")
        elif to_phone:
            norm_lookup = normalize_whatsapp_phone(to_phone)
            lead_doc = await db.leads.find_one({"operator_id": op_id, "phone": norm_lookup})

        target_phone = normalize_whatsapp_phone(
            to_phone
            or (lead_doc["phone"] if lead_doc else "")
            or (triage_doc["customer_phone"] if triage_doc else "")
        )
        if not target_phone or target_phone == "+919999900099":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Valid customer phone or lead_id is required for WhatsApp dispatch.",
            )

        delivery = await self.send_provider_message(to_phone=target_phone, body_text=text.strip())
        resolved_lead_id = lead_doc["lead_id"] if lead_doc else (lead_id or "LEAD_EXTERNAL")

        if triage_doc:
            await db.triage_items.update_one(
                {"_id": triage_doc["_id"]},
                {"$set": {"status": "RESOLVED", "assigned_to": owner_username, "updated_at": now}},
            )

        await timeline_service.record_event(
            operator_id=op_id,
            session_id=(triage_doc or {}).get("session_id") or f"SES_WA_OWNER_{resolved_lead_id}",
            lead_id=resolved_lead_id,
            channel="whatsapp",
            event_type="owner_intervention",
            actor="owner",
            content=f"[WhatsApp Dispatch] {text.strip()}",
            metadata={
                "to_phone": target_phone,
                "template_name": template_name,
                "dnc_compliant": True,
                "do_not_call_guest": bool(lead_doc and lead_doc.get("do_not_call")),
                "delivery": delivery,
                "owner": owner_username,
            },
        )

        await triage_service.log_owner_action(
            operator_id=op_id,
            owner_username=owner_username,
            action_type="WHATSAPP_DISPATCH",
            target_id=triage_id or resolved_lead_id,
            note=f"WhatsApp sent to {target_phone}: {text.strip()[:120]}",
            is_simulated=bool(delivery.get("is_simulated", True)),
            metadata={"to_phone": target_phone, "provider": delivery.get("provider")},
        )

        return {
            "status": "SENT" if delivery.get("delivered") else "QUEUED_LINK",
            "channel": "whatsapp",
            "dnc_compliant": True,
            "to_phone": target_phone,
            "lead_id": resolved_lead_id,
            "triage_id": triage_id,
            "triage_status": "RESOLVED" if triage_doc else None,
            "wa_me_url": build_wa_me_url(target_phone, text.strip()),
            "delivery": delivery,
            "sent_at": now.isoformat(),
        }


whatsapp_service = WhatsAppService()
