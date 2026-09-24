"""Gateway executors for runtime.start|resume|cancel|inspect (R2/R0).

CEO Chat (D-14/D-15): when payload.ceo_chat=true, persist owner turn then
delegate to AgentRuntime; never call LiteLLM from this module.
"""

from __future__ import annotations

from typing import Any
from uuid import UUID

from domain.tools.executors._errors import map_exc, not_found, require_uuid, validation_error
from domain.tools.responses import GatewayResult, conflict, deny, ok
from orchestration.runtime.protocol import AgentRuntimeError, ResumeInput, RunRequest


def _map_runtime_error(tool_id: str, exc: AgentRuntimeError) -> GatewayResult:
    if exc.code == "not_found":
        return not_found(tool_id, exc.message)
    if exc.code == "conflict":
        return conflict(tool_id, code="conflict", message=exc.message)
    if exc.code == "unsupported":
        return deny(tool_id, code="unsupported", message=exc.message)
    if exc.code == "validation":
        return validation_error(tool_id, exc.message)
    return deny(tool_id, code=exc.code, message=exc.message)


def _service():
    from orchestration.runtime.service import get_runtime_service

    return get_runtime_service()


def _ceo_chat_flag(payload: dict[str, Any]) -> bool:
    val = payload.get("ceo_chat")
    if isinstance(val, bool):
        return val
    if isinstance(val, str):
        return val.strip().lower() in {"1", "true", "yes"}
    return bool(val)


def _ceo_message_text(payload: dict[str, Any]) -> str | None:
    raw = payload.get("message")
    if raw is None:
        raw = payload.get("text")
    if raw is None:
        return None
    text = str(raw).strip()
    return text or None


async def _prepare_ceo_chat_start(
    ctx: Any, tool_id: str, payload: dict[str, Any], task_id: UUID
) -> GatewayResult | None:
    """Validate Owner + agent; persist owner message. Returns deny result or None."""
    subject = getattr(ctx, "subject", None)
    if subject is None or getattr(subject, "type", None) != "owner":
        return deny(
            tool_id,
            code="ceo_chat.owner_required",
            message="CEO Chat send requires Owner authentication",
        )
    from domain.channels.ceo_chat import (
        CeoChatError,
        agent_has_active_credential,
        append_message,
        ensure_session,
    )
    from storage.db.models import Task

    try:
        session_task = await ensure_session(ctx.session, actor_id=str(subject.id))
    except CeoChatError as exc:
        return deny(tool_id, code=exc.code, message=exc.message)

    if session_task.id != task_id:
        task = await ctx.session.get(Task, task_id)
        if task is None:
            return not_found(tool_id, "Task not found")
        if not bool((task.metadata_json or {}).get("ceo_chat")):
            return deny(
                tool_id,
                code="ceo_chat.task_mismatch",
                message="task_id is not the CEO Chat session task",
            )
        if task.assigned_agent_id is None:
            return deny(
                tool_id,
                code="ceo_chat.agent_missing",
                message="CEO Chat task has no assigned agent",
            )
        if not await agent_has_active_credential(ctx.session, task.assigned_agent_id):
            return deny(
                tool_id,
                code="ceo_chat.agent_unconfigured",
                message="CEO agent has no active credential (fail closed)",
            )
    else:
        if session_task.assigned_agent_id is None:
            return deny(
                tool_id,
                code="ceo_chat.agent_missing",
                message="CEO Chat task has no assigned agent",
            )
        if not await agent_has_active_credential(
            ctx.session, session_task.assigned_agent_id
        ):
            return deny(
                tool_id,
                code="ceo_chat.agent_unconfigured",
                message="CEO agent has no active credential (fail closed)",
            )

    message = _ceo_message_text(payload)
    if not message:
        return validation_error(tool_id, "ceo_chat send requires message text")
    try:
        await append_message(ctx.session, role="owner", body=message)
    except CeoChatError as exc:
        return deny(tool_id, code=exc.code, message=exc.message)
    await ctx.session.flush()
    return None


async def _finalize_ceo_chat_turn(
    ctx: Any,
    *,
    task_run_id: UUID | None,
    agent_body: str,
) -> None:
    from domain.channels.ceo_chat import append_message
    from storage.db.models import TaskRun

    linked: UUID | None = None
    if task_run_id is not None:
        run = await ctx.session.get(TaskRun, task_run_id)
        if run is not None:
            linked = task_run_id
    await append_message(
        ctx.session,
        role="agent",
        body=agent_body,
        task_run_id=linked,
    )
    await ctx.session.flush()


