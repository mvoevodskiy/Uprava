"""Minimal stub / NOT_IMPLEMENTED executors for Gateway smoke (SPEC req 8)."""

from __future__ import annotations

from typing import Any

from domain.tools.responses import GatewayResult, not_implemented, ok


async def execute_echo(_ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    """Enabled smoke tool — echoes payload; no SoT side effect."""
    return ok("gateway.echo", {"echo": payload})


async def execute_echo_write(_ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    """Write-class smoke tool for idempotency tests (no SoT mutate)."""
    return ok("gateway.echo_write", {"echo": payload, "write": True})


def not_implemented_executor(tool_id: str):
    """Factory: shared NOT_IMPLEMENTED executor (coding/Telegram/git-write, …)."""

    async def _run(_ctx: Any, _payload: dict[str, Any]) -> GatewayResult:
        return not_implemented(tool_id)

    return _run
