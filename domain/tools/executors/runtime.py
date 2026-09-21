"""Gateway executors for runtime.start|resume|cancel|inspect (R2/R0)."""

from __future__ import annotations

from typing import Any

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


async def execute_runtime_start(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    """runtime.start — create TaskRun + async graph; return immediately (D-17/D-33/D-34)."""
    tool_id = "runtime.start"
    task_id, err = require_uuid(tool_id, payload.get("task_id"), field="task_id")
    if err:
        return err
    enable_er = bool(payload.get("enable_external_read", False))
    try:
        handle = await _service().start_run(
            RunRequest(
                task_id=task_id,
                enable_external_read=enable_er,
                actor_id=str(ctx.subject.id),
                metadata={
                    k: v
                    for k, v in payload.items()
                    if k not in {"task_id", "enable_external_read"}
                },
            )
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
    value = payload.get("resume", payload.get("value", True))
    try:
        handle = await _service().resume_run(run_id, ResumeInput(value=value))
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
