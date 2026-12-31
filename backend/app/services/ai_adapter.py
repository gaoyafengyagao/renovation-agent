import asyncio
import base64
import json
import logging
import mimetypes
import re
import time
from datetime import datetime
from pathlib import Path
import httpx
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..config import settings
from ..models import AiUsageLog
from .notifier import is_safe_outbound_url
from .storage import resolve_upload_path

logger = logging.getLogger(__name__)

BUILTIN_GEMINI_MODELS = [
    {"id": "gemini-4-carbon", "label": "Gemini 4 Carbon (旗舰多模态)"},
    {"id": "gemini-4-neon", "label": "Gemini 4 Neon (均衡高性价比)"},
    {"id": "gemini-4-hydrogen", "label": "Gemini 4 Hydrogen (深度推理)"},
    {"id": "gemini-4-argon", "label": "Gemini 4 Argon (轻量极速)"},
    {"id": "gemini-3.8-flash", "label": "Gemini 3.8 Flash"},
    {"id": "gemini-3.1-pro-preview", "label": "Gemini 3.1 Pro"},
    {"id": "gemini-3-flash-preview", "label": "Gemini 3 Flash"},
    {"id": "gemini-2.5-flash", "label": "Gemini 2.5 Flash"},
    {"id": "gemini-2.5-pro", "label": "Gemini 2.5 Pro"},
]

BUILTIN_OPENAI_MODELS = [
    {"id": "gpt-4o", "label": "GPT-4o (OpenAI 多模态)"},
    {"id": "gpt-4o-mini", "label": "GPT-4o Mini (经济多模态)"},
    {"id": "qwen-vl-max", "label": "通义千问 Qwen-VL-Max (多模态)"},
    {"id": "qwen-vl-plus", "label": "通义千问 Qwen-VL-Plus (多模态)"},
    {"id": "glm-4v-plus", "label": "智谱 GLM-4V-Plus (多模态)"},
]


def _int_val(val, default: int = 0) -> int:
    try:
        return max(0, int(val))
    except (TypeError, ValueError):
        return default


def _resolve_ai_config(project_ai_config: dict | None) -> dict:
    cfg = project_ai_config or {}
    provider = (cfg.get("provider") or settings.ai_provider or "demo").strip()
    max_out = _int_val(cfg.get("max_output_tokens"), 2048)
    return {
        "provider": provider,
        "gemini_api_key": (cfg.get("gemini_api_key") or settings.gemini_api_key or "").strip(),
        "gemini_model": (cfg.get("gemini_model") or settings.gemini_model or "gemini-4-neon").strip(),
        "openai_base_url": (cfg.get("openai_base_url") or settings.openai_base_url or "https://api.openai.com/v1").rstrip("/"),
        "openai_api_key": (cfg.get("openai_api_key") or settings.openai_api_key or "").strip(),
        "openai_model": (cfg.get("openai_model") or settings.openai_model or "gpt-4o-mini").strip(),
        "daily_token_limit": _int_val(cfg.get("daily_token_limit"), 0),
        "monthly_token_limit": _int_val(cfg.get("monthly_token_limit"), 0),
        "daily_call_limit": _int_val(cfg.get("daily_call_limit"), 0),
        "max_output_tokens": max_out if max_out > 0 else 2048,
    }


def _model_sort_key(model_id: str) -> tuple[int, str]:
    low = model_id.lower()
    if low.startswith("gemini-4"):
        return (0, low)
    if low.startswith("gemini-3"):
        return (1, low)
    if low.startswith("gemini-2.5"):
        return (2, low)
    if low.startswith("gemini-"):
        return (3, low)
    return (4, low)


