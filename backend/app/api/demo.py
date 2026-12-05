from fastapi import APIRouter, Depends

from app.core.security import require_owner
from app.services.seed_service import reset_and_seed_demo_data

router = APIRouter(prefix="/api/demo", tags=["demo"])


@router.post("/reset")
async def reset_demo(owner: dict = Depends(require_owner)):
    return await reset_and_seed_demo_data()
