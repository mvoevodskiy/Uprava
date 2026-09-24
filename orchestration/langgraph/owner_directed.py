"""OWNER_DIRECTED LangGraph program (D-07/D-16/D-19/D-20 / COST-01 / D-24 / D-37).

Model node via LiteLLM wrapper → optional §22 Gateway tool with interrupt/resume
(Pitfall 6: mutate only after interrupt) → optional ``http.get_allowlisted`` →
optional IMPLEMENTATION ``coding.execute`` (D-24) → Task.status transitions only
via Gateway ``task.transition`` with Task's Agent credential (D-14). Runtime never
writes Task SoT status directly.
"""

from __future__ import annotations

import asyncio
import logging
import uuid
from typing import Any, Literal, TypedDict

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
    enable_coding: bool
    ceo_message: str
    section22_tool_id: str
    section22_payload: dict[str, Any]
    section22_approval_id: str
    section22_awaiting: bool
    section22_approved: bool
    section22_effect: dict[str, Any]
    model_output: str
    external_read: dict[str, Any]
    coding_job_id: str
    coding_result: dict[str, Any]
    last_gateway_status: str
    error: str
    cancelled: bool
    status: str
    interrupt_payload: dict[str, Any]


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
            ceo_msg = (state.get("ceo_message") or "").strip()
            user_content = (
                ceo_msg
                if ceo_msg
                else f"OWNER_DIRECTED summary for task {task_id}"
            )
            resp = await llm_client.acompletion(
                model="research-cheap",
                messages=[
                    {
                        "role": "user",
                        "content": user_content,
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

    async def section22_request(state: OwnerDirectedState) -> dict[str, Any]:
        """Call §22 Gateway tool; on approval_required stash Approval id (no mutate yet)."""
        tool_id = state.get("section22_tool_id") or ""
        if not tool_id:
            return {"section22_awaiting": False}
        agent_id = uuid.UUID(state["agent_id"])
        task_run_id = state["task_run_id"]
        payload = dict(state.get("section22_payload") or {})
        result = await _gw(
            agent_id=agent_id,
            tool_id=tool_id,
            payload=payload,
            settings=settings,
            idempotency_key=f"od-s22-{task_run_id}-pre",
        )
        status = getattr(result, "status", None)
        if status == "approval_required":
            return {
                "section22_awaiting": True,
                "section22_approval_id": str(getattr(result, "approval_id", "")),
                "last_gateway_status": status,
            }
        if status == "ok":
            body = getattr(result, "result", None) or {}
            return {
                "section22_awaiting": False,
                "section22_effect": body if isinstance(body, dict) else {"raw": body},
                "last_gateway_status": status,
            }
        return {
            "status": TaskStatus.FAILED.value,
            "error": getattr(result, "message", None) or f"§22 {tool_id} failed",
            "last_gateway_status": status or "",
        }

    async def section22_gate(state: OwnerDirectedState) -> dict[str, Any]:
        """Interrupt for Owner Approval (D-37). State from request node is checkpointed."""
        if not state.get("section22_awaiting"):
            return {}
        if state.get("status") == TaskStatus.FAILED.value:
            return {}
        approved = interrupt(
            {
                "approval_id": state.get("section22_approval_id"),
                "tool_id": state.get("section22_tool_id"),
            }
        )
        if not approved:
            return {
                "status": TaskStatus.FAILED.value,
                "error": "approval rejected",
                "section22_approved": False,
            }
        return {"section22_approved": True}

    async def section22_apply(state: OwnerDirectedState) -> dict[str, Any]:
        """Side effect AFTER interrupt returns (Pitfall 6) using approved_approval_id."""
        if state.get("status") == TaskStatus.FAILED.value:
            return {}
        if not state.get("section22_awaiting"):
            return {}
        if not state.get("section22_approved"):
            return {
                "status": TaskStatus.FAILED.value,
                "error": "approval not granted",
            }
        tool_id = state.get("section22_tool_id") or ""
        agent_id = uuid.UUID(state["agent_id"])
        task_run_id = state["task_run_id"]
        payload = dict(state.get("section22_payload") or {})
        payload["approved_approval_id"] = state.get("section22_approval_id")
        result = await _gw(
            agent_id=agent_id,
            tool_id=tool_id,
            payload=payload,
            settings=settings,
            idempotency_key=f"od-s22-{task_run_id}-post",
        )
        status = getattr(result, "status", None)
        if status != "ok":
            return {
                "status": TaskStatus.FAILED.value,
                "error": getattr(result, "message", None)
                or f"§22 apply after approve failed ({status})",
                "last_gateway_status": status or "",
            }
        body = getattr(result, "result", None) or {}
        return {
            "section22_effect": body if isinstance(body, dict) else {"raw": body},
            "last_gateway_status": status,
        }

    async def maybe_external_read(state: OwnerDirectedState) -> dict[str, Any]:
        if state.get("status") == TaskStatus.FAILED.value:
            return {}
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
            # Prefer dedicated gate node for §22; keep minimal interrupt here for R1 tools.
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

    async def coding_implementation(state: OwnerDirectedState) -> dict[str, Any]:
        """IMPLEMENTATION coding.execute via Gateway (D-24 / CODE-01); no Task SoT writes."""
        if state.get("status") == TaskStatus.FAILED.value:
            return {}
        if not state.get("enable_coding"):
            return {"coding_result": {"skipped": True}}
        task_id = uuid.UUID(state["task_id"])
        agent_id = uuid.UUID(state["agent_id"])
        task_run_id = state["task_run_id"]
        result = await _gw(
            agent_id=agent_id,
            tool_id="coding.execute",
            payload={
                "task_id": str(task_id),
                "task_run_id": task_run_id,
                "adapter": "stub",
                "profile": "coding_default",
            },
            settings=settings,
            idempotency_key=f"od-coding-{task_run_id}",
        )
        status = getattr(result, "status", None)
        if status == "approval_required":
            approved = interrupt(
                {
                    "approval_id": str(getattr(result, "approval_id", "")),
                    "tool_id": "coding.execute",
                }
            )
            if not approved:
                return {
                    "status": TaskStatus.FAILED.value,
                    "error": "coding approval rejected",
                    "last_gateway_status": status,
                }
            result = await _gw(
                agent_id=agent_id,
                tool_id="coding.execute",
                payload={
                    "task_id": str(task_id),
                    "task_run_id": task_run_id,
                    "adapter": "stub",
                    "profile": "coding_default",
                    "approved_approval_id": getattr(result, "approval_id", None),
                },
                settings=settings,
                idempotency_key=f"od-coding-{task_run_id}-post",
            )
            status = getattr(result, "status", None)
        if status != "ok":
            return {
                "status": TaskStatus.FAILED.value,
                "error": getattr(result, "message", None)
                or f"coding.execute failed ({status})",
                "last_gateway_status": status or "",
            }
        body = getattr(result, "result", None) or {}
        if not isinstance(body, dict):
            body = {"raw": body}
        job_id = body.get("job_id")
        out: dict[str, Any] = {
            "coding_result": body,
            "last_gateway_status": status,
        }
        if job_id:
            out["coding_job_id"] = str(job_id)
        return out

    async def advance_status(state: OwnerDirectedState) -> dict[str, Any]:
        if state.get("status") == TaskStatus.FAILED.value:
            return {
                "status": TaskStatus.FAILED.value,
                "error": state.get("error") or "failed",
            }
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

    def after_model(
        state: OwnerDirectedState,
    ) -> Literal["section22_request", "external_read"]:
        if state.get("section22_tool_id"):
            return "section22_request"
        return "external_read"

    graph = StateGraph(OwnerDirectedState)
    graph.add_node("model", model_node)
    graph.add_node("section22_request", section22_request)
    graph.add_node("section22_gate", section22_gate)
    graph.add_node("section22_apply", section22_apply)
    graph.add_node("external_read", maybe_external_read)
    graph.add_node("coding_implementation", coding_implementation)
    graph.add_node("advance_status", advance_status)
    graph.add_edge(START, "model")
    graph.add_conditional_edges("model", after_model)
    graph.add_edge("section22_request", "section22_gate")
    graph.add_edge("section22_gate", "section22_apply")
    graph.add_edge("section22_apply", "external_read")
    graph.add_edge("external_read", "coding_implementation")
    graph.add_edge("coding_implementation", "advance_status")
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
    section22_tool_id: str | None = None,
    section22_payload: dict[str, Any] | None = None,
    enable_coding: bool = False,
    ceo_message: str | None = None,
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
        "enable_coding": bool(enable_coding),
    }
    if ceo_message:
        initial["ceo_message"] = str(ceo_message)
    if section22_tool_id:
        initial["section22_tool_id"] = section22_tool_id
        initial["section22_payload"] = dict(section22_payload or {})

    if resume_value is not None:
        out = await app.ainvoke(Command(resume=resume_value), config)
    else:
        out = await app.ainvoke(initial, config)

    if cancel_flag.is_set():
        return {"status": TaskStatus.CANCELLED.value, "cancelled": True}

    # LangGraph HITL: ainvoke returns __interrupt__ when paused (does not raise).
    interrupts = out.get("__interrupt__") if isinstance(out, dict) else None
    if interrupts:
        first = interrupts[0]
        value = getattr(first, "value", first)
        return {
            "status": TaskStatus.WAITING_APPROVAL.value,
            "cancelled": False,
            "interrupt_payload": value if isinstance(value, dict) else {"value": value},
            "model_output": out.get("model_output"),
            "section22_approval_id": (value or {}).get("approval_id")
            if isinstance(value, dict)
            else None,
            "coding_job_id": out.get("coding_job_id"),
            "coding_result": out.get("coding_result"),
        }

    return {
        "status": out.get("status") or TaskStatus.SUCCEEDED.value,
        "cancelled": False,
        "model_output": out.get("model_output"),
        "external_read": out.get("external_read"),
        "section22_effect": out.get("section22_effect"),
        "coding_job_id": out.get("coding_job_id"),
        "coding_result": out.get("coding_result"),
        "error": out.get("error"),
    }
