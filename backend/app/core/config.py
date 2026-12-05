from functools import lru_cache
from typing import List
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

    mongo_uri: str = "mongodb://127.0.0.1:27017/?replicaSet=rs0"
    mongo_db_name: str = "okghumo_demo"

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
    gemini_model: str = "gemini-2.5-flash"
    groq_api_key: str = ""
    groq_model: str = "llama-3.3-70b-versatile"

    bolna_api_key: str = ""
    bolna_agent_id: str = ""
    bolna_webhook_secret: str = "okghumo-dev-bolna-webhook-secret-2026"
    bolna_base_url: str = "https://api.bolna.ai"

    @property
    def cors_origin_list(self) -> List[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def bolna_configured(self) -> bool:
        return bool(self.bolna_api_key.strip() and self.bolna_agent_id.strip())

    @property
    def llm_configured(self) -> bool:
        return bool(self.gemini_api_key.strip() or self.groq_api_key.strip())


@lru_cache
def get_settings() -> Settings:
    return Settings()