def sync_provider_models(project_ai_config: dict | None, overrides: dict | None = None) -> dict:
    """Fetch live available models from Gemini or OpenAI-compatible /models endpoint."""
    merged = dict(project_ai_config or {})
    for k, v in (overrides or {}).items():
        if v is not None and str(v).strip():
            merged[k] = str(v).strip()
    cfg = _resolve_ai_config(merged)
    provider = cfg["provider"]

    if provider == "gemini":
        key = cfg.get("gemini_api_key", "")
        if not key:
            return {
                "provider": provider,
                "source": "preset",
                "models": BUILTIN_GEMINI_MODELS,
                "error": "未配置 Gemini API Key，当前展示内置最新模型列表。",
            }
        try:
            resp = httpx.get(
                "https://generativelanguage.googleapis.com/v1beta/models?pageSize=200",
                headers={"x-goog-api-key": key},
                timeout=15.0,
            )
            resp.raise_for_status()
            raw_models = resp.json().get("models", [])
            live: list[dict] = []
            seen: set[str] = set()
            for m in raw_models:
                methods = m.get("supportedGenerationMethods") or []
                if "generateContent" not in methods:
                    continue
                mid = (m.get("name") or "").removeprefix("models/").strip()
                if not mid or mid in seen or "embedding" in mid or "aqa" in mid:
                    continue
                seen.add(mid)
                disp = (m.get("displayName") or mid).strip()
                live.append({"id": mid, "label": f"{disp} ({mid})" if disp != mid else mid})
            live.sort(key=lambda x: _model_sort_key(x["id"]))
            if not live:
                live = BUILTIN_GEMINI_MODELS
            return {"provider": provider, "source": "live", "models": live, "error": ""}
        except Exception as exc:
            logger.warning("Failed to sync Gemini models: %s", exc)
            return {
                "provider": provider,
                "source": "preset",
                "models": BUILTIN_GEMINI_MODELS,
                "error": f"同步官方列表失败（{type(exc).__name__}），已回退到内置最新模型列表。",
            }

    if provider == "openai_compatible":
        key = cfg.get("openai_api_key", "")
        base_url = cfg.get("openai_base_url", "https://api.openai.com/v1")
        if not is_safe_outbound_url(base_url, allow_local=settings.allow_local_ai_base_url, require_https=False):
            return {
                "provider": provider,
                "source": "preset",
                "models": BUILTIN_OPENAI_MODELS,
                "error": "Base URL 指向受限内网或非法地址，已阻止请求并回退至内置模型列表。",
            }
        if not key:
            return {
                "provider": provider,
                "source": "preset",
                "models": BUILTIN_OPENAI_MODELS,
                "error": "未配置 API Key，当前展示常用多模态模型列表。",
            }
        try:
            resp = httpx.get(
                f"{base_url}/models",
                headers={"Authorization": f"Bearer {key}"},
                timeout=15.0,
            )
            resp.raise_for_status()
            raw_models = resp.json().get("data", [])
            live = []
            seen = set()
            for m in raw_models:
                mid = (m.get("id") or "").strip()
                if mid and mid not in seen:
                    seen.add(mid)
                    live.append({"id": mid, "label": mid})
            live.sort(key=lambda x: x["id"].lower())
            if not live:
                live = BUILTIN_OPENAI_MODELS
            return {"provider": provider, "source": "live", "models": live, "error": ""}
        except Exception as exc:
            logger.warning("Failed to sync OpenAI-compatible models: %s", exc)
            return {
                "provider": provider,
                "source": "preset",
                "models": BUILTIN_OPENAI_MODELS,
                "error": f"同步接口模型失败（{type(exc).__name__}），已回退到常用多模态模型列表。",
            }

    return {"provider": provider, "source": "preset", "models": [], "error": ""}


def test_ai_connectivity(
    project_ai_config: dict | None,
    overrides: dict | None = None,
    db: Session | None = None,
    project_id: int | None = None,
) -> dict:
    """Run a lightweight connectivity & credential probe against the configured AI provider."""
    merged = dict(project_ai_config or {})
    for k, v in (overrides or {}).items():
        if v is not None and str(v).strip():
            merged[k] = str(v).strip()
    cfg = _resolve_ai_config(merged)
    provider = cfg["provider"]
    started = time.perf_counter()

    if provider == "demo":
        return {
            "ok": True,
            "provider": "demo",
            "model": "demo_rules",
            "latency_ms": max(1, int((time.perf_counter() - started) * 1000)),
            "reply": "离线智能规则引擎就绪（无需外部密钥）",
            "error": "",
        }

    if provider == "gemini":
        key = cfg.get("gemini_api_key", "")
        model = cfg.get("gemini_model", "gemini-4-neon")
        if not key:
            return {
                "ok": False,
                "provider": provider,
                "model": model,
                "latency_ms": 0,
                "reply": "",
                "error": "未配置 Gemini API Key",
            }
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
        try:
            resp = httpx.post(
                url,
                headers={"x-goog-api-key": key},
                json={
                    "contents": [{"parts": [{"text": "Reply strictly with: OK"}]}],
                    "generationConfig": {"temperature": 0.0, "maxOutputTokens": 32},
                },
                timeout=20.0,
            )
            resp.raise_for_status()
            data = resp.json()
            um = data.get("usageMetadata") or {}
            p_tok = int(um.get("promptTokenCount") or 0)
            c_tok = int(um.get("candidatesTokenCount") or 0) + int(um.get("thoughtsTokenCount") or 0)
            t_tok = int(um.get("totalTokenCount") or (p_tok + c_tok))
            _record_usage(db, project_id, "connectivity_test", "gemini", model, p_tok, c_tok, t_tok)
            parts = (((data.get("candidates") or [{}])[0].get("content") or {}).get("parts") or [{}])
            reply_text = str(parts[0].get("text", "OK")).strip()[:80]
            return {
                "ok": True,
                "provider": provider,
                "model": model,
                "latency_ms": max(1, int((time.perf_counter() - started) * 1000)),
                "reply": reply_text,
                "error": "",
            }
        except httpx.HTTPStatusError as exc:
            msg = f"HTTP {exc.response.status_code}"
            try:
                err_body = exc.response.json()
                detail = ((err_body.get("error") or {}).get("message")) or ""
                if detail:
                    msg = f"{msg}: {detail[:160]}"
            except Exception:
                pass
            return {
                "ok": False,
                "provider": provider,
                "model": model,
                "latency_ms": max(1, int((time.perf_counter() - started) * 1000)),
                "reply": "",
                "error": msg,
            }
        except Exception as exc:
            return {
                "ok": False,
                "provider": provider,
                "model": model,
                "latency_ms": max(1, int((time.perf_counter() - started) * 1000)),
                "reply": "",
                "error": f"{type(exc).__name__}: {str(exc)[:160]}",
            }

    if provider == "openai_compatible":
        key = cfg.get("openai_api_key", "")
        model = cfg.get("openai_model", "gpt-4o-mini")
        base_url = cfg.get("openai_base_url", "https://api.openai.com/v1")
        if not is_safe_outbound_url(base_url, allow_local=settings.allow_local_ai_base_url, require_https=False):
            return {
                "ok": False,
                "provider": provider,
                "model": model,
                "latency_ms": 0,
                "reply": "",
                "error": "Base URL 指向受限内网或元数据地址（如需连接本机 Ollama 请开启 ALLOW_LOCAL_AI_BASE_URL）",
            }
        if not key:
            return {
                "ok": False,
                "provider": provider,
                "model": model,
                "latency_ms": 0,
                "reply": "",
                "error": "未配置 OpenAI 兼容接口 API Key",
            }
        try:
            resp = httpx.post(
                f"{base_url}/chat/completions",
                headers={"Authorization": f"Bearer {key}"},
                json={
                    "model": model,
                    "messages": [{"role": "user", "content": "Reply strictly with: OK"}],
                    "temperature": 0.0,
                    "max_tokens": 32,
                },
                timeout=20.0,
            )
            resp.raise_for_status()
            data = resp.json()
            usage = data.get("usage") or {}
            p_tok = int(usage.get("prompt_tokens") or 0)
            c_tok = int(usage.get("completion_tokens") or 0)
            t_tok = int(usage.get("total_tokens") or (p_tok + c_tok))
            _record_usage(db, project_id, "connectivity_test", "openai_compatible", model, p_tok, c_tok, t_tok)
            reply_text = str((((data.get("choices") or [{}])[0].get("message") or {}).get("content")) or "OK").strip()[:80]
            return {
                "ok": True,
                "provider": provider,
                "model": model,
                "latency_ms": max(1, int((time.perf_counter() - started) * 1000)),
                "reply": reply_text,
                "error": "",
            }
        except httpx.HTTPStatusError as exc:
            msg = f"HTTP {exc.response.status_code}"
            try:
                err_body = exc.response.json()
                detail = ((err_body.get("error") or {}).get("message")) or err_body.get("message") or ""
                if detail:
                    msg = f"{msg}: {str(detail)[:160]}"
            except Exception:
                pass
            return {
                "ok": False,
                "provider": provider,
                "model": model,
                "latency_ms": max(1, int((time.perf_counter() - started) * 1000)),
                "reply": "",
                "error": msg,
            }
        except Exception as exc:
            return {
                "ok": False,
                "provider": provider,
                "model": model,
                "latency_ms": max(1, int((time.perf_counter() - started) * 1000)),
                "reply": "",
                "error": f"{type(exc).__name__}: {str(exc)[:160]}",
            }

    return {
        "ok": False,
        "provider": provider,
        "model": "",
        "latency_ms": 0,
        "reply": "",
        "error": f"不支持的 AI 引擎类型：{provider}",
    }


