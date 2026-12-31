import base64
import hashlib
import hmac
import json
import secrets
import time
from pathlib import Path
from fastapi import Cookie, Depends, Header, HTTPException

AUTH_COOKIE_NAME = "renovation_auth"

from ..config import settings
from ..models import Project
from ..schemas import ProjectOut

_AUTH_CACHE: dict[str, object] = {"path": None, "mtime_ns": None, "state": None}
_LOGIN_FAILURES: dict[str, list[float]] = {}
LOGIN_WINDOW_SECONDS = 300
LOGIN_MAX_ATTEMPTS = 5


def _auth_file_path() -> Path:
    return settings.upload_dir.parent / "auth.json"


def _hash_passcode(raw: str, salt: str) -> str:
    dk = hashlib.pbkdf2_hmac("sha256", raw.encode("utf-8"), salt.encode("utf-8"), 100_000)
    return base64.b64encode(dk).decode("ascii")


def _load_auth_state() -> dict:
    path = _auth_file_path()
    if path.exists():
        try:
            st = path.stat()
            if (
                _AUTH_CACHE["path"] == path
                and _AUTH_CACHE["mtime_ns"] == st.st_mtime_ns
                and isinstance(_AUTH_CACHE["state"], dict)
            ):
                return dict(_AUTH_CACHE["state"])
            loaded = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                loaded.setdefault("token_version", 1)
                _AUTH_CACHE["path"] = path
                _AUTH_CACHE["mtime_ns"] = st.st_mtime_ns
                _AUTH_CACHE["state"] = dict(loaded)
                return loaded
        except Exception:
            pass
    # Seed from env setting if configured
    state = {
        "enabled": bool(settings.app_access_passcode.strip()),
        "secret": settings.auth_secret.strip() or secrets.token_urlsafe(32),
        "salt": secrets.token_hex(16),
        "owner_hash": "",
        "member_hash": "",
        "token_version": 1,
    }
    if settings.app_access_passcode.strip():
        state["owner_hash"] = _hash_passcode(settings.app_access_passcode.strip(), state["salt"])
    return state


def _save_auth_state(state: dict) -> None:
    path = _auth_file_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")
    try:
        st = path.stat()
        _AUTH_CACHE["path"] = path
        _AUTH_CACHE["mtime_ns"] = st.st_mtime_ns
        _AUTH_CACHE["state"] = dict(state)
    except Exception:
        _AUTH_CACHE["path"] = None
        _AUTH_CACHE["mtime_ns"] = None
        _AUTH_CACHE["state"] = None


def check_login_rate_limit(client_key: str) -> None:
    """Enforce sliding-window brute-force protection per client IP."""
    now = time.time()
    recent = [ts for ts in _LOGIN_FAILURES.get(client_key, []) if now - ts < LOGIN_WINDOW_SECONDS]
    if recent:
        _LOGIN_FAILURES[client_key] = recent
    else:
        _LOGIN_FAILURES.pop(client_key, None)
    if len(recent) >= LOGIN_MAX_ATTEMPTS:
        retry_in = max(1, int(LOGIN_WINDOW_SECONDS - (now - recent[0])))
        raise HTTPException(
            status_code=429,
            detail=f"口令连续输入错误次数过多，请等待 {retry_in} 秒后再试",
        )


def record_login_failure(client_key: str) -> None:
    now = time.time()
    recent = [ts for ts in _LOGIN_FAILURES.get(client_key, []) if now - ts < LOGIN_WINDOW_SECONDS]
    recent.append(now)
    _LOGIN_FAILURES[client_key] = recent


def clear_login_failures(client_key: str | None = None) -> None:
    if client_key is None:
        _LOGIN_FAILURES.clear()
    else:
        _LOGIN_FAILURES.pop(client_key, None)


def is_auth_enabled() -> bool:
    return bool(_load_auth_state().get("enabled", False))


def configure_passcode(
    owner_passcode: str,
    member_passcode: str = "",
    enabled: bool = True,
    clear_member_passcode: bool = False,
) -> dict:
    state = _load_auth_state()
    if not state.get("salt"):
        state["salt"] = secrets.token_hex(16)
    if not state.get("secret"):
        state["secret"] = secrets.token_urlsafe(32)
    cur_ver = int(state.get("token_version") or 1)
    passcode_rotated = False

    if enabled:
        if owner_passcode.strip():
            state["owner_hash"] = _hash_passcode(owner_passcode.strip(), state["salt"])
            passcode_rotated = True
        elif not state.get("owner_hash"):
            raise ValueError("启用口令保护时必须设置主理人口令")
        if member_passcode.strip():
            state["member_hash"] = _hash_passcode(member_passcode.strip(), state["salt"])
            passcode_rotated = True
        elif clear_member_passcode:
            state["member_hash"] = ""
            passcode_rotated = True
        state["enabled"] = True
    else:
        if state.get("enabled"):
            passcode_rotated = True
        state["enabled"] = False

    state["token_version"] = cur_ver + (1 if passcode_rotated else 0)
    _save_auth_state(state)
    return {"enabled": state["enabled"], "has_member_passcode": bool(state.get("member_hash"))}


