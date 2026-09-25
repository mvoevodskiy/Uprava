"""In-process AgentRuntime service (D-07/D-17/D-19/D-34).

Task.status is NOT updated here — only via Gateway ``task.transition`` from graph
nodes (D-19). TaskRun rows + asyncio registry are runtime state.
"""

from __future__ import annotations

import asyncio
import logging
import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.settings import Settings, get_settings
from domain.tasks.state_machine import TERMINAL, TaskStatus
from domain.tools.identity import GatewaySubject
from domain.tools.pipeline import GatewayContext, gateway_execute
from governance.policy_service import PolicyService
from orchestration.langgraph.checkpointer import get_checkpointer, setup_checkpointer
from orchestration.runtime.protocol import (
    AgentRuntimeError,
    ResumeInput,
    RunHandle,
    RunRequest,
    RunStatus,
)
from storage.db.models import AgentCredential, Initiative, Project, Task, TaskRun
from storage.db.session import get_session_factory
from storage.repositories import commands

logger = logging.getLogger(__name__)

# Tests inject MockTransport-backed PolicyService so in-process Gateway matches ASGI.
_POLICY_OVERRIDE: PolicyService | None = None


def set_runtime_policy_override(policy: PolicyService | None) -> None:
    """Wire PolicyService for in-process Runtime→Gateway calls (tests / lifespan)."""
    global _POLICY_OVERRIDE
    _POLICY_OVERRIDE = policy


def _policy_for(settings: Settings) -> PolicyService:
    if _POLICY_OVERRIDE is not None:
        return _POLICY_OVERRIDE
    return PolicyService(settings=settings)


_ACTIVE_RUN_STATUSES = frozenset(
    {
        TaskStatus.CREATED.value,
        TaskStatus.READY.value,
        TaskStatus.LEASED.value,
        TaskStatus.RUNNING.value,
        TaskStatus.WAITING_TOOL.value,
        TaskStatus.WAITING_APPROVAL.value,
        TaskStatus.WAITING_DEPENDENCY.value,
    }
)


_SUPPORTED_INITIATIVE_TYPES = frozenset(
    {
        "OWNER_DIRECTED",
        "CLIENT_DELIVERY",
        "AUTONOMOUS_COMMERCIAL",
        "OWNER_SPONSORED_COMMERCIAL",
    }
)