def get_ai_usage_summary(db: Session, project_id: int, project_ai_config: dict | None = None) -> dict:
    cfg = _resolve_ai_config(project_ai_config)
    now = datetime.now()
    today_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    month_start = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)

    today_row = (
        db.query(
            func.count(AiUsageLog.id),
            func.coalesce(func.sum(AiUsageLog.total_tokens), 0),
        )
        .filter(AiUsageLog.project_id == project_id, AiUsageLog.created_at >= today_start)
        .first()
    )
    month_row = (
        db.query(
            func.count(AiUsageLog.id),
            func.coalesce(func.sum(AiUsageLog.total_tokens), 0),
        )
        .filter(AiUsageLog.project_id == project_id, AiUsageLog.created_at >= month_start)
        .first()
    )
    recent = (
        db.query(AiUsageLog)
        .filter(AiUsageLog.project_id == project_id)
        .order_by(AiUsageLog.created_at.desc(), AiUsageLog.id.desc())
        .limit(10)
        .all()
    )
    return {
        "today_calls": int(today_row[0] or 0) if today_row else 0,
        "today_tokens": int(today_row[1] or 0) if today_row else 0,
        "month_calls": int(month_row[0] or 0) if month_row else 0,
        "month_tokens": int(month_row[1] or 0) if month_row else 0,
        "limits": {
            "daily_token_limit": cfg["daily_token_limit"],
            "monthly_token_limit": cfg["monthly_token_limit"],
            "daily_call_limit": cfg["daily_call_limit"],
            "max_output_tokens": cfg["max_output_tokens"],
        },
        "recent_logs": recent,
    }


def _check_quota(db: Session | None, project_id: int | None, cfg: dict) -> str:
    if db is None or project_id is None:
        return ""
    if cfg["daily_token_limit"] <= 0 and cfg["monthly_token_limit"] <= 0 and cfg["daily_call_limit"] <= 0:
        return ""
    summary = get_ai_usage_summary(db, project_id, cfg)
    if cfg["daily_call_limit"] > 0 and summary["today_calls"] >= cfg["daily_call_limit"]:
        return f"已达到今日 AI 调用次数上限（{summary['today_calls']}/{cfg['daily_call_limit']} 次）"
    if cfg["daily_token_limit"] > 0 and summary["today_tokens"] >= cfg["daily_token_limit"]:
        return f"已达到今日 Token 上限（{summary['today_tokens']:,}/{cfg['daily_token_limit']:,}）"
    if cfg["monthly_token_limit"] > 0 and summary["month_tokens"] >= cfg["monthly_token_limit"]:
        return f"已达到本月 Token 上限（{summary['month_tokens']:,}/{cfg['monthly_token_limit']:,}）"
    return ""


