"""§22 Gateway executors — tool_id == ACTION_TYPES string (D-35/D-36/D-37).

Side effect is an auditable ``section22.executed`` marker (parity with M1 PEP
allow path). Pipeline short-circuits ``approval_required`` before this executor
runs (D-04). After Owner approve + Agent resume, pipeline may pass
``approved_approval_id`` so the executor runs once without a new Approval.
"""

from __future__ import annotations

from typing import Any

from domain.tools.responses import GatewayResult, ok
from governance.protected_actions.registry import ACTION_TYPES
from observability.audit.writer import write_audit


async def execute_section22(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    """Apply §22 allow-path side effect for ``ctx`` tool invoked via registry wrapper."""
    tool_id = str(payload.get("_tool_id") or payload.get("action_type") or "")
    if tool_id not in ACTION_TYPES:
        # Registry always binds a concrete ACTION_TYPES id; defensive guard.
        tool_id = str(getattr(ctx, "_current_tool_id", "") or tool_id)
    return await _apply_effect(ctx, tool_id=tool_id, payload=payload)


def _make_executor(action_type: str):
    """Bind ACTION_TYPES string as tool_id (registry registers one executor per id)."""

    async def _run(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
        return await _apply_effect(ctx, tool_id=action_type, payload=payload)

    _run.__name__ = f"execute_{action_type}"
    _run.__qualname__ = f"execute_{action_type}"
    return _run


async def _apply_effect(
    ctx: Any, *, tool_id: str, payload: dict[str, Any]
) -> GatewayResult:
    """Measurable §22 side effect — audit only (no external mutate in Phase 4)."""
    resource = payload.get("resource") if isinstance(payload.get("resource"), dict) else {}
    if not resource and isinstance(payload, dict):
        resource = {
            k: v
            for k, v in payload.items()
            if k
            not in {
                "resource",
                "environment",
                "task_id",
                "approved_approval_id",
                "_tool_id",
                "action_type",
            }
        }
    await write_audit(
        ctx.session,
        event_type="section22.executed",
        actor_type=ctx.subject.type,
        actor_id=ctx.subject.id,
        resource_type="action",
        resource_id=tool_id,
        payload={
            "action_type": tool_id,
            "resource": resource,
            "approved_approval_id": payload.get("approved_approval_id"),
        },
    )
    return ok(
        tool_id,
        {
            "action_type": tool_id,
            "executed": True,
            "resource": resource,
        },
    )


SECTION22_EXECUTORS: dict[str, Any] = {
    action_type: _make_executor(action_type) for action_type in sorted(ACTION_TYPES)
}
