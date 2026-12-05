from fastapi import APIRouter, Depends
from pydantic import BaseModel

from app.core.config import get_settings
from app.core.security import require_owner
from app.db.mongo import get_db
from app.services.seed_service import reset_and_seed_demo_data

router = APIRouter(prefix="/api/demo", tags=["demo"])


class WeatherToggleRequest(BaseModel):
    river_status: str = "WARNING_HOLD"  # OPEN | WARNING_HOLD | MONSOON_CLOSED


@router.post("/reset")
async def reset_demo(owner: dict = Depends(require_owner)):
    return await reset_and_seed_demo_data()


@router.post("/weather")
async def toggle_weather(body: WeatherToggleRequest, owner: dict = Depends(require_owner)):
    db = get_db()
    settings = get_settings()
    op_id = owner.get("operator_id") or settings.default_operator_id
    await db.operators.update_one(
        {"operator_id": op_id},
        {"$set": {"river_status": body.river_status}},
    )
    return {"status": "updated", "river_status": body.river_status}