def _record_usage(
    db: Session | None,
    project_id: int | None,
    feature: str,
    provider: str,
    model: str,
    prompt_tokens: int,
    completion_tokens: int,
    total_tokens: int,
) -> None:
    if db is None or project_id is None:
        return
    try:
        log = AiUsageLog(
            project_id=project_id,
            feature=feature,
            provider=provider,
            model=model,
            prompt_tokens=max(0, int(prompt_tokens)),
            completion_tokens=max(0, int(completion_tokens)),
            total_tokens=max(0, int(total_tokens or (prompt_tokens + completion_tokens))),
        )
        db.add(log)
        db.commit()
    except Exception as exc:
        logger.warning("Failed to record AI usage log: %s", exc)


def _encode_image(path: Path) -> tuple[str, str] | None:
    if not path.exists() or not path.is_file():
        return None
    mime, _ = mimetypes.guess_type(str(path))
    mime = mime or "image/jpeg"
    raw = path.read_bytes()
    return mime, base64.b64encode(raw).decode("ascii")


def _extract_json(text: str) -> dict | None:
    text = (text or "").strip()
    if not text:
        return None
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        pass
    match = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", text, re.DOTALL)
    if match:
        try:
            return json.loads(match.group(1))
        except json.JSONDecodeError:
            pass
    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end > start:
        try:
            return json.loads(text[start : end + 1])
        except json.JSONDecodeError:
            return None
    return None


def _send_multimodal_http(
    cfg: dict,
    system_prompt: str,
    user_prompt: str,
    image_paths: list[Path] | None = None,
) -> tuple[dict | None, str, str, tuple[str, str, int, int, int] | None]:
    """Pure network & JSON parsing helper (no SQLAlchemy Session access; safe for asyncio.to_thread)."""
    provider = cfg.get("provider", "demo")
    image_paths = image_paths or []
    fallback_reason = ""
    usage_tuple: tuple[str, str, int, int, int] | None = None

    if provider == "gemini" and cfg.get("gemini_api_key"):
        parts: list[dict] = [{"text": f"{system_prompt}\n\n{user_prompt}"}]
        for p in image_paths[:4]:
            encoded = _encode_image(p)
            if encoded:
                mime, b64 = encoded
                parts.append({"inlineData": {"mimeType": mime, "data": b64}})
        url = (
            f"https://generativelanguage.googleapis.com/v1beta/models/"
            f"{cfg['gemini_model']}:generateContent"
        )
        try:
            resp = httpx.post(
                url,
                headers={"x-goog-api-key": cfg["gemini_api_key"]},
                json={
                    "contents": [{"parts": parts}],
                    "generationConfig": {
                        "responseMimeType": "application/json",
                        "temperature": 0.2,
                        "maxOutputTokens": cfg.get("max_output_tokens", 2048),
                    },
                },
                timeout=45.0,
            )
            resp.raise_for_status()
            data = resp.json()
            um = data.get("usageMetadata") or {}
            p_tok = int(um.get("promptTokenCount") or 0)
            c_tok = int(um.get("candidatesTokenCount") or 0) + int(um.get("thoughtsTokenCount") or 0)
            t_tok = int(um.get("totalTokenCount") or (p_tok + c_tok))
            usage_tuple = ("gemini", cfg["gemini_model"], p_tok, c_tok, t_tok)

            text = data["candidates"][0]["content"]["parts"][0]["text"]
            parsed = _extract_json(text)
            if parsed is not None:
                return parsed, f"gemini:{cfg['gemini_model']}", "", usage_tuple
            fallback_reason = "Gemini 返回内容未能解析为合法 JSON"
            logger.warning("Gemini returned non-JSON output for model=%s", cfg["gemini_model"])
        except Exception as exc:
            fallback_reason = f"Gemini 调用失败：{type(exc).__name__}"
            logger.warning("Gemini API call failed: %s", exc)
    elif provider == "gemini":
        fallback_reason = "未配置 Gemini API Key"

    if provider == "openai_compatible" and cfg.get("openai_api_key"):
        base_url = cfg.get("openai_base_url", "https://api.openai.com/v1")
        if not is_safe_outbound_url(base_url, allow_local=settings.allow_local_ai_base_url, require_https=False):
            return None, "demo_fallback", "OpenAI 兼容接口 Base URL 指向受限内网地址", None
        user_content: list[dict] = [{"type": "text", "text": user_prompt}]
        for p in image_paths[:4]:
            encoded = _encode_image(p)
            if encoded:
                mime, b64 = encoded
                user_content.append({
                    "type": "image_url",
                    "image_url": {"url": f"data:{mime};base64,{b64}"},
                })
        url = f"{base_url}/chat/completions"
        try:
            resp = httpx.post(
                url,
                headers={"Authorization": f"Bearer {cfg['openai_api_key']}"},
                json={
                    "model": cfg["openai_model"],
                    "messages": [
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": user_content},
                    ],
                    "temperature": 0.2,
                    "max_tokens": cfg.get("max_output_tokens", 2048),
                },
                timeout=45.0,
            )
            resp.raise_for_status()
            data = resp.json()
            usage = data.get("usage") or {}
            p_tok = int(usage.get("prompt_tokens") or 0)
            c_tok = int(usage.get("completion_tokens") or 0)
            t_tok = int(usage.get("total_tokens") or (p_tok + c_tok))
            usage_tuple = ("openai_compatible", cfg["openai_model"], p_tok, c_tok, t_tok)

            text = data["choices"][0]["message"]["content"]
            parsed = _extract_json(text)
            if parsed is not None:
                return parsed, f"openai_compatible:{cfg['openai_model']}", "", usage_tuple
            fallback_reason = "OpenAI 兼容接口返回内容未能解析为合法 JSON"
            logger.warning("OpenAI-compatible API returned non-JSON output for model=%s", cfg["openai_model"])
        except Exception as exc:
            fallback_reason = f"OpenAI 兼容接口调用失败：{type(exc).__name__}"
            logger.warning("OpenAI-compatible API call failed: %s", exc)
    elif provider == "openai_compatible":
        fallback_reason = "未配置 OpenAI 兼容 API Key"

    return None, "demo_fallback", fallback_reason, usage_tuple


