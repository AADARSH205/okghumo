import hashlib
import hmac
import secrets
from datetime import datetime, timedelta, timezone
from typing import Optional

import jwt
from fastapi import Header, HTTPException, Query, status

from app.core.config import get_settings


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def generate_session_token() -> str:
    return secrets.token_urlsafe(32)


def create_owner_jwt(username: str, operator_id: str) -> str:
    settings = get_settings()
    now = datetime.now(timezone.utc)
    payload = {
        "sub": username,
        "role": "owner",
        "operator_id": operator_id,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=settings.jwt_expire_minutes)).timestamp()),
    }
    return jwt.encode(payload, settings.jwt_secret, algorithm=settings.jwt_algorithm)


def decode_owner_jwt(token: str) -> dict:
    settings = get_settings()
    try:
        payload = jwt.decode(
            token,
            settings.jwt_secret,
            algorithms=[settings.jwt_algorithm],
        )
    except jwt.PyJWTError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired owner token.",
        ) from exc
    if payload.get("role") != "owner":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Owner authorization required.",
        )
    return payload


def require_owner(authorization: Optional[str] = Header(default=None)) -> dict:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Owner Bearer token required.",
        )
    token = authorization.split(" ", 1)[1].strip()
    return decode_owner_jwt(token)


def require_tool_or_owner(
    x_api_key: Optional[str] = Header(default=None, alias="X-API-Key"),
    authorization: Optional[str] = Header(default=None),
) -> dict:
    settings = get_settings()
    if x_api_key and hmac.compare_digest(x_api_key, settings.internal_api_key):
        return {"role": "tool_caller", "operator_id": settings.default_operator_id}
    if authorization and authorization.lower().startswith("bearer "):
        return decode_owner_jwt(authorization.split(" ", 1)[1].strip())
    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Valid X-API-Key or owner Bearer token required.",
    )


def require_api_key(x_api_key: Optional[str] = Header(default=None, alias="X-API-Key")) -> str:
    settings = get_settings()
    if not x_api_key or not hmac.compare_digest(x_api_key, settings.internal_api_key):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Valid X-API-Key header required.",
        )
    return x_api_key


def parse_ws_subprotocol_token(
    header_value: Optional[str],
    expected_prefix: str,
) -> tuple[Optional[str], Optional[str]]:
    """Extract (token, accepted_subprotocol) from Sec-WebSocket-Protocol '<prefix>, <token>'."""
    if not header_value:
        return None, None
    protocols = [p.strip() for p in header_value.split(",") if p.strip()]
    if len(protocols) >= 2 and protocols[0] == expected_prefix and protocols[1]:
        return protocols[1], protocols[0]
    return None, None


def verify_webhook_auth(
    x_webhook_secret: Optional[str] = Header(default=None, alias="X-Webhook-Secret"),
    x_api_key: Optional[str] = Header(default=None, alias="X-API-Key"),
    authorization: Optional[str] = Header(default=None),
    secret: Optional[str] = Query(default=None),
) -> dict:
    settings = get_settings()
    if x_webhook_secret and hmac.compare_digest(x_webhook_secret, settings.voice_webhook_secret):
        return {"role": "voice_webhook", "operator_id": settings.default_operator_id}
    if secret and hmac.compare_digest(secret, settings.voice_webhook_secret):
        return {"role": "voice_webhook", "operator_id": settings.default_operator_id}
    if x_api_key and hmac.compare_digest(x_api_key, settings.internal_api_key):
        return {"role": "tool_caller", "operator_id": settings.default_operator_id}
    if authorization and authorization.lower().startswith("bearer "):
        return decode_owner_jwt(authorization.split(" ", 1)[1].strip())
    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Authenticated webhook secret, API key, or owner token required.",
    )