def verify_login_passcode(passcode: str) -> str | None:
    state = _load_auth_state()
    if not state.get("enabled"):
        return "owner"
    salt = state.get("salt", "")
    candidate = _hash_passcode(passcode, salt)
    if state.get("owner_hash") and hmac.compare_digest(candidate, state["owner_hash"]):
        return "owner"
    if state.get("member_hash") and hmac.compare_digest(candidate, state["member_hash"]):
        return "member"
    return None


def create_access_token(role: str, ttl_seconds: int = 30 * 24 * 3600) -> str:
    state = _load_auth_state()
    if not state.get("secret"):
        state["secret"] = secrets.token_urlsafe(32)
        _save_auth_state(state)
    ver = int(state.get("token_version") or 1)
    payload = {"role": role, "exp": int(time.time()) + ttl_seconds, "ver": ver}
    b64_payload = base64.urlsafe_b64encode(json.dumps(payload).encode("utf-8")).decode("ascii").rstrip("=")
    sig = hmac.new(state["secret"].encode("utf-8"), b64_payload.encode("ascii"), hashlib.sha256).digest()
    b64_sig = base64.urlsafe_b64encode(sig).decode("ascii").rstrip("=")
    return f"{b64_payload}.{b64_sig}"


def verify_access_token(token: str) -> dict | None:
    if not token or "." not in token:
        return None
    state = _load_auth_state()
    secret = state.get("secret", "")
    if not secret:
        return None
    try:
        b64_payload, b64_sig = token.split(".", 1)
        expected_sig = hmac.new(secret.encode("utf-8"), b64_payload.encode("ascii"), hashlib.sha256).digest()
        expected_b64 = base64.urlsafe_b64encode(expected_sig).decode("ascii").rstrip("=")
        if not hmac.compare_digest(b64_sig, expected_b64):
            return None
        padded = b64_payload + "=" * (-len(b64_payload) % 4)
        payload = json.loads(base64.urlsafe_b64decode(padded).decode("utf-8"))
        if int(payload.get("exp", 0)) < int(time.time()):
            return None
        expected_ver = int(state.get("token_version") or 1)
        token_ver = int(payload.get("ver") or 1)
        if token_ver != expected_ver:
            return None
        return {"role": payload.get("role", "member")}
    except Exception:
        return None


def extract_bearer_or_cookie(
    authorization: str | None = None,
    cookie_token: str | None = None,
) -> str | None:
    if authorization and authorization.lower().startswith("bearer "):
        return authorization.split(" ", 1)[1].strip()
    if cookie_token and cookie_token.strip():
        return cookie_token.strip()
    return None


def require_auth(
    authorization: str | None = Header(default=None),
    renovation_auth: str | None = Cookie(default=None),
) -> dict:
    if not is_auth_enabled():
        return {"role": "owner", "auth_enabled": False}
    token = extract_bearer_or_cookie(authorization, renovation_auth)
    if not token:
        raise HTTPException(status_code=401, detail="需要家庭访问口令登录")
    verified = verify_access_token(token)
    if not verified:
        raise HTTPException(status_code=401, detail="登录状态已失效，请重新输入家庭口令")
    return {"role": verified["role"], "auth_enabled": True}


def require_owner(ctx: dict = Depends(require_auth)) -> dict:
    if ctx.get("role") != "owner":
        raise HTTPException(status_code=403, detail="仅主理人口令可执行该操作")
    return ctx


def _mask_secret(val: str) -> str:
    v = (val or "").strip()
    if not v:
        return ""
    if len(v) <= 8:
        return "****"
    return f"{v[:4]}****{v[-4:]}"


def sanitize_project_out(project: Project) -> ProjectOut:
    """Return ProjectOut with API keys masked and raw secrets stripped."""
    out = ProjectOut.model_validate(project)
    raw_ai = dict(out.ai_config or {})
    gem_key = raw_ai.get("gemini_api_key", "")
    oai_key = raw_ai.get("openai_api_key", "")
    out.ai_config = {
        "provider": raw_ai.get("provider", "demo"),
        "gemini_model": raw_ai.get("gemini_model", "gemini-4-neon"),
        "gemini_api_key": "",
        "gemini_api_key_masked": _mask_secret(gem_key),
        "has_gemini_key": bool(gem_key),
        "openai_base_url": raw_ai.get("openai_base_url", "https://api.openai.com/v1"),
        "openai_model": raw_ai.get("openai_model", "gpt-4o-mini"),
        "openai_api_key": "",
        "openai_api_key_masked": _mask_secret(oai_key),
        "has_openai_key": bool(oai_key),
        "daily_token_limit": int(raw_ai.get("daily_token_limit") or 0),
        "monthly_token_limit": int(raw_ai.get("monthly_token_limit") or 0),
        "daily_call_limit": int(raw_ai.get("daily_call_limit") or 0),
        "max_output_tokens": int(raw_ai.get("max_output_tokens") or 2048),
        "synced_gemini_models": raw_ai.get("synced_gemini_models") or [],
        "synced_openai_models": raw_ai.get("synced_openai_models") or [],
    }
    return out
