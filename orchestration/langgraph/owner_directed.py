"""OWNER_DIRECTED LangGraph program (D-07/D-16/D-19/D-20 / COST-01).

Model node via LiteLLM wrapper → optional ``http.get_allowlisted`` via Gateway →
Task.status transitions only via Gateway ``task.transition`` with Task's Agent
credential (D-14). Runtime never UPDATEs tasks.status directly.
"""

from __future__ import annotations

import asyncio
import logging
import uuid
from typing import Any, TypedDict

from langgraph.checkpoint.memory import MemorySaver
from langgraph.graph import END, START, StateGraph
from langgraph.types import Command, interrupt

from apps.api.settings import Settings, get_settings
from domain.tasks.state_machine import TaskStatus
from llm.gateway import client as llm_client
from orchestration.langgraph.checkpointer import get_checkpointer
from orchestration.runtime.service import gateway_as_task_agent
from storage.db.models import Project, Task
from storage.db.session import get_session_factory

logger = logging.getLogger(__name__)


class OwnerDirectedState(TypedDict, total=False):
    task_id: str
    task_run_id: str
    agent_id: str
    enable_external_read: bool
    model_output: str
    external_read: dict[str, Any]
    last_gateway_status: str
    error: str
    cancelled: bool
    status: str


async def _gw(
    *,
    agent_id: uuid.UUID,
    tool_id: str,
    payload: dict[str, Any],
    settings: Settings,
    idempotency_key: str,
) -> Any:
    factory = get_session_factory()
    async with factory() as session:
        return await gateway_as_task_agent(
            session=session,
            agent_id=agent_id,
            tool_id=tool_id,
            payload=payload,
            settings=settings,
            idempotency_key=idempotency_key,
        )


async def _transition_task(
    *,
    task_id: uuid.UUID,
    agent_id: uuid.UUID,
    target: str,
    settings: Settings,
) -> Any:
    return await _gw(
        agent_id=agent_id,
        tool_id="task.transition",
        payload={"task_id": str(task_id), "target": target},
        settings=settings,
        idempotency_key=f"od-{task_id}-{target}",
    )


