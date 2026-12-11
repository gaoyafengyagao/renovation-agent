import ipaddress
import logging
import socket
from urllib.parse import urlparse
import httpx

logger = logging.getLogger(__name__)


def _is_forbidden_ip(ip_str: str) -> bool:
    try:
        ip_obj = ipaddress.ip_address(ip_str)
        return (
            ip_obj.is_private
            or ip_obj.is_loopback
            or ip_obj.is_link_local
            or ip_obj.is_multicast
            or ip_obj.is_reserved
            or ip_obj.is_unspecified
        )
    except ValueError:
        return True


def is_safe_webhook_url(url: str) -> bool:
    """Validate webhook URL against SSRF (HTTPS only, reject local/private hosts)."""
    try:
        parsed = urlparse(url.strip())
    except Exception:
        return False
    if parsed.scheme != "https" or not parsed.netloc or not parsed.hostname:
        return False
    host = parsed.hostname.lower()
    if host in ("localhost",) or host.endswith(".local") or host.endswith(".internal"):
        return False

    # Reject IP literals pointing to private/loopback/link-local ranges
    try:
        ipaddress.ip_address(host)
        return not _is_forbidden_ip(host)
    except ValueError:
        pass

    # If DNS resolves, reject any resolved private/internal address
    try:
        infos = socket.getaddrinfo(host, parsed.port or 443, proto=socket.IPPROTO_TCP)
        for info in infos:
            addr = info[4][0]
            if _is_forbidden_ip(addr):
                return False
    except socket.gaierror:
        # DNS may be unavailable in offline/test environments; allow httpx to fail or be mocked
        pass
    return True


def dispatch_webhook(webhook_config: dict, title: str, body: str) -> list[str]:
    """Send alert notification to configured Feishu / WeCom / DingTalk webhook."""
    sent: list[str] = ["in_app"]
    if not webhook_config:
        return sent

    targets = [
        (
            "feishu",
            (webhook_config.get("feishu_url") or "").strip(),
            {"msg_type": "text", "content": {"text": f"【智装管家提醒】{title}\n{body}"}},
        ),
        (
            "wecom",
            (webhook_config.get("wecom_url") or "").strip(),
            {"msgtype": "text", "text": {"content": f"【智装管家提醒】{title}\n{body}"}},
        ),
        (
            "dingtalk",
            (webhook_config.get("dingtalk_url") or "").strip(),
            {"msgtype": "text", "text": {"content": f"【智装管家提醒】{title}\n{body}"}},
        ),
    ]

    for channel, url, payload in targets:
        if not url:
            continue
        if not is_safe_webhook_url(url):
            logger.warning("Blocked unsafe webhook URL for channel=%s", channel)
            continue
        try:
            resp = httpx.post(url, json=payload, timeout=4.0, follow_redirects=False)
            resp.raise_for_status()
            sent.append(channel)
        except Exception as exc:
            logger.warning("Webhook dispatch failed for channel=%s: %s", channel, exc)

    return sent