def _call_multimodal_json(
    cfg: dict,
    system_prompt: str,
    user_prompt: str,
    image_paths: list[Path] | None = None,
    db: Session | None = None,
    project_id: int | None = None,
    feature: str = "general",
) -> tuple[dict | None, str, str]:
    provider = cfg.get("provider", "demo")
    if provider in ("gemini", "openai_compatible"):
        quota_msg = _check_quota(db, project_id, cfg)
        if quota_msg:
            return None, "demo_fallback", quota_msg

    parsed, provider_used, fallback_reason, usage_tuple = _send_multimodal_http(
        cfg, system_prompt, user_prompt, image_paths
    )
    if usage_tuple:
        prov, mod, p_tok, c_tok, t_tok = usage_tuple
        _record_usage(db, project_id, feature, prov, mod, p_tok, c_tok, t_tok)
    return parsed, provider_used, fallback_reason


async def _call_multimodal_json_async(
    cfg: dict,
    system_prompt: str,
    user_prompt: str,
    image_paths: list[Path] | None = None,
    db: Session | None = None,
    project_id: int | None = None,
    feature: str = "general",
) -> tuple[dict | None, str, str]:
    """Non-blocking async multimodal call keeping SQLAlchemy Session strictly on the event-loop thread."""
    provider = cfg.get("provider", "demo")
    if provider not in ("gemini", "openai_compatible"):
        return None, "demo_fallback", ""
    quota_msg = _check_quota(db, project_id, cfg)
    if quota_msg:
        return None, "demo_fallback", quota_msg

    parsed, provider_used, fallback_reason, usage_tuple = await asyncio.to_thread(
        _send_multimodal_http, cfg, system_prompt, user_prompt, image_paths
    )
    if usage_tuple:
        prov, mod, p_tok, c_tok, t_tok = usage_tuple
        _record_usage(db, project_id, feature, prov, mod, p_tok, c_tok, t_tok)
    return parsed, provider_used, fallback_reason


def _build_inspection_prompts(
    room_name: str,
    task_title: str,
    task_stage: str,
    user_note: str,
    knowledge_snippets: list[str],
) -> tuple[str, str]:
    kb_text = "\n\n".join(knowledge_snippets) if knowledge_snippets else "按通用国标家装验收标准执行。"
    system_prompt = (
        "你是一位资深中国家装第三方监理工程师。请根据上传的现场施工/验收照片、所在房间、当前工序以及验收规范，"
        "严格输出如下 JSON 格式：\n"
        '{"risk_level": "high|medium|low", "summary": "一句话总结", '
        '"findings": [{"title": "问题标题", "severity": "high|medium|low", "location_hint": "画面/现场位置", '
        '"standard_ref": "违反或对应的施工规范", "suggestion": "具体整改方案"}], '
        '"reply_script": "可直接微信发给工长的礼貌专业整改话术"}'
    )
    user_prompt = (
        f"房间：{room_name or '全屋通用'}\n"
        f"当前工序：{task_stage} - {task_title}\n"
        f"业主现场备注：{user_note or '无'}\n"
        f"参考施工规范：\n{kb_text}\n"
        "请仔细检查照片中的潜在隐患与验收问题。若照片为验收测试（如打压表、闭水、空鼓），请指出关键读数或应复核点。"
    )
    return system_prompt, user_prompt