def _build_graph(settings: Settings):
    """Compile OWNER_DIRECTED graph with Postgres checkpointer (MemorySaver fallback)."""

    async def model_node(state: OwnerDirectedState) -> dict[str, Any]:
        task_id = uuid.UUID(state["task_id"])
        agent_id = uuid.UUID(state["agent_id"])
        factory = get_session_factory()
        initiative_id = None
        async with factory() as session:
            task = await session.get(Task, task_id)
            if task is not None:
                project = await session.get(Project, task.project_id)
                if project is not None:
                    initiative_id = project.initiative_id
            # COST-01: LiteLLM + best-effort attribution (mocked in CI via mock_response).
            resp = await llm_client.acompletion(
                model="research-cheap",
                messages=[
                    {
                        "role": "user",
                        "content": f"OWNER_DIRECTED summary for task {task_id}",
                    }
                ],
                session=session,
                initiative_id=initiative_id,
                task_id=task_id,
                actor_id=str(agent_id),
                actor_type="agent",
                commit=True,
                settings=settings,
                mock_response="owner-directed-ok",
            )
        content = ""
        try:
            content = str(resp.choices[0].message.content or "")
        except Exception:
            content = str(resp)
        return {"model_output": content}

    async def maybe_external_read(state: OwnerDirectedState) -> dict[str, Any]:
        if not state.get("enable_external_read"):
            return {"external_read": {"skipped": True}}
        agent_id = uuid.UUID(state["agent_id"])
        task_run_id = state["task_run_id"]
        result = await _gw(
            agent_id=agent_id,
            tool_id="http.get_allowlisted",
            payload={"url": "https://example.com/"},
            settings=settings,
            idempotency_key=f"od-eread-{task_run_id}",
        )
        status = getattr(result, "status", None)
        if status == "approval_required":
            # Pitfall 6: interrupt AFTER side-effect decision; do not re-GET before resume.
            approved = interrupt(
                {
                    "approval_id": str(getattr(result, "approval_id", "")),
                    "tool_id": "http.get_allowlisted",
                }
            )
            if not approved:
                return {
                    "external_read": {"denied_after_interrupt": True},
                    "last_gateway_status": status,
                }
            # Re-run once after approval (idempotency_key distinct).
            result = await _gw(
                agent_id=agent_id,
                tool_id="http.get_allowlisted",
                payload={"url": "https://example.com/"},
                settings=settings,
                idempotency_key=f"od-eread-{task_run_id}-post",
            )
        body = getattr(result, "result", None) or {}
        return {
            "external_read": body if isinstance(body, dict) else {"raw": body},
            "last_gateway_status": getattr(result, "status", None) or "",
        }

    async def advance_status(state: OwnerDirectedState) -> dict[str, Any]:
        task_id = uuid.UUID(state["task_id"])
        agent_id = uuid.UUID(state["agent_id"])
        # Drive Task FSM exclusively via Gateway (D-19).
        for target in (
            TaskStatus.READY.value,
            TaskStatus.LEASED.value,
            TaskStatus.RUNNING.value,
            TaskStatus.SUCCEEDED.value,
        ):
            result = await _transition_task(
                task_id=task_id,
                agent_id=agent_id,
                target=target,
                settings=settings,
            )
            status = getattr(result, "status", None)
            if status == "approval_required":
                approved = interrupt(
                    {
                        "approval_id": str(getattr(result, "approval_id", "")),
                        "tool_id": "task.transition",
                        "target": target,
                    }
                )
                if not approved:
                    return {
                        "status": TaskStatus.FAILED.value,
                        "error": "approval rejected",
                        "last_gateway_status": status,
                    }
                result = await _transition_task(
                    task_id=task_id,
                    agent_id=agent_id,
                    target=target,
                    settings=settings,
                )
                status = getattr(result, "status", None)
            if status != "ok":
                # Illegal mid-path (e.g. already RUNNING) — continue if conflict on earlier steps.
                code = getattr(result, "code", None)
                msg = getattr(result, "message", "") or ""
                if target != TaskStatus.SUCCEEDED.value and (
                    code == "conflict" or "Illegal transition" in msg
                ):
                    logger.info(
                        "skipping transition to %s for %s: %s",
                        target,
                        task_id,
                        msg,
                    )
                    continue
                return {
                    "status": TaskStatus.FAILED.value,
                    "error": msg or f"transition to {target} failed",
                    "last_gateway_status": status or "",
                }
        return {"status": TaskStatus.SUCCEEDED.value}

    graph = StateGraph(OwnerDirectedState)
    graph.add_node("model", model_node)
    graph.add_node("external_read", maybe_external_read)
    graph.add_node("advance_status", advance_status)
    graph.add_edge(START, "model")
    graph.add_edge("model", "external_read")
    graph.add_edge("external_read", "advance_status")
    graph.add_edge("advance_status", END)

    checkpointer = get_checkpointer()
    if checkpointer is None:
        checkpointer = MemorySaver()
        logger.warning("OWNER_DIRECTED using MemorySaver (Postgres checkpointer unavailable)")
    return graph.compile(checkpointer=checkpointer)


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
    """Execute OWNER_DIRECTED graph; thread_id = str(task_run_id) (D-18)."""
    if cancel_flag.is_set():
        return {"status": TaskStatus.CANCELLED.value, "cancelled": True}

    cfg = settings if settings is not None else get_settings()
    app = _build_graph(cfg)
    config = {"configurable": {"thread_id": str(task_run_id)}}
    initial: OwnerDirectedState = {
        "task_id": str(task_id),
        "task_run_id": str(task_run_id),
        "agent_id": str(agent_id),
        "enable_external_read": bool(enable_external_read),
    }

    if resume_value is not None:
        out = await app.ainvoke(Command(resume=resume_value), config)
    else:
        out = await app.ainvoke(initial, config)

    if cancel_flag.is_set():
        return {"status": TaskStatus.CANCELLED.value, "cancelled": True}

    return {
        "status": out.get("status") or TaskStatus.SUCCEEDED.value,
        "cancelled": False,
        "model_output": out.get("model_output"),
        "external_read": out.get("external_read"),
        "error": out.get("error"),
    }
