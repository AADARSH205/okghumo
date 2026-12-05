import hmac

from fastapi import APIRouter, Depends, HTTPException, status

from app.core.config import get_settings
from app.core.security import create_owner_jwt, require_owner
from app.models.schemas import LoginRequest, LoginResponse

router = APIRouter(prefix="/api/auth", tags=["auth"])


@router.post("/login", response_model=LoginResponse)
async def owner_login(body: LoginRequest):
    settings = get_settings()
    user_ok = hmac.compare_digest(body.username, settings.owner_username)
    pass_ok = hmac.compare_digest(body.password, settings.owner_password)
    if not (user_ok and pass_ok):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid owner credentials.",
        )
    # This deployment has a single configured operator. Accepting a client-supplied
    # operator id here would mint a JWT with an arbitrary tenant scope.
    operator_id = settings.default_operator_id
    token = create_owner_jwt(body.username, operator_id)
    return LoginResponse(
        access_token=token,
        owner_username=body.username,
        operator_id=operator_id,
    )


@router.get("/me")
async def owner_me(owner: dict = Depends(require_owner)):
    return {
        "username": owner["sub"],
        "role": owner["role"],
        "operator_id": owner["operator_id"],
    }