class AgentRuntimeService:
    """LangGraph AgentRuntime with asyncio.create_task registry (D-17)."""

    def __init__(self) -> None:
        self._bg_tasks: dict[uuid.UUID, asyncio.Task[Any]] = {}
        self._cancel_flags: dict[uuid.UUID, asyncio.Event] = {}
        self._inspect: dict[uuid.UUID, dict[str, Any]] = {}

    async def start_run(self, request: RunRequest) -> RunHandle:
        """Create TaskRun and spawn graph; return immediately (D-17/D-34)."""
        factory = get_session_factory()
        settings = get_settings()
        async with factory() as session:
            task = await session.get(Task, request.task_id)
            if task is None:
                raise AgentRuntimeError("not_found", "Task not found")

            initiative_type = await self._initiative_type(session, task)
            if initiative_type not in _SUPPORTED_INITIATIVE_TYPES:
                raise AgentRuntimeError(
                    "unsupported",
                    f"initiative type {initiative_type!r} is not supported by AgentRuntime "
                    f"(supported: {', '.join(sorted(_SUPPORTED_INITIATIVE_TYPES))})",
                )

            if task.assigned_agent_id is None:
                raise AgentRuntimeError(
                    "validation",
                    "Task.assigned_agent_id is required (D-14 Agent credential)",
                )
            await self._require_active_agent_credential(session, task.assigned_agent_id)

            existing = await self._find_active_run(session, request.task_id)
            if existing is not None:
                raise AgentRuntimeError(
                    "conflict",
                    f"Task already has active TaskRun {existing.id} (status={existing.status})",
                )

            run = await commands.create_task_run(
                session,
                task_id=request.task_id,
                agent_version_id=None,
                actor_id=request.actor_id,
            )
            # Stash start options on TaskRun metadata (runtime state, not Task SoT).
            meta = dict(run.metadata_json or {})
            meta["enable_external_read"] = bool(request.enable_external_read)
            meta["initiative_type"] = initiative_type
            meta["agent_id"] = str(task.assigned_agent_id)
            # Coding path: explicit metadata.enable_coding wins (incl. False);
            # otherwise fall back to settings.enable_coding_workers.
            # IMPORTANT: `bool(meta.get(...) or settings)` would ignore explicit False.
            meta_coding = (request.metadata or {}).get("enable_coding")
            if meta_coding is None:
                enable_coding = bool(settings.enable_coding_workers)
            else:
                enable_coding = bool(meta_coding)
            meta["enable_coding"] = enable_coding
            s22_tool = (request.metadata or {}).get("section22_tool_id")
            s22_payload = (request.metadata or {}).get("section22_payload") or {}
            if s22_tool:
                meta["section22_tool_id"] = str(s22_tool)
                meta["section22_payload"] = (
                    dict(s22_payload) if isinstance(s22_payload, dict) else {}
                )
            # Preserve CEO Chat turn text for the model node (not Task SoT).
            if (request.metadata or {}).get("ceo_chat"):
                meta["ceo_chat"] = True
                msg = (request.metadata or {}).get("message")
                if msg is None:
                    msg = (request.metadata or {}).get("text")
                if msg is not None and str(msg).strip():
                    meta["message"] = str(msg).strip()
            run.metadata_json = meta
            await session.commit()
            await session.refresh(run)

            task_run_id = run.id
            task_id = run.task_id
            agent_id = task.assigned_agent_id
            enable_er = bool(request.enable_external_read)
            graph_type = str(initiative_type)

        cancel_flag = asyncio.Event()
        self._cancel_flags[task_run_id] = cancel_flag
        self._inspect[task_run_id] = {
            "task_run_id": str(task_run_id),
            "task_id": str(task_id),
            "status": TaskStatus.CREATED.value,
            "cancelled": False,
            "initiative_type": graph_type,
        }

        bg = asyncio.create_task(
            self._run_graph(
                task_run_id=task_run_id,
                task_id=task_id,
                agent_id=agent_id,
                enable_external_read=enable_er,
                enable_coding=enable_coding,
                initiative_type=graph_type,
                cancel_flag=cancel_flag,
                settings=settings,
                section22_tool_id=str(s22_tool) if s22_tool else None,
                section22_payload=dict(s22_payload) if isinstance(s22_payload, dict) else {},
            ),
            name=f"{graph_type.lower()}-{task_run_id}",
        )
        self._bg_tasks[task_run_id] = bg
        bg.add_done_callback(lambda t, rid=task_run_id: self._on_bg_done(rid, t))

        return RunHandle(
            task_run_id=task_run_id,
            task_id=task_id,
            status=TaskStatus.CREATED.value,
            message="started",
        )

    async def resume_run(self, run_id: uuid.UUID, input: ResumeInput) -> RunHandle:
        """Resume after LangGraph interrupt (minimal approval_required support)."""
        factory = get_session_factory()
        async with factory() as session:
            run = await session.get(TaskRun, run_id)
            if run is None:
                raise AgentRuntimeError("not_found", "TaskRun not found")
            task = await session.get(Task, run.task_id)
            if task is None or task.assigned_agent_id is None:
                raise AgentRuntimeError("validation", "Task missing assigned_agent_id")
            agent_id = task.assigned_agent_id
            task_id = run.task_id
            enable_er = bool((run.metadata_json or {}).get("enable_external_read"))
            enable_coding = bool((run.metadata_json or {}).get("enable_coding"))
            graph_type = str(
                (run.metadata_json or {}).get("initiative_type") or "OWNER_DIRECTED"
            )
            s22_tool = (run.metadata_json or {}).get("section22_tool_id")
            s22_payload = (run.metadata_json or {}).get("section22_payload") or {}
            if run.status == TaskStatus.WAITING_APPROVAL.value:
                try:
                    await commands.transition_task_run(
                        session,
                        run_id=run_id,
                        target=TaskStatus.RUNNING,
                        actor_id="runtime",
                    )
                except Exception:
                    logger.warning("TaskRun resume transition failed", exc_info=True)

        if run_id in self._bg_tasks and not self._bg_tasks[run_id].done():
            raise AgentRuntimeError("conflict", "TaskRun is already executing")

        cancel_flag = self._cancel_flags.setdefault(run_id, asyncio.Event())
        settings = get_settings()
        bg = asyncio.create_task(
            self._run_graph(
                task_run_id=run_id,
                task_id=task_id,
                agent_id=agent_id,
                enable_external_read=enable_er,
                enable_coding=enable_coding,
                initiative_type=graph_type,
                cancel_flag=cancel_flag,
                settings=settings,
                resume_value=input.value,
                section22_tool_id=str(s22_tool) if s22_tool else None,
                section22_payload=dict(s22_payload) if isinstance(s22_payload, dict) else {},
            ),
            name=f"{graph_type.lower()}-resume-{run_id}",
        )
        self._bg_tasks[run_id] = bg
        bg.add_done_callback(lambda t, rid=run_id: self._on_bg_done(rid, t))
        self._inspect[run_id] = {
            **self._inspect.get(run_id, {}),
            "task_run_id": str(run_id),
            "task_id": str(task_id),
            "status": TaskStatus.RUNNING.value,
            "cancelled": False,
            "resumed": True,
        }
        return RunHandle(
            task_run_id=run_id,
            task_id=task_id,
            status=TaskStatus.RUNNING.value,
            message="resumed",
        )

    async def cancel_run(self, run_id: uuid.UUID) -> None:
        """Signal cancel + cancel asyncio.Task; reflect in inspect (D-17)."""
        factory = get_session_factory()
        async with factory() as session:
            run = await session.get(TaskRun, run_id)
            if run is None:
                raise AgentRuntimeError("not_found", "TaskRun not found")
            if run.status not in TERMINAL and run.status != TaskStatus.CANCELLED.value:
                try:
                    await commands.transition_task_run(
                        session,
                        run_id=run_id,
                        target=TaskStatus.CANCELLED,
                        actor_id="runtime",
                        error_message="cancelled via runtime.cancel",
                    )
                except Exception:
                    logger.warning("TaskRun cancel transition failed", exc_info=True)

        flag = self._cancel_flags.get(run_id)
        if flag is not None:
            flag.set()
        bg = self._bg_tasks.get(run_id)
        if bg is not None and not bg.done():
            bg.cancel()
        snap = self._inspect.get(run_id, {})
        snap.update(
            {
                "task_run_id": str(run_id),
                "status": TaskStatus.CANCELLED.value,
                "cancelled": True,
            }
        )
        self._inspect[run_id] = snap

    async def get_status(self, run_id: uuid.UUID) -> RunStatus:
        """Inspect TaskRun + in-memory cancel/runtime detail (not Task.status)."""
        factory = get_session_factory()
        async with factory() as session:
            run = await session.get(TaskRun, run_id)
            if run is None:
                raise AgentRuntimeError("not_found", "TaskRun not found")
            mem = self._inspect.get(run_id, {})
            cancelled = bool(mem.get("cancelled")) or run.status == TaskStatus.CANCELLED.value
            return RunStatus(
                task_run_id=run.id,
                task_id=run.task_id,
                status=str(mem.get("status") or run.status),
                cancelled=cancelled,
                error_message=run.error_message,
                detail={
                    **mem,
                    "task_run_status": run.status,
                    "metadata": dict(run.metadata_json or {}),
                },
            )

    async def _run_graph(
        self,
        *,
        task_run_id: uuid.UUID,
        task_id: uuid.UUID,
        agent_id: uuid.UUID,
        enable_external_read: bool,
        cancel_flag: asyncio.Event,
        settings: Settings,
        resume_value: Any | None = None,
        section22_tool_id: str | None = None,
        section22_payload: dict[str, Any] | None = None,
        enable_coding: bool = False,
        initiative_type: str = "OWNER_DIRECTED",
    ) -> None:
        """Background LangGraph for OWNER_DIRECTED / CLIENT_DELIVERY / commercial (D-24/D-01)."""
        self._inspect[task_run_id] = {
            **self._inspect.get(task_run_id, {}),
            "status": TaskStatus.RUNNING.value,
            "cancelled": False,
            "initiative_type": initiative_type,
        }
        try:
            # Ensure checkpointer is available (lifespan soft-fail / tests).
            if get_checkpointer() is None:
                await setup_checkpointer(settings)

            factory = get_session_factory()
            # Fresh start: CREATED→READY→LEASED→RUNNING. Resume already RUNNING.
            if resume_value is None:
                async with factory() as session:
                    await commands.transition_task_run(
                        session,
                        run_id=task_run_id,
                        target=TaskStatus.READY,
                        actor_id="runtime",
                    )
                async with factory() as session:
                    await commands.transition_task_run(
                        session,
                        run_id=task_run_id,
                        target=TaskStatus.LEASED,
                        actor_id="runtime",
                    )
                async with factory() as session:
                    await commands.transition_task_run(
                        session,
                        run_id=task_run_id,
                        target=TaskStatus.RUNNING,
                        actor_id="runtime",
                    )

            if cancel_flag.is_set():
                await self._mark_cancelled(task_run_id)
                return

            run_kwargs = dict(
                task_id=task_id,
                task_run_id=task_run_id,
                agent_id=agent_id,
                enable_external_read=enable_external_read,
                enable_coding=enable_coding,
                settings=settings,
                cancel_flag=cancel_flag,
                resume_value=resume_value,
                section22_tool_id=section22_tool_id,
                section22_payload=section22_payload,
            )
            if initiative_type == "CLIENT_DELIVERY":
                from orchestration.langgraph.client_delivery import run_client_delivery

                result = await run_client_delivery(**run_kwargs)
            elif initiative_type in {
                "AUTONOMOUS_COMMERCIAL",
                "OWNER_SPONSORED_COMMERCIAL",
            }:
                from orchestration.langgraph.commercial import run_commercial_orchestrator

                factory_meta = get_session_factory()
                async with factory_meta() as session:
                    run_row = await session.get(TaskRun, task_run_id)
                    rm = dict(run_row.metadata_json or {}) if run_row is not None else {}
                # D-02: sponsored skips opportunity; metadata may override explicitly.
                if "skip_opportunity" in rm:
                    skip_opportunity = bool(rm.get("skip_opportunity"))
                else:
                    skip_opportunity = (
                        initiative_type == "OWNER_SPONSORED_COMMERCIAL"
                    )
                run_kwargs["skip_opportunity"] = skip_opportunity
                thesis = rm.get("thesis") or rm.get("message")
                if thesis is not None and str(thesis).strip():
                    run_kwargs["thesis"] = str(thesis).strip()
                result = await run_commercial_orchestrator(**run_kwargs)
            else:
                from orchestration.langgraph.owner_directed import run_owner_directed

                # CEO Chat: owner turn text from TaskRun metadata into model node
                factory_meta = get_session_factory()
                async with factory_meta() as session:
                    run_row = await session.get(TaskRun, task_run_id)
                    rm = dict(run_row.metadata_json or {}) if run_row is not None else {}
                if rm.get("ceo_chat") and rm.get("message"):
                    run_kwargs["ceo_message"] = str(rm.get("message"))
                result = await run_owner_directed(**run_kwargs)
            if cancel_flag.is_set() or (result or {}).get("cancelled"):
                await self._mark_cancelled(task_run_id)
                return

            status = str((result or {}).get("status") or TaskStatus.SUCCEEDED.value)
            coding_job_id = (result or {}).get("coding_job_id")
            self._inspect[task_run_id] = {
                **self._inspect.get(task_run_id, {}),
                "status": status,
                "graph_result": result,
                "coding_job_id": coding_job_id,
                "cancelled": False,
                "interrupt_payload": (result or {}).get("interrupt_payload"),
                "initiative_type": initiative_type,
            }
            if status == TaskStatus.WAITING_APPROVAL.value:
                async with factory() as session:
                    run = await session.get(TaskRun, task_run_id)
                    if run is not None and run.status == TaskStatus.RUNNING.value:
                        await commands.transition_task_run(
                            session,
                            run_id=task_run_id,
                            target=TaskStatus.WAITING_APPROVAL,
                            actor_id="runtime",
                        )
                return
            if status == TaskStatus.SUCCEEDED.value:
                async with factory() as session:
                    run = await session.get(TaskRun, task_run_id)
                    if run is not None and run.status == TaskStatus.RUNNING.value:
                        await commands.transition_task_run(
                            session,
                            run_id=task_run_id,
                            target=TaskStatus.SUCCEEDED,
                            actor_id="runtime",
                        )
            elif status == TaskStatus.FAILED.value:
                async with factory() as session:
                    run = await session.get(TaskRun, task_run_id)
                    if run is not None and run.status not in TERMINAL:
                        await commands.transition_task_run(
                            session,
                            run_id=task_run_id,
                            target=TaskStatus.FAILED,
                            actor_id="runtime",
                            error_message=str((result or {}).get("error") or "graph failed"),
                        )
        except asyncio.CancelledError:
            await self._mark_cancelled(task_run_id)
            raise
        except Exception as exc:
            logger.exception(
                "%s graph failed task_run_id=%s", initiative_type, task_run_id
            )
            self._inspect[task_run_id] = {
                **self._inspect.get(task_run_id, {}),
                "status": TaskStatus.FAILED.value,
                "error": str(exc),
                "cancelled": False,
            }
            try:
                factory = get_session_factory()
                async with factory() as session:
                    run = await session.get(TaskRun, task_run_id)
                    if run is not None and run.status not in TERMINAL:
                        await commands.transition_task_run(
                            session,
                            run_id=task_run_id,
                            target=TaskStatus.FAILED,
                            actor_id="runtime",
                            error_message=str(exc),
                        )
            except Exception:
                logger.warning("failed to mark TaskRun FAILED", exc_info=True)

    async def _mark_cancelled(self, task_run_id: uuid.UUID) -> None:
        self._inspect[task_run_id] = {
            **self._inspect.get(task_run_id, {}),
            "status": TaskStatus.CANCELLED.value,
            "cancelled": True,
        }
        try:
            factory = get_session_factory()
            async with factory() as session:
                run = await session.get(TaskRun, task_run_id)
                if run is not None and run.status not in TERMINAL:
                    await commands.transition_task_run(
                        session,
                        run_id=task_run_id,
                        target=TaskStatus.CANCELLED,
                        actor_id="runtime",
                        error_message="cancelled",
                    )
        except Exception:
            logger.warning("cancel mark failed", exc_info=True)

    def _on_bg_done(self, run_id: uuid.UUID, task: asyncio.Task[Any]) -> None:
        self._bg_tasks.pop(run_id, None)
        if task.cancelled():
            return
        exc = task.exception() if not task.cancelled() else None
        if exc is not None:
            logger.debug("background run %s finished with error: %s", run_id, exc)

    async def await_run(
        self, run_id: uuid.UUID, *, timeout: float = 60.0
    ) -> RunStatus:
        """Wait for background graph (CEO Chat sync turn). Returns inspect snapshot."""
        bg = self._bg_tasks.get(run_id)
        if bg is not None and not bg.done():
            try:
                await asyncio.wait_for(asyncio.shield(bg), timeout=timeout)
            except TimeoutError:
                logger.info("await_run timeout run_id=%s after %ss", run_id, timeout)
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.debug("await_run bg error run_id=%s", run_id, exc_info=True)
        return await self.get_status(run_id)

    @staticmethod
    async def _initiative_type(session: AsyncSession, task: Task) -> str | None:
        project = await session.get(Project, task.project_id)
        if project is None or project.initiative_id is None:
            return None
        initiative = await session.get(Initiative, project.initiative_id)
        if initiative is None:
            return None
        return str(initiative.initiative_type)

    @staticmethod
    async def _require_active_agent_credential(
        session: AsyncSession, agent_id: uuid.UUID
    ) -> None:
        result = await session.execute(
            select(AgentCredential).where(
                AgentCredential.agent_id == agent_id,
                AgentCredential.status == "active",
            )
        )
        if result.scalar_one_or_none() is None:
            raise AgentRuntimeError(
                "validation",
                f"Agent {agent_id} has no active credential (D-14)",
            )

    @staticmethod
    async def _find_active_run(session: AsyncSession, task_id: uuid.UUID) -> TaskRun | None:
        result = await session.execute(
            select(TaskRun)
            .where(TaskRun.task_id == task_id, TaskRun.status.in_(_ACTIVE_RUN_STATUSES))
            .order_by(TaskRun.created_at.desc())
        )
        return result.scalars().first()