def _format_inspection_result(
    parsed: dict | None,
    provider_used: str,
    fallback_reason: str,
    room_name: str,
    task_title: str,
    task_stage: str,
    user_note: str,
) -> dict:
    if parsed:
        return {
            "risk_level": parsed.get("risk_level", "medium"),
            "summary": parsed.get("summary", "已完成 AI 现场巡检分析"),
            "findings": parsed.get("findings", []),
            "reply_script": parsed.get("reply_script", ""),
            "provider_used": provider_used,
            "fallback_reason": "",
        }

    # Deterministic smart fallback for offline/demo mode
    note = (user_note or "").lower()
    stage = task_stage or ""
    findings = []
    risk_level = "medium"

    if "水电" in stage or "横槽" in note or "强弱电" in note or "打压" in note:
        findings = [
            {
                "title": "核查强弱电交叉屏蔽与线管间距",
                "severity": "high",
                "location_hint": "开槽布管交叉及平行走线区域",
                "standard_ref": "强弱电平行间距≥20cm，交叉处必须包覆≥30cm锡箔纸屏蔽",
                "suggestion": "请让水电工对未包锡箔纸的交叉位补包屏蔽，并确认同一线管穿线不超过管径40%。",
            },
            {
                "title": "确认非承重墙横槽长度与打压保压数据",
                "severity": "medium",
                "location_hint": "墙面横向开槽及分水器接口",
                "standard_ref": "非承重墙横槽≤50cm；PPR水管 0.8MPa 保压30分钟掉压≤0.05MPa",
                "suggestion": "封槽前拍摄压力表读数照片及全屋管线走向留底图。",
            },
        ]
        risk_level = "high" if any(k in note for k in ["横槽", "掉压", "混穿", "破损"]) else "medium"
    elif "防水" in stage or "闭水" in note or "渗水" in note:
        findings = [
            {
                "title": "核查淋浴区涂刷高度与管根加强处理",
                "severity": "high",
                "location_hint": "淋浴墙面、门槛石及下水管根部",
                "standard_ref": "淋浴区墙面防水≥180cm，管根阴阳角做圆弧倒角并用堵漏王加强",
                "suggestion": "确保墙面无沙眼漏刷后，蓄水≥2cm进行48小时闭水试验并下楼检查。",
            }
        ]
        risk_level = "high" if "漏" in note or "渗" in note else "medium"
    elif "瓦工" in stage or "空鼓" in note or "瓷砖" in note:
        findings = [
            {
                "title": "检查边角空鼓与地漏排水坡度",
                "severity": "high" if "空鼓" in note else "medium",
                "location_hint": "墙砖边角、地砖中心及地漏周边",
                "standard_ref": "地砖0空鼓，墙砖整体空鼓≤5%且中心不可空鼓；地面向地漏坡度1%-2%",
                "suggestion": "中心空鼓或大面积空鼓砖必须撬掉重贴；边角轻微空鼓可评估灌浆处理。",
            }
        ]
        risk_level = "high" if "空鼓" in note else "low"
    else:
        findings = [
            {
                "title": f"复核【{task_title or stage or '当前工序'}】现场工艺与成品保护",
                "severity": "medium",
                "location_hint": "当前上传施工画面区域",
                "standard_ref": "按当前阶段验收清单逐项核对垂直度、平整度及接缝收口",
                "suggestion": "当前处于离线演示分析模式（可在设置页填入 Gemini 或 OpenAI 兼容 API Key 开启真实视觉识别）。建议对照下方验收清单现场复核。",
            }
        ]

    issue_titles = "；".join(f["title"] for f in findings)
    script = (
        f"师傅您好，刚看了【{room_name or '现场'}】{task_title}的照片，有几个细节麻烦帮确认整改一下：{issue_titles}。"
        "按咱们交底的标准弄好后，烦请拍个复检照片发我，辛苦啦！"
    )
    reason_prefix = f"（{fallback_reason}，已自动降级为离线规则分析）" if fallback_reason else "（离线智能规则分析）"
    return {
        "risk_level": risk_level,
        "summary": f"{reason_prefix}针对【{room_name or '现场'}·{task_title}】生成 {len(findings)} 条核查建议；配置视觉大模型 API Key 后可自动识别画面像素级缺陷。",
        "findings": findings,
        "reply_script": script,
        "provider_used": provider_used,
        "fallback_reason": fallback_reason,
    }


def analyze_inspection_images(
    project_ai_config: dict | None,
    room_name: str,
    task_title: str,
    task_stage: str,
    user_note: str,
    knowledge_snippets: list[str],
    image_paths: list[Path],
    db: Session | None = None,
    project_id: int | None = None,
) -> dict:
    cfg = _resolve_ai_config(project_ai_config)
    system_prompt, user_prompt = _build_inspection_prompts(
        room_name, task_title, task_stage, user_note, knowledge_snippets
    )
    parsed, provider_used, fallback_reason = _call_multimodal_json(
        cfg, system_prompt, user_prompt, image_paths, db=db, project_id=project_id, feature="inspection"
    )
    return _format_inspection_result(
        parsed, provider_used, fallback_reason, room_name, task_title, task_stage, user_note
    )


async def analyze_inspection_images_async(
    project_ai_config: dict | None,
    room_name: str,
    task_title: str,
    task_stage: str,
    user_note: str,
    knowledge_snippets: list[str],
    image_paths: list[Path],
    db: Session | None = None,
    project_id: int | None = None,
) -> dict:
    cfg = _resolve_ai_config(project_ai_config)
    system_prompt, user_prompt = _build_inspection_prompts(
        room_name, task_title, task_stage, user_note, knowledge_snippets
    )
    parsed, provider_used, fallback_reason = await _call_multimodal_json_async(
        cfg, system_prompt, user_prompt, image_paths, db=db, project_id=project_id, feature="inspection"
    )
    return _format_inspection_result(
        parsed, provider_used, fallback_reason, room_name, task_title, task_stage, user_note
    )


