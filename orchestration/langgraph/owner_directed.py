"""OWNER_DIRECTED LangGraph program (placeholder — full graph in plan 04-07 Task 2).

Task 1 wires AgentRuntime to this entrypoint; Task 2 replaces with LiteLLM +
optional external read + Gateway task.transition (D-19/D-20).
"""

from __future__ import annotations

import asyncio
import logging
import uuid
from typing import Any

from apps.api.settings import Settings
from domain.tasks.state_machine import TaskStatus
from orchestration.runtime.service import gateway_as_task_agent
from storage.db.session import get_session_factory

logger = logging.getLogger(__name__)


async def run_owner_directed(
    *,
    task_id: uuid.UUID,
    task_run_id: uuid.UUID,
    agent_id: uuid.UUID,
    enable_external_read: bool,
    settings: Settings,
    cancel_flag: asyncio.Event,
    resume_value: Any | None = None,
) -> dict[str, Any]:
    """Minimal placeholder: advance Task.status via Gateway only (D-19); no SoT SQL."""
    _ = (enable_external_read, resume_value, task_run_id)
    if cancel_flag.is_set():
        return {"status": TaskStatus.CANCELLED.value, "cancelled": True}

    factory = get_session_factory()
    # Drive Task FSM CREATED→…→SUCCEEDED exclusively through Gateway (Agent Bearer / D-14).
    for target in (
        TaskStatus.READY.value,
        TaskStatus.LEASED.value,
        TaskStatus.RUNNING.value,
        TaskStatus.SUCCEEDED.value,
    ):
        if cancel_flag.is_set():
            return {"status": TaskStatus.CANCELLED.value, "cancelled": True}
        async with factory() as session:
            result = await gateway_as_task_agent(
                session=session,
                agent_id=agent_id,
                tool_id="task.transition",
                payload={"task_id": str(task_id), "target": target},
                settings=settings,
                idempotency_key=f"od-transition-{task_id}-{target}",
            )
        if getattr(result, "status", None) not in {"ok"}:
            logger.warning(
                "task.transition %s → %s failed: %s",
                task_id,
                target,
                getattr(result, "message", result),
            )
            return {
                "status": TaskStatus.FAILED.value,
                "error": getattr(result, "message", str(result)),
                "gateway_status": getattr(result, "status", None),
            }
        await asyncio.sleep(0)  # yield so cancel can land

    return {"status": TaskStatus.SUCCEEDED.value, "cancelled": False, "placeholder": True}
