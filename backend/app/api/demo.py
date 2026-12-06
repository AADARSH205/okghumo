from datetime import datetime, timezone
import uuid

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel

from app.core.config import get_settings
from app.core.logging import get_logger
from app.core.security import require_owner
from app.db.mongo import get_db
from app.services.seed_service import reset_and_seed_demo_data

_logger = get_logger("okghumo.demo")
router = APIRouter(prefix="/api/demo", tags=["demo"])


class WeatherToggleRequest(BaseModel):
    river_status: str = "WARNING_HOLD"  # OPEN | WARNING_HOLD | MONSOON_CLOSED


def _assert_demo_allowed(owner: dict, action: str) -> tuple[str, str]:
    settings = get_settings()
    if settings.is_production:
        _logger.warning(
            "Blocked %s attempt in production environment",
            action,
            extra={"actor": owner.get("sub"), "app_env": settings.app_env, "app_mode": settings.app_mode},
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Demo reset and simulation endpoints are disabled in production.",
        )
    if (
        settings.demo_mongo_uri.strip()
        and settings.demo_mongo_uri.strip() == settings.mongo_uri.strip()
        and (not settings.demo_mongo_db_name.strip() or settings.demo_mongo_db_name.strip() == settings.mongo_db_name.strip())
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="DEMO_MONGO_URI/DEMO_MONGO_DB_NAME must not point to the primary database.",
        )
    op_id = owner.get("operator_id") or settings.default_operator_id
    db_name = settings.demo_mongo_db_name.strip() or settings.mongo_db_name
    return op_id, db_name


@router.post("/reset")
async def reset_demo(owner: dict = Depends(require_owner)):
    op_id, db_name = _assert_demo_allowed(owner, "demo.reset")
    settings = get_settings()
    result = await reset_and_seed_demo_data(operator_id=op_id)
    db = get_db()
    await db.owner_actions.insert_one({
        "operator_id": op_id,
        "action_id": f"ACT_{uuid.uuid4().hex[:10].upper()}",
        "action_type": "DEMO_RESET",
        "actor": owner.get("sub", "owner"),
        "target_id": op_id,
        "notes": f"env={settings.app_env} mode={settings.app_mode} db={db_name} status={result.get('status')}",
        "created_at": datetime.now(timezone.utc),
    })
    _logger.info(
        "demo_reset_completed",
        extra={"actor": owner.get("sub"), "env": settings.app_env, "db": db_name, "operator_id": op_id},
    )
    return {**result, "environment": settings.app_env, "database": db_name}


@router.post("/weather")
async def toggle_weather(body: WeatherToggleRequest, owner: dict = Depends(require_owner)):
    op_id, db_name = _assert_demo_allowed(owner, "demo.weather")
    db = get_db()
    settings = get_settings()
    await db.operators.update_one(
        {"operator_id": op_id},
        {"$set": {"river_status": body.river_status}},
    )
    await db.owner_actions.insert_one({
        "operator_id": op_id,
        "action_id": f"ACT_{uuid.uuid4().hex[:10].upper()}",
        "action_type": "DEMO_WEATHER_SIMULATION",
        "actor": owner.get("sub", "owner"),
        "target_id": op_id,
        "notes": f"env={settings.app_env} db={db_name} river_status={body.river_status}",
        "created_at": datetime.now(timezone.utc),
    })
    return {"status": "updated", "river_status": body.river_status}