def parse_quick_note(
    project_ai_config: dict | None,
    text: str,
    rooms: list[dict],
    tasks: list[dict],
    db: Session | None = None,
    project_id: int | None = None,
) -> dict:
    cfg = _resolve_ai_config(project_ai_config)
    room_list = ", ".join(f"{r['id']}:{r['name']}" for r in rooms)
    task_list = ", ".join(f"{t['id']}:{t['stage']}-{t['title']}" for t in tasks[:12])
    system_prompt = (
        "你是装修速记助手。请将用户的口语/现场笔记解析为结构化 JSON：\n"
        '{"action_type": "rectification|expense|task_note|idea", "room_id": 数字或null, "task_id": 数字或null, '
        '"title": "简短标题", "severity": "high|medium|low", "amount": 数字, '
        '"category": "主材|半包施工|全屋定制|大家电|软装家具|收纳巧思|水电/智能|颜值细节|省钱避坑|施工工艺", '
        '"description": "整理后的清晰描述"}'
    )
    user_prompt = f"可用房间：[{room_list}]\n主要工序：[{task_list}]\n用户记录：{text}"
    parsed, provider_used, fallback_reason = _call_multimodal_json(
        cfg, system_prompt, user_prompt, db=db, project_id=project_id, feature="quick_note"
    )
    if parsed:
        parsed["provider_used"] = provider_used
        parsed["fallback_reason"] = ""
        return parsed

    # Rule fallback
    matched_room = next((r["id"] for r in rooms if r["name"] in text), None)
    matched_task = next((t["id"] for t in tasks if t["stage"][:2] in text or t["title"][:4] in text), None)
    amount_match = re.search(r"(\d+(?:\.\d+)?)\s*(?:元|块|w|万)", text.lower())
    amount = 0.0
    action_type = "task_note"
    category = "主材"
    if amount_match and any(k in text for k in ["花", "付", "买", "定金", "尾款", "元", "块"]):
        action_type = "expense"
        val = float(amount_match.group(1))
        amount = val * 10000 if "万" in amount_match.group(0) or "w" in amount_match.group(0) else val
    elif any(k in text for k in ["巧思", "灵感", "小点子", "学到", "借鉴", "建议留", "灯带", "壁龛", "洞洞板", "悬空", "感应"]):
        action_type = "idea"
        category = "水电/智能" if any(k in text for k in ["灯带", "插座", "感应", "零火", "开关", "电位"]) else "收纳巧思"
    elif any(k in text for k in ["空鼓", "问题", "整改", "重贴", "漏", "裂", "歪", "短", "修"]):
        action_type = "rectification"

    severity = "high" if any(k in text for k in ["漏", "严重", "空鼓", "裂", "承重"]) else "medium"
    return {
        "action_type": action_type,
        "room_id": matched_room,
        "task_id": matched_task,
        "title": text[:28] + ("..." if len(text) > 28 else ""),
        "severity": severity,
        "amount": amount,
        "category": category,
        "description": text,
        "provider_used": "demo_fallback",
        "fallback_reason": fallback_reason,
    }


def _build_quote_audit_prompts(area_sqm: float, renovation_mode: str, raw_text: str) -> tuple[str, str]:
    system_prompt = (
        "你是精通中国家装报价套路的造价审计专家。请审阅报价单/增项单内容，识别漏项、重复拆项、模糊材料规格、工程量虚高与按米计费陷阱。"
        "严格输出 JSON：\n"
        '{"audit_summary": "总体评价与重点提醒", '
        '"risk_items": [{"title": "风险点", "severity": "high|medium|low", "reason": "问题说明", "negotiation_tip": "谈判话术/修改建议"}]}'
    )
    user_prompt = f"房屋面积：{area_sqm}㎡，模式：{renovation_mode}\n报价单/增项内容：\n{raw_text or '见附件图片'}"
    return system_prompt, user_prompt


def _format_quote_audit_result(
    parsed: dict | None,
    provider_used: str,
    fallback_reason: str,
    area_sqm: float,
    renovation_mode: str,
    raw_text: str,
) -> dict:
    if parsed:
        return {
            "audit_summary": parsed.get("audit_summary", "报价审核完成"),
            "risk_items": parsed.get("risk_items", []),
            "provider_used": provider_used,
            "fallback_reason": "",
        }

    # Heuristic fallback
    risks = []
    txt = raw_text or ""
    if "按实际发生" in txt or "按实结算" in txt:
        risks.append({
            "title": "存在“按实际发生结算”敞口条款",
            "severity": "high",
            "reason": "水电等项目若全按实结算且无封顶，后期极易出现大幅增项。",
            "negotiation_tip": "要求写明预估工程量与“结算总价浮动能超预算≤5%（或水电封顶价）”条款。",
        })
    if "电线" in txt or "防水" in txt or "乳胶漆" in txt:
        if not any(b in txt for b in ["平方", "型号", "品牌", "系列", "环保"]):
            risks.append({
                "title": "材料品牌/型号/规格标注不够明确",
                "severity": "high",
                "reason": "只写材料类别不写具体型号和等级，施工时容易被换成低配工程版辅材。",
                "negotiation_tip": "要求逐项补充材料品牌、具体型号、线径/厚度及环保执行标准。",
            })
    if not risks:
        risks.append({
            "title": "重点核对半包常见漏项与重复计费",
            "severity": "medium",
            "reason": "常见隐形增项包括：地面找平/保护膜、垃圾清运上楼费、开孔打洞费、窗台/过门石铺贴、美缝前清缝及水电开槽回填。",
            "negotiation_tip": "签约前在报价单末尾加注“工程量无业主书面变更签字，整体竣工无任何恶意增项；已包含垃圾清运、成品保护及常规开孔”。",
        })
    reason_prefix = f"（{fallback_reason}，已自动降级为规则初审）" if fallback_reason else "（规则初审）"
    return {
        "audit_summary": f"{reason_prefix}已结合 {area_sqm}㎡ {renovation_mode} 场景排查出 {len(risks)} 项需重点核对的报价风险。配置大模型 Key 后可逐行比对图片/Excel明细。",
        "risk_items": risks,
        "provider_used": "demo_fallback",
        "fallback_reason": fallback_reason,
    }


