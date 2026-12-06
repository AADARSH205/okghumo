from functools import lru_cache
from typing import List
from pydantic import AliasChoices, Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_env: str = "development"
    app_mode: str = "SIMULATED"  # SIMULATED | LIVE
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"
    cors_origin_regex: str = r"https://okghumo[a-z0-9-]*\.vercel\.app"

    mongo_uri: str = Field(
        default="mongodb://127.0.0.1:27017/?replicaSet=rs0",
        validation_alias=AliasChoices("MONGO_URI", "MONGODB_URI"),
    )
    mongo_db_name: str = "okghumo_demo"
    demo_mongo_uri: str = ""
    demo_mongo_db_name: str = ""
    allow_demo_reset: bool = Field(
        default=False,
        validation_alias=AliasChoices("ALLOW_DEMO_RESET"),
    )

    internal_api_key: str = "okghumo-dev-internal-tool-key-2026"
    jwt_secret: str = "okghumo-dev-jwt-secret-key-2026-32bytes"
    jwt_algorithm: str = "HS256"
    jwt_expire_minutes: int = 720

    owner_username: str = "owner"
    owner_password: str = "okghumo-demo-pass"

    default_operator_id: str = "OP_GANGA_RAPIDS"
    hold_ttl_minutes: int = 15
    bookable_window_days: int = 30
    tool_timeout_seconds: float = 3.0

    gemini_api_key: str = ""
    disable_gemini: bool = Field(
        default=False,
        validation_alias=AliasChoices("OKGHUMO_DISABLE_GEMINI", "DISABLE_GEMINI"),
    )
    gemini_model: str = "gemini-3.5-flash-lite"
    gemini_live_model: str = "gemini-2.5-flash-native-audio-preview-12-2025"
    groq_api_key: str = ""
    groq_model: str = "openai/gpt-oss-20b"
    groq_stt_model: str = "whisper-large-v3-turbo"

    voice_provider: str = "LIVEKIT"
    voice_webhook_secret: str = "okghumo-dev-voice-webhook-secret-2026"
    use_gemini_live: bool = False
    livekit_url: str = ""
    livekit_api_key: str = ""
    livekit_api_secret: str = ""
    vapi_private_api_key: str = ""
    vapi_org_id: str = ""
    vapi_assistant_id: str = ""
    vapi_webhook_secret: str = ""
    vapi_web_origin: str = ""
    vapi_webhook_url: str = ""
    vapi_webhook_credential_id: str = ""
    vapi_moderation_profanity: str = "idiot,stupid,moron,bewakoof,bevakoof,bakwaas,बेवकूफ"
    vapi_abuse_strike_limit: int = Field(default=3, ge=2, le=10)
    deepgram_api_key: str = ""
    cartesia_api_key: str = ""
    cartesia_voice_id: str = "228ba45f-710c-4a62-8425-7a0090965239"
    max_audio_upload_bytes: int = 10 * 1024 * 1024
    stt_timeout_seconds: float = 10.0
    tts_timeout_seconds: float = 10.0
    voice_turn_timeout_seconds: float = 15.0

    whatsapp_business_number: str = "+918511838237"
    whatsapp_provider: str = "SIMULATED"  # SIMULATED | META | TWILIO
    whatsapp_verify_token: str = "okghumo-dev-whatsapp-verify-2026"
    whatsapp_webhook_secret: str = "okghumo-dev-whatsapp-webhook-secret-2026"
    whatsapp_access_token: str = ""
    whatsapp_phone_number_id: str = ""
    whatsapp_graph_api_version: str = "v21.0"
    twilio_account_sid: str = ""
    twilio_auth_token: str = ""
    twilio_whatsapp_from: str = "whatsapp:+14155238886"

    @property
    def is_production(self) -> bool:
        return self.app_env.strip().lower() == "production" or self.app_mode.strip().upper() == "LIVE"

    @property
    def cors_origin_list(self) -> List[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def livekit_configured(self) -> bool:
        return bool(
            self.livekit_url.strip()
            and self.livekit_api_key.strip()
            and self.livekit_api_secret.strip()
        )

    @property
    def vapi_configured(self) -> bool:
        return bool(
            self.vapi_private_api_key.strip()
            and self.vapi_org_id.strip()
            and self.vapi_assistant_id.strip()
            and len(self.vapi_webhook_secret.strip()) >= 32
        )

    @property
    def whatsapp_meta_configured(self) -> bool:
        return bool(self.whatsapp_access_token.strip() and self.whatsapp_phone_number_id.strip())

    @property
    def whatsapp_twilio_configured(self) -> bool:
        return bool(self.twilio_account_sid.strip() and self.twilio_auth_token.strip())

    @property
    def whatsapp_configured(self) -> bool:
        return self.whatsapp_meta_configured or self.whatsapp_twilio_configured

    @property
    def llm_configured(self) -> bool:
        return bool((self.gemini_api_key.strip() and not self.disable_gemini) or self.groq_api_key.strip())


_DEV_INSECURE_DEFAULTS = {
    "OWNER_PASSWORD": {"", "okghumo-demo-pass", "changeme", "password", "admin"},
    "JWT_SECRET": {"", "okghumo-dev-jwt-secret-key-2026-32bytes"},
    "INTERNAL_API_KEY": {"", "okghumo-dev-internal-tool-key-2026"},
    "VOICE_WEBHOOK_SECRET": {"", "okghumo-dev-voice-webhook-secret-2026"},
    "WHATSAPP_VERIFY_TOKEN": {"", "okghumo-dev-whatsapp-verify-2026"},
    "WHATSAPP_WEBHOOK_SECRET": {"", "okghumo-dev-whatsapp-webhook-secret-2026"},
}


def validate_production_security(settings: Settings) -> None:
    """Fail closed in production if required secrets are missing, weak, reused, or using dev defaults."""
    if not settings.is_production:
        return

    errors: List[str] = []
    if not settings.owner_username.strip():
        errors.append("OWNER_USERNAME is missing")

    checks = [
        ("OWNER_PASSWORD", settings.owner_password.strip(), 12),
        ("JWT_SECRET", settings.jwt_secret.strip(), 32),
        ("INTERNAL_API_KEY", settings.internal_api_key.strip(), 24),
        ("VOICE_WEBHOOK_SECRET", settings.voice_webhook_secret.strip(), 24),
        ("WHATSAPP_VERIFY_TOKEN", settings.whatsapp_verify_token.strip(), 12),
        ("WHATSAPP_WEBHOOK_SECRET", settings.whatsapp_webhook_secret.strip(), 24),
    ]
    for name, val, min_len in checks:
        if val in _DEV_INSECURE_DEFAULTS[name] or len(val) < min_len:
            errors.append(f"{name} is missing, uses a development default, or is shorter than {min_len} chars")

    distinct_secrets = [
        settings.jwt_secret.strip(),
        settings.internal_api_key.strip(),
        settings.voice_webhook_secret.strip(),
        settings.whatsapp_webhook_secret.strip(),
    ]
    if len(set(distinct_secrets)) != len(distinct_secrets):
        errors.append("JWT_SECRET, INTERNAL_API_KEY, VOICE_WEBHOOK_SECRET, and WHATSAPP_WEBHOOK_SECRET must be distinct")

    if any((settings.vapi_private_api_key, settings.vapi_org_id, settings.vapi_assistant_id, settings.vapi_webhook_secret)):
        if not settings.vapi_configured:
            errors.append("Vapi requires VAPI_PRIVATE_API_KEY, VAPI_ORG_ID, VAPI_ASSISTANT_ID and a 32-character VAPI_WEBHOOK_SECRET")
        if settings.vapi_webhook_secret.strip() in [*distinct_secrets, settings.vapi_private_api_key.strip()]:
            errors.append("VAPI_WEBHOOK_SECRET must be distinct")

    if any(o == "*" for o in settings.cors_origin_list) or not settings.cors_origin_list:
        errors.append("CORS_ORIGINS must specify explicit trusted origins (no wildcard '*') in production")

    if errors:
        raise RuntimeError("Production security validation failed: " + "; ".join(errors))


@lru_cache
def get_settings() -> Settings:
    return Settings()