async def execute_runtime_start(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    """runtime.start — create TaskRun + async graph; return immediately (D-17/D-33/D-34)."""
    tool_id = "runtime.start"
    task_id, err = require_uuid(tool_id, payload.get("task_id"), field="task_id")
    if err:
        return err
    ceo_chat = _ceo_chat_flag(payload)
    if ceo_chat:
        prep = await _prepare_ceo_chat_start(ctx, tool_id, payload, task_id)
        if prep is not None:
            return prep
    enable_er = bool(payload.get("enable_external_read", False))
    # CEO Chat must never trigger coding workers (global ENABLE_CODING_WORKERS).
    meta = {
        k: v
        for k, v in payload.items()
        if k not in {"task_id", "enable_external_read"}
    }
    if ceo_chat:
        meta["enable_coding"] = False
        meta["ceo_chat"] = True
    try:
        handle = await _service().start_run(
            RunRequest(
                task_id=task_id,
                enable_external_read=enable_er,
                actor_id=str(ctx.subject.id),
                metadata=meta,
            )
        )
        if ceo_chat:
            status = str(handle.status or "")
            agent_body = "in_progress"
            try:
                done = await _service().await_run(handle.task_run_id, timeout=55.0)
                status = str(done.status or status)
                detail = done.detail if isinstance(done.detail, dict) else {}
                graph = detail.get("graph_result") if isinstance(detail, dict) else None
                if isinstance(graph, dict):
                    out = graph.get("model_output")
                    if out:
                        agent_body = str(out)
                    elif graph.get("error"):
                        agent_body = f"Ошибка: {graph.get('error')}"
                    elif status in {"FAILED", "failed"}:
                        agent_body = done.error_message or "Ошибка выполнения"
                    elif status not in {"SUCCEEDED", "COMPLETED", "succeeded"}:
                        agent_body = "in_progress"
                elif done.error_message:
                    agent_body = str(done.error_message)
                elif status in {"SUCCEEDED", "COMPLETED", "succeeded"}:
                    agent_body = status
            except Exception:
                agent_body = "in_progress"
            await _finalize_ceo_chat_turn(
                ctx,
                task_run_id=handle.task_run_id,
                agent_body=agent_body,
            )
            return ok(
                tool_id,
                {
                    "task_run_id": str(handle.task_run_id),
                    "task_id": str(handle.task_id),
                    "status": status,
                    "message": agent_body,
                    "ceo_chat": True,
                },
            )
        return ok(
            tool_id,
            {
                "task_run_id": str(handle.task_run_id),
                "task_id": str(handle.task_id),
                "status": handle.status,
                "message": handle.message,
            },
        )
    except AgentRuntimeError as exc:
        return _map_runtime_error(tool_id, exc)
    except Exception as exc:
        mapped = map_exc(tool_id, exc)
        if mapped is not None:
            return mapped
        raise


async def execute_runtime_resume(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "runtime.resume"
    run_id, err = require_uuid(tool_id, payload.get("task_run_id"), field="task_run_id")
    if err:
        return err
    ceo_chat = _ceo_chat_flag(payload)
    if ceo_chat:
        subject = getattr(ctx, "subject", None)
        if subject is None or getattr(subject, "type", None) != "owner":
            return deny(
                tool_id,
                code="ceo_chat.owner_required",
                message="CEO Chat resume requires Owner authentication",
            )
        message = _ceo_message_text(payload)
        if message:
            from domain.channels.ceo_chat import CeoChatError, append_message

            try:
                await append_message(ctx.session, role="owner", body=message)
            except CeoChatError as exc:
                return deny(tool_id, code=exc.code, message=exc.message)
            await ctx.session.flush()
    value = payload.get("resume", payload.get("value", True))
    if ceo_chat and _ceo_message_text(payload) is not None:
        # Prefer message as resume value when Owner sends a chat turn.
        value = _ceo_message_text(payload)
    try:
        handle = await _service().resume_run(run_id, ResumeInput(value=value))
        if ceo_chat:
            status = str(handle.status or "")
            if status in {"SUCCEEDED", "COMPLETED"} and handle.message:
                agent_body = str(handle.message)
            else:
                agent_body = "in_progress"
            await _finalize_ceo_chat_turn(
                ctx,
                task_run_id=handle.task_run_id,
                agent_body=agent_body,
            )
        return ok(
            tool_id,
            {
                "task_run_id": str(handle.task_run_id),
                "task_id": str(handle.task_id),
                "status": handle.status,
                "message": handle.message,
                **({"ceo_chat": True} if ceo_chat else {}),
            },
        )
    except AgentRuntimeError as exc:
        return _map_runtime_error(tool_id, exc)
    except Exception as exc:
        mapped = map_exc(tool_id, exc)
        if mapped is not None:
            return mapped
        raise


async def execute_runtime_cancel(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "runtime.cancel"
    run_id, err = require_uuid(tool_id, payload.get("task_run_id"), field="task_run_id")
    if err:
        return err
    try:
        svc = _service()
        await svc.cancel_run(run_id)
        status = await svc.get_status(run_id)
        return ok(
            tool_id,
            {
                "task_run_id": str(run_id),
                "status": status.status,
                "cancelled": status.cancelled,
            },
        )
    except AgentRuntimeError as exc:
        return _map_runtime_error(tool_id, exc)
    except Exception as exc:
        mapped = map_exc(tool_id, exc)
        if mapped is not None:
            return mapped
        raise


async def execute_runtime_inspect(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "runtime.inspect"
    run_id, err = require_uuid(tool_id, payload.get("task_run_id"), field="task_run_id")
    if err:
        return err
    try:
        status = await _service().get_status(run_id)
        return ok(
            tool_id,
            {
                "task_run_id": str(status.task_run_id),
                "task_id": str(status.task_id),
                "status": status.status,
                "cancelled": status.cancelled,
                "error_message": status.error_message,
                "detail": status.detail,
            },
        )
    except AgentRuntimeError as exc:
        return _map_runtime_error(tool_id, exc)
    except Exception as exc:
        mapped = map_exc(tool_id, exc)
        if mapped is not None:
            return mapped
        raise


RUNTIME_EXECUTORS: dict[str, Any] = {
    "runtime.start": execute_runtime_start,
    "runtime.resume": execute_runtime_resume,
    "runtime.cancel": execute_runtime_cancel,
    "runtime.inspect": execute_runtime_inspect,
}
