from fastapi import APIRouter, Cookie, Depends, Header, HTTPException, Request, Response
from pydantic import BaseModel

from ..services.auth import (
    AUTH_COOKIE_NAME,
    _load_auth_state,
    check_login_rate_limit,
    clear_login_failures,
    configure_passcode,
    create_access_token,
    extract_bearer_or_cookie,
    is_auth_enabled,
    record_login_failure,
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


def _is_secure_request(request: Request | None) -> bool:
    if request is None:
        return False
    if request.url.scheme == "https":
        return True
    forwarded = (request.headers.get("x-forwarded-proto") or "").split(",")[0].strip().lower()
    return forwarded == "https"


def _client_rate_key(request: Request) -> str:
    forwarded_for = (request.headers.get("x-forwarded-for") or "").split(",")[0].strip()
    if forwarded_for:
        return forwarded_for
    return (request.client.host if request.client else "unknown") or "unknown"


def _set_auth_cookie(response: Response, token: str, request: Request | None = None) -> None:
    response.set_cookie(
        key=AUTH_COOKIE_NAME,
        value=token,
        max_age=30 * 24 * 3600,
        httponly=True,
        secure=_is_secure_request(request),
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
def login(payload: LoginRequest, request: Request, response: Response):
    if not is_auth_enabled():
        token = create_access_token("owner")
        return {"access_token": token, "role": "owner", "auth_enabled": False}
    rate_key = _client_rate_key(request)
    check_login_rate_limit(rate_key)
    role = verify_login_passcode(payload.passcode.strip())
    if not role:
        record_login_failure(rate_key)
        raise HTTPException(status_code=401, detail="家庭口令错误")
    clear_login_failures(rate_key)
    token = create_access_token(role)
    _set_auth_cookie(response, token, request)
    return {"access_token": token, "role": role, "auth_enabled": True}


@router.post("/logout")
def logout(response: Response):
    response.delete_cookie(key=AUTH_COOKIE_NAME, path="/")
    return {"ok": True}


@router.post("/setup")
def setup_auth(payload: AuthSetupRequest, request: Request, response: Response, _ctx: dict = Depends(require_owner)):
    try:
        res = configure_passcode(
            payload.owner_passcode,
            payload.member_passcode,
            payload.enabled,
            payload.clear_member_passcode,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    clear_login_failures()
    token = create_access_token("owner") if res["enabled"] else ""
    if token:
        _set_auth_cookie(response, token, request)
    else:
        response.delete_cookie(key=AUTH_COOKIE_NAME, path="/")
    return {**res, "access_token": token}