_SERVICE: AgentRuntimeService | None = None


def get_runtime_service() -> AgentRuntimeService:
    """Process-wide AgentRuntimeService singleton."""
    global _SERVICE
    if _SERVICE is None:
        _SERVICE = AgentRuntimeService()
    return _SERVICE


def reset_runtime_service_for_tests() -> None:
    """Clear singleton — tests only."""
    global _SERVICE
    _SERVICE = None


async def gateway_as_task_agent(
    *,
    session: AsyncSession,
    agent_id: uuid.UUID,
    tool_id: str,
    payload: dict[str, Any],
    settings: Settings | None = None,
    idempotency_key: str | None = None,
) -> Any:
    """Call shared gateway_execute in-process as Task's Agent (D-14/D-16; no HTTP loopback).

    Verifies an active credential row exists for agent_id, then presents
    GatewaySubject(type=agent, id=agent_id) — never Owner token, never a shared global.
    """
    cfg = settings if settings is not None else get_settings()
    result = await session.execute(
        select(AgentCredential).where(
            AgentCredential.agent_id == agent_id,
            AgentCredential.status == "active",
        )
    )
    if result.scalar_one_or_none() is None:
        raise AgentRuntimeError(
            "validation",
            f"Agent {agent_id} has no active credential for Gateway side effects",
        )
    subject = GatewaySubject(type="agent", id=str(agent_id))
    ctx = GatewayContext(
        session=session,
        subject=subject,
        policy=_policy_for(cfg),
        settings=cfg,
    )
    key = idempotency_key or str(uuid.uuid4())
    return await gateway_execute(
        ctx,
        tool_id=tool_id,
        payload=payload,
        idempotency_key=key,
    )
