import hmac
from typing import Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status
from fastapi.responses import PlainTextResponse, Response

from app.core.config import get_settings
from app.core.security import decode_owner_jwt, require_owner
from app.models.schemas import WhatsAppInboundRequest, WhatsAppOutboundRequest
from app.services.whatsapp_service import whatsapp_service

router = APIRouter(tags=["whatsapp"])


def _verify_whatsapp_webhook_or_key(
    raw_body: bytes,
    x_hub_signature_256: Optional[str],
    x_webhook_secret: Optional[str],
    x_api_key: Optional[str],
    authorization: Optional[str],
) -> None:
    settings = get_settings()
    if x_hub_signature_256 and whatsapp_service.verify_meta_signature(raw_body, x_hub_signature_256):
        return
    if x_webhook_secret and hmac.compare_digest(x_webhook_secret, settings.whatsapp_webhook_secret):
        return
    if x_api_key and hmac.compare_digest(x_api_key, settings.internal_api_key):
        return
    if authorization and authorization.lower().startswith("bearer "):
        decode_owner_jwt(authorization.split(" ", 1)[1].strip())
        return
    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Valid Meta X-Hub-Signature-256, X-Webhook-Secret, X-API-Key, or owner token required.",
    )


@router.get("/api/whatsapp/readiness")
async def whatsapp_readiness():
    return whatsapp_service.get_readiness()


@router.post("/api/whatsapp/inbound")
async def whatsapp_demo_inbound(body: WhatsAppInboundRequest):
    """Customer/Demo simulator endpoint that routes an inbound WhatsApp message through the AI Receptionist."""
    settings = get_settings()
    return await whatsapp_service.handle_inbound_message(
        from_phone=body.from_phone,
        text=body.text,
        profile_name=body.profile_name,
        message_id=body.message_id,
        operator_id=settings.default_operator_id,
        provider="SIMULATED",
        send_outbound_reply=body.send_reply,
    )


@router.post("/api/whatsapp/send")
async def whatsapp_owner_send(
    body: WhatsAppOutboundRequest,
    owner: dict = Depends(require_owner),
):
    """DNC-safe outbound WhatsApp dispatch from the Saturday Command Center."""
    return await whatsapp_service.send_owner_dispatch(
        owner_username=owner["sub"],
        operator_id=owner.get("operator_id"),
        lead_id=body.lead_id,
        triage_id=body.triage_id,
        to_phone=body.to_phone,
        text=body.text,
        template_name=body.template_name,
    )


@router.get("/api/webhooks/whatsapp")
async def whatsapp_meta_verify(
    hub_mode: Optional[str] = Query(default=None, alias="hub.mode"),
    hub_verify_token: Optional[str] = Query(default=None, alias="hub.verify_token"),
    hub_challenge: Optional[str] = Query(default=None, alias="hub.challenge"),
):
    challenge = whatsapp_service.verify_meta_challenge(
        hub_mode=hub_mode,
        hub_verify_token=hub_verify_token,
        hub_challenge=hub_challenge,
    )
    return PlainTextResponse(content=challenge)


@router.post("/api/webhooks/whatsapp")
async def whatsapp_meta_webhook(
    request: Request,
    x_hub_signature_256: Optional[str] = Header(default=None, alias="X-Hub-Signature-256"),
    x_webhook_secret: Optional[str] = Header(default=None, alias="X-Webhook-Secret"),
    x_api_key: Optional[str] = Header(default=None, alias="X-API-Key"),
    authorization: Optional[str] = Header(default=None),
):
    raw_body = await request.body()
    _verify_whatsapp_webhook_or_key(
        raw_body,
        x_hub_signature_256=x_hub_signature_256,
        x_webhook_secret=x_webhook_secret,
        x_api_key=x_api_key,
        authorization=authorization,
    )
    payload = await request.json()
    return await whatsapp_service.parse_and_handle_meta_webhook(payload)


@router.post("/api/webhooks/whatsapp/twilio")
async def whatsapp_twilio_webhook(
    request: Request,
    x_webhook_secret: Optional[str] = Header(default=None, alias="X-Webhook-Secret"),
    x_api_key: Optional[str] = Header(default=None, alias="X-API-Key"),
    authorization: Optional[str] = Header(default=None),
):
    settings = get_settings()
    # Allow authenticated secret/key/owner OR configured Twilio webhook when APP_MODE=LIVE
    if not (
        (x_webhook_secret and hmac.compare_digest(x_webhook_secret, settings.whatsapp_webhook_secret))
        or (x_api_key and hmac.compare_digest(x_api_key, settings.internal_api_key))
        or (authorization and authorization.lower().startswith("bearer "))
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authenticated webhook secret, API key, or owner token required.",
        )
    if authorization and authorization.lower().startswith("bearer "):
        decode_owner_jwt(authorization.split(" ", 1)[1].strip())

    content_type = (request.headers.get("content-type") or "").lower()
    if "application/json" in content_type:
        data = await request.json()
    else:
        form = await request.form()
        data = dict(form)

    from_addr = str(data.get("From") or data.get("from") or "").strip()
    body_text = str(data.get("Body") or data.get("body") or "").strip()
    msg_sid = str(data.get("MessageSid") or data.get("SmsMessageSid") or "").strip() or None
    profile_name = str(data.get("ProfileName") or "WhatsApp Guest").strip()

    if not from_addr or not body_text:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Missing From or Body in Twilio WhatsApp payload.",
        )

    res = await whatsapp_service.handle_inbound_message(
        from_phone=from_addr,
        text=body_text,
        profile_name=profile_name,
        message_id=msg_sid,
        provider="TWILIO",
        send_outbound_reply=False,
    )
    reply_text = res.get("reply") or (res.get("result") or {}).get("reply") or ""
    twiml = whatsapp_service.build_twiml_reply(reply_text)
    return Response(content=twiml, media_type="application/xml")
