from fastapi import APIRouter, Cookie, Depends, Header, HTTPException, Response
from pydantic import BaseModel

from ..services.auth import (
    AUTH_COOKIE_NAME,
    _load_auth_state,
    configure_passcode,
    create_access_token,
    extract_bearer_or_cookie,
    is_auth_enabled,
    require_owner,
    verify_access_token,
    verify_login_passcode,
)

router = APIRouter(prefix="/api/auth", tags=["auth"])


class LoginRequest(BaseModel):
    passcode: str


class AuthSetupRequest(BaseModel):
    enabled: bool = True
    owner_passcode: str = ""
    member_passcode: str = ""
    clear_member_passcode: bool = False


def _set_auth_cookie(response: Response, token: str) -> None:
    response.set_cookie(
        key=AUTH_COOKIE_NAME,
        value=token,
        max_age=30 * 24 * 3600,
        httponly=True,
        samesite="lax",
        path="/",
    )


@router.get("/status")
def auth_status(
    authorization: str | None = Header(default=None),
    renovation_auth: str | None = Cookie(default=None),
):
    state = _load_auth_state()
    enabled = bool(state.get("enabled", False))
    if not enabled:
        return {
            "auth_enabled": False,
            "authenticated": True,
            "role": "owner",
            "has_member_passcode": bool(state.get("member_hash")),
        }

    token = extract_bearer_or_cookie(authorization, renovation_auth)
    verified = verify_access_token(token) if token else None
    return {
        "auth_enabled": True,
        "authenticated": verified is not None,
        "role": verified["role"] if verified else None,
        "has_member_passcode": bool(state.get("member_hash")),
    }


@router.post("/login")
def login(payload: LoginRequest, response: Response):
    if not is_auth_enabled():
        token = create_access_token("owner")
        return {"access_token": token, "role": "owner", "auth_enabled": False}
    role = verify_login_passcode(payload.passcode.strip())
    if not role:
        raise HTTPException(status_code=401, detail="家庭口令错误")
    token = create_access_token(role)
    _set_auth_cookie(response, token)
    return {"access_token": token, "role": role, "auth_enabled": True}


@router.post("/logout")
def logout(response: Response):
    response.delete_cookie(key=AUTH_COOKIE_NAME, path="/")
    return {"ok": True}


@router.post("/setup")
def setup_auth(payload: AuthSetupRequest, response: Response, _ctx: dict = Depends(require_owner)):
    try:
        res = configure_passcode(
            payload.owner_passcode,
            payload.member_passcode,
            payload.enabled,
            payload.clear_member_passcode,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    token = create_access_token("owner") if res["enabled"] else ""
    if token:
        _set_auth_cookie(response, token)
    else:
        response.delete_cookie(key=AUTH_COOKIE_NAME, path="/")
    return {**res, "access_token": token}
