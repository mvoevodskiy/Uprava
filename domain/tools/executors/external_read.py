"""Allowlisted / fixture external HTTP GET tool (SPEC req 12 / D-20 / T-04-04).

``Settings.external_read_mode=fixture`` (CI default) never opens outbound sockets.
``http`` mode uses httpx against host allowlist only. Timeout / partial / errors →
UNKNOWN (not silent SUCCESS). Deny path skips outbound entirely.
"""

from __future__ import annotations

import logging
from typing import Any
from urllib.parse import urlparse

import httpx

from domain.tools.executors._errors import validation_error
from domain.tools.responses import GatewayResult, deny, ok

logger = logging.getLogger(__name__)

# Fixture bodies keyed by host (or "*") for CI determinism.
_FIXTURE_BODIES: dict[str, str] = {
    "example.com": '{"fixture": true, "host": "example.com"}',
    "httpbin.org": '{"fixture": true, "host": "httpbin.org"}',
    "*": '{"fixture": true}',
}


def _allowlist_hosts(settings: Any) -> set[str]:
    raw = getattr(settings, "external_read_allowlist", "") or ""
    return {h.strip().lower() for h in raw.split(",") if h.strip()}


def _host_of(url: str) -> str | None:
    try:
        parsed = urlparse(url)
    except Exception:
        return None
    if parsed.scheme not in {"http", "https"}:
        return None
    host = (parsed.hostname or "").lower()
    return host or None


async def execute_http_get_allowlisted(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    """http.get_allowlisted — R1 safe read; fixture or allowlisted httpx GET."""
    tool_id = "http.get_allowlisted"
    url = payload.get("url")
    if not url or not isinstance(url, str):
        return validation_error(tool_id, "url is required")

    host = _host_of(url)
    if host is None:
        return validation_error(tool_id, "url must be absolute http(s) with host")

    allowed = _allowlist_hosts(ctx.settings)
    if host not in allowed:
        # Deny — no outbound (SPEC: deny skips outbound).
        return deny(
            tool_id,
            code="host_not_allowlisted",
            message=f"host {host!r} is not in external_read_allowlist",
        )

    mode = str(getattr(ctx.settings, "external_read_mode", "fixture") or "fixture").lower()
    simulate_break = bool(payload.get("simulate_break", False))

    if mode == "fixture":
        if simulate_break:
            return ok(
                tool_id,
                {
                    "outcome": "UNKNOWN",
                    "url": url,
                    "host": host,
                    "reason": "simulated_break",
                },
            )
        body = _FIXTURE_BODIES.get(host, _FIXTURE_BODIES["*"])
        return ok(
            tool_id,
            {
                "outcome": "SUCCESS",
                "url": url,
                "host": host,
                "status_code": 200,
                "body": body,
                "mode": "fixture",
            },
        )

    # Live httpx — only when mode=http and host allowlisted.
    if getattr(ctx.settings, "disable_outbound_network", True):
        return ok(
            tool_id,
            {
                "outcome": "UNKNOWN",
                "url": url,
                "host": host,
                "reason": "outbound_disabled",
            },
        )

    try:
        timeout = httpx.Timeout(5.0, connect=2.0)
        async with httpx.AsyncClient(timeout=timeout, follow_redirects=False) as client:
            resp = await client.get(url)
            text = resp.text
            if resp.status_code >= 400 or not text:
                return ok(
                    tool_id,
                    {
                        "outcome": "UNKNOWN",
                        "url": url,
                        "host": host,
                        "status_code": resp.status_code,
                        "reason": "http_error_or_empty",
                    },
                )
            return ok(
                tool_id,
                {
                    "outcome": "SUCCESS",
                    "url": url,
                    "host": host,
                    "status_code": resp.status_code,
                    "body": text[:8192],
                    "mode": "http",
                },
            )
    except httpx.TimeoutException:
        return ok(
            tool_id,
            {
                "outcome": "UNKNOWN",
                "url": url,
                "host": host,
                "reason": "timeout",
            },
        )
    except Exception as exc:
        logger.warning("http.get_allowlisted failed host=%s: %s", host, exc)
        return ok(
            tool_id,
            {
                "outcome": "UNKNOWN",
                "url": url,
                "host": host,
                "reason": "error",
                "error": str(exc),
            },
        )


EXTERNAL_READ_EXECUTORS: dict[str, Any] = {
    "http.get_allowlisted": execute_http_get_allowlisted,
}