def audit_quote(
    project_ai_config: dict | None,
    area_sqm: float,
    renovation_mode: str,
    raw_text: str,
    image_paths: list[Path],
    db: Session | None = None,
    project_id: int | None = None,
) -> dict:
    cfg = _resolve_ai_config(project_ai_config)
    system_prompt, user_prompt = _build_quote_audit_prompts(area_sqm, renovation_mode, raw_text)
    parsed, provider_used, fallback_reason = _call_multimodal_json(
        cfg, system_prompt, user_prompt, image_paths, db=db, project_id=project_id, feature="quote_audit"
    )
    return _format_quote_audit_result(
        parsed, provider_used, fallback_reason, area_sqm, renovation_mode, raw_text
    )


async def audit_quote_async(
    project_ai_config: dict | None,
    area_sqm: float,
    renovation_mode: str,
    raw_text: str,
    image_paths: list[Path],
    db: Session | None = None,
    project_id: int | None = None,
) -> dict:
    cfg = _resolve_ai_config(project_ai_config)
    system_prompt, user_prompt = _build_quote_audit_prompts(area_sqm, renovation_mode, raw_text)
    parsed, provider_used, fallback_reason = await _call_multimodal_json_async(
        cfg, system_prompt, user_prompt, image_paths, db=db, project_id=project_id, feature="quote_audit"
    )
    return _format_quote_audit_result(
        parsed, provider_used, fallback_reason, area_sqm, renovation_mode, raw_text
    )


def answer_hidden_work_question(
    project_ai_config: dict | None,
    question: str,
    archives: list[dict],
    rooms: dict[int, str],
    db: Session | None = None,
    project_id: int | None = None,
) -> dict:
    if not archives:
        return {
            "answer": "目前尚未上传任何隐蔽工程照片，请在水电封槽前、防水闭水阶段按房间方位拍照归档。",
            "matched_archive_ids": [],
            "provider_used": "rule",
        }

    q_lower = question.lower()
    scored: list[tuple[int, dict]] = []
    for arc in archives:
        r_name = rooms.get(arc.get("room_id"), "")
        haystack = f"{r_name} {arc.get('wall_orientation','')} {arc.get('stage','')} {arc.get('title','')} {arc.get('notes','')} {' '.join(arc.get('tags') or [])}".lower()
        score = 0
        if r_name and r_name.lower() in q_lower:
            score += 6
        if arc.get("wall_orientation", "").lower() in q_lower:
            score += 5
        for kw in ["水管", "电线", "强电", "弱电", "防水", "地暖", "管线", "插座", "孔"]:
            if kw in q_lower and kw in haystack:
                score += 3
        scored.append((score, arc))

    scored.sort(key=lambda x: x[0], reverse=True)
    top_matches = [arc for sc, arc in scored if sc > 0][:3] or [scored[0][1]]
    matched_ids = [m["id"] for m in top_matches]

    cfg = _resolve_ai_config(project_ai_config)
    if cfg.get("provider") != "demo":
        context_lines = [
            f"[档案#{m['id']}] {rooms.get(m.get('room_id'), '全屋')} · {m.get('wall_orientation')} · {m.get('stage')} · {m.get('title')} | 备注：{m.get('notes')}"
            for m in top_matches
        ]
        matched_images: list[Path] = []
        for m in top_matches:
            img_path = resolve_upload_path(str(m.get("image_url") or ""))
            if img_path:
                matched_images.append(img_path)
        parsed, provider_used, _ = _call_multimodal_json(
            cfg,
            '你是房屋隐蔽工程视觉与档案助手。请结合上传的现场管线全景照片与文字标注，严格输出 JSON：{"answer": "基于档案记录与画面管线走向的清晰回答与打孔避坑建议"}',
            f"用户提问：{question}\n相关隐蔽档案：\n" + "\n".join(context_lines),
            image_paths=matched_images,
            db=db,
            project_id=project_id,
            feature="hidden_work_qa",
        )
        if parsed and parsed.get("answer"):
            return {"answer": parsed["answer"], "matched_archive_ids": matched_ids, "provider_used": provider_used}

    summary_lines = [
        f"• 【{rooms.get(m.get('room_id'), '全屋')} - {m.get('wall_orientation')}】{m.get('title')}（{m.get('stage')}）：{m.get('notes') or '已留存全景图，打孔前请先查看下方对应照片确认管线走向。'}"
        for m in top_matches
    ]
    return {
        "answer": "根据已留存的隐蔽工程档案，为您定位到以下相关记录：\n" + "\n".join(summary_lines),
        "matched_archive_ids": matched_ids,
        "provider_used": "rule_match",
    }
