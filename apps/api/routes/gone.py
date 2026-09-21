"""410 Gone helpers for retired Owner domain JSON surfaces (PLT-03 / D-35).

Former Owner CRUD, POST /actions/request, /approvals/*, and /policies/matrix JSON
are retired — clients must use POST /v1/gateway/execute. Health/version/ui and
Owner ops (/audit/events, /ops/*) stay direct (RESEARCH Q1 RESOLVED).
"""

from __future__ import annotations

from typing import Any, NoReturn

from fastapi import HTTPException, status

GONE_CODE = "gone"
GONE_MESSAGE = "This endpoint is gone. Use POST /v1/gateway/execute."


def gone_detail(*, tool_hint: str | None = None) -> dict[str, Any]:
    detail: dict[str, Any] = {
        "decision": "gone",
        "code": GONE_CODE,
        "message": GONE_MESSAGE,
    }
    if tool_hint:
        detail["gateway_tool_hint"] = tool_hint
    return detail


def raise_gone(*, tool_hint: str | None = None) -> NoReturn:
    """Hard 410 — no thin-proxy dual-run (D-35 / T-04-02)."""
    raise HTTPException(
        status.HTTP_410_GONE,
        detail=gone_detail(tool_hint=tool_hint),
    )
