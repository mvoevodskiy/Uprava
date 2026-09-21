"""Unified Gateway response shapes (D-01 / D-04)."""

from __future__ import annotations

from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field

GatewayStatus = Literal[
    "ok",
    "deny",
    "approval_required",
    "not_implemented",
    "conflict",
    "in_progress",
]


class GatewayExecuteIn(BaseModel):
    """POST /v1/gateway/execute request body (D-01)."""

    tool_id: str = Field(..., min_length=1)
    payload: dict[str, Any] = Field(default_factory=dict)
    idempotency_key: str | None = None


class GatewayResult(BaseModel):
    """Unified Gateway response (D-01 / D-04 / UI-SPEC banners)."""

    status: GatewayStatus
    tool_id: str | None = None
    result: dict[str, Any] | None = None
    code: str | None = None
    message: str | None = None
    approval_id: UUID | None = None
    constraints: dict[str, Any] = Field(default_factory=dict)
    decision: dict[str, Any] | None = None


def ok(
    tool_id: str,
    result: dict[str, Any] | None = None,
    *,
    constraints: dict[str, Any] | None = None,
) -> GatewayResult:
    return GatewayResult(
        status="ok",
        tool_id=tool_id,
        result=result or {},
        constraints=constraints or {},
    )


def deny(
    tool_id: str,
    *,
    code: str = "denied",
    message: str = "action denied by policy",
    decision: dict[str, Any] | None = None,
) -> GatewayResult:
    return GatewayResult(
        status="deny",
        tool_id=tool_id,
        code=code,
        message=message,
        decision=decision,
    )


def approval_required(
    tool_id: str,
    approval_id: UUID,
    *,
    constraints: dict[str, Any] | None = None,
    decision: dict[str, Any] | None = None,
) -> GatewayResult:
    return GatewayResult(
        status="approval_required",
        tool_id=tool_id,
        approval_id=approval_id,
        constraints=constraints or {},
        decision=decision,
    )


def not_implemented(tool_id: str, *, message: str | None = None) -> GatewayResult:
    return GatewayResult(
        status="not_implemented",
        tool_id=tool_id,
        code="not_implemented",
        message=message or f"tool {tool_id} is not implemented",
    )


def conflict(
    tool_id: str,
    *,
    code: str = "conflict",
    message: str = "idempotency conflict",
) -> GatewayResult:
    return GatewayResult(
        status="conflict",
        tool_id=tool_id,
        code=code,
        message=message,
    )


def in_progress(
    tool_id: str,
    *,
    message: str = "idempotency key in progress",
) -> GatewayResult:
    return GatewayResult(
        status="in_progress",
        tool_id=tool_id,
        code="in_progress",
        message=message,
    )
