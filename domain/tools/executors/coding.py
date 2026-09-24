"""Gateway executors for coding.* / browser.execute (D-25 / D-26 / SPEC kill).

Creates Core Job SoT then calls WC; stub adapter completes to SUCCEEDED in-process (D-40).
Never UPDATEs Task.status — only core.jobs (T-05-SOT).
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import select

from apps.api.routes.workers_callbacks import hash_job_token, mint_job_token
from domain.tools.executors._errors import map_exc, not_found, require_uuid, validation_error
from domain.tools.responses import GatewayResult, deny, ok
from storage.db.models import Job, Task
from workers.adapters.stub import StubCodingRuntime
from workers.client import WcClient, WcClientError

_ALLOWED_ADAPTERS = frozenset({"stub", "openhands", "browser"})

_wc_override: WcClient | None = None


def set_wc_client_override(client: WcClient | None) -> None:
    """Tests only — inject MockTransport-backed WcClient."""
    global _wc_override
    _wc_override = client


def _wc_client(settings: Any) -> WcClient:
    if _wc_override is not None:
        return _wc_override
    return WcClient(
        base_url=str(settings.wc_base_url or ""),
        service_token=str(settings.wc_service_token or ""),
    )


def _coding_disabled(ctx: Any, tool_id: str) -> GatewayResult | None:
    settings = ctx.settings
    if not getattr(settings, "enable_coding_workers", False) or getattr(
        settings, "disable_workers", True
    ):
        return deny(
            tool_id,
            code="coding.disabled",
            message="coding workers disabled by kill switch",
        )
    return None


def _job_dict(job: Job) -> dict[str, Any]:
    return {
        "id": str(job.id),
        "task_id": str(job.task_id),
        "task_run_id": str(job.task_run_id) if job.task_run_id else None,
        "status": job.status,
        "profile": job.profile,
        "adapter": job.adapter,
        "created_at": job.created_at.isoformat() if job.created_at else None,
        "updated_at": job.updated_at.isoformat() if job.updated_at else None,
        "terminal_at": job.terminal_at.isoformat() if job.terminal_at else None,
        "meta": dict(job.meta or {}),
    }


async def _create_and_dispatch(
    ctx: Any,
    *,
    tool_id: str,
    task_id: UUID,
    profile: str,
    adapter: str,
    task_run_id: UUID | None = None,
    extra_meta: dict[str, Any] | None = None,
) -> GatewayResult:
    """Insert Job QUEUED → WC create → RUNNING; stub completes to SUCCEEDED."""
    task = await ctx.session.get(Task, task_id)
    if task is None:
        return not_found(tool_id, f"task {task_id} not found")

    callback_token = mint_job_token()
    meta: dict[str, Any] = {
        "callback_token_hash": hash_job_token(callback_token),
        **(extra_meta or {}),
    }
    job = Job(
        task_id=task_id,
        task_run_id=task_run_id,
        status="QUEUED",
        profile=profile,
        adapter=adapter,
        meta=meta,
    )
    ctx.session.add(job)
    await ctx.session.flush()

    try:
        wc = _wc_client(ctx.settings)
        wc_resp = await wc.create_job(
            profile=profile,
            adapter=adapter,
            meta={"core_job_id": str(job.id)},
        )
    except WcClientError as exc:
        job.status = "FAILED"
        job.terminal_at = datetime.now(UTC)
        fail_meta = dict(job.meta or {})
        fail_meta["error"] = exc.message
        fail_meta["error_code"] = exc.code
        job.meta = fail_meta
        await ctx.session.flush()
        return deny(tool_id, code="wc_create_failed", message=exc.message)

    run_meta = dict(job.meta or {})
    run_meta["wc_job_id"] = str(wc_resp.get("id") or "")
    job.meta = run_meta
    job.status = "RUNNING"
    await ctx.session.flush()

    # CI / default stub path: complete FSM without LLM (D-40)
    if adapter == "stub":
        handle = await StubCodingRuntime().start(
            {"id": str(job.id), "profile": profile}
        )
        job.status = handle.status
        stub_meta = dict(job.meta or {})
        stub_meta["branch"] = handle.branch
        stub_meta["mr_iid"] = handle.mr_iid
        stub_meta["message"] = handle.message
        if handle.detail:
            stub_meta["detail"] = handle.detail
        job.meta = stub_meta
        if handle.status in {"SUCCEEDED", "FAILED", "CANCELLED", "ORPHANED"}:
            job.terminal_at = datetime.now(UTC)
        await ctx.session.flush()

    return ok(
        tool_id,
        {
            "job_id": str(job.id),
            "status": job.status,
            "profile": job.profile,
            "adapter": job.adapter,
            "wc_job_id": (job.meta or {}).get("wc_job_id"),
        },
    )


async def execute_coding_execute(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "coding.execute"
    disabled = _coding_disabled(ctx, tool_id)
    if disabled:
        return disabled

    task_id, err = require_uuid(tool_id, payload.get("task_id"), field="task_id")
    if err:
        return err

    profile = str(payload.get("profile") or "coding_default")
    adapter = str(payload.get("adapter") or "stub")
    if adapter not in _ALLOWED_ADAPTERS:
        return validation_error(
            tool_id, f"adapter must be one of {sorted(_ALLOWED_ADAPTERS)}"
        )

    task_run_id: UUID | None = None
    if payload.get("task_run_id") is not None:
        task_run_id, tr_err = require_uuid(
            tool_id, payload.get("task_run_id"), field="task_run_id"
        )
        if tr_err:
            return tr_err

    try:
        return await _create_and_dispatch(
            ctx,
            tool_id=tool_id,
            task_id=task_id,
            profile=profile,
            adapter=adapter,
            task_run_id=task_run_id,
        )
    except Exception as exc:
        mapped = map_exc(tool_id, exc)
        if mapped is not None:
            return mapped
        raise


async def execute_browser_execute(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    """browser.execute — job path with adapter=browser (full browser profile in 05-11)."""
    tool_id = "browser.execute"
    disabled = _coding_disabled(ctx, tool_id)
    if disabled:
        return disabled

    task_id, err = require_uuid(tool_id, payload.get("task_id"), field="task_id")
    if err:
        return err

    profile = str(payload.get("profile") or "browser_default")
    # Until 05-11: still create Job + WC; use stub completion if requested
    adapter = str(payload.get("adapter") or "browser")
    if adapter not in _ALLOWED_ADAPTERS:
        return validation_error(
            tool_id, f"adapter must be one of {sorted(_ALLOWED_ADAPTERS)}"
        )

    try:
        return await _create_and_dispatch(
            ctx,
            tool_id=tool_id,
            task_id=task_id,
            profile=profile,
            adapter=adapter,
            extra_meta={"kind": "browser"},
        )
    except Exception as exc:
        mapped = map_exc(tool_id, exc)
        if mapped is not None:
            return mapped
        raise


async def execute_coding_job_get(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "coding.job.get"
    job_id, err = require_uuid(tool_id, payload.get("job_id"), field="job_id")
    if err:
        return err
    job = await ctx.session.get(Job, job_id)
    if job is None:
        return not_found(tool_id, f"job {job_id} not found")
    return ok(tool_id, _job_dict(job))


async def execute_coding_job_list(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "coding.job.list"
    limit = int(payload.get("limit") or 100)
    limit = max(1, min(limit, 200))
    stmt = select(Job).order_by(Job.created_at.desc()).limit(limit)
    if payload.get("task_id") is not None:
        task_id, err = require_uuid(tool_id, payload.get("task_id"), field="task_id")
        if err:
            return err
        stmt = stmt.where(Job.task_id == task_id)
    if payload.get("status"):
        stmt = stmt.where(Job.status == str(payload["status"]))
    result = await ctx.session.execute(stmt)
    rows = list(result.scalars().all())
    return ok(tool_id, {"items": [_job_dict(j) for j in rows]})


async def execute_coding_job_cancel(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "coding.job.cancel"
    disabled = _coding_disabled(ctx, tool_id)
    if disabled:
        return disabled

    job_id, err = require_uuid(tool_id, payload.get("job_id"), field="job_id")
    if err:
        return err
    job = await ctx.session.get(Job, job_id)
    if job is None:
        return not_found(tool_id, f"job {job_id} not found")
    if job.status in {"SUCCEEDED", "FAILED", "CANCELLED", "ORPHANED"}:
        return ok(tool_id, {**_job_dict(job), "cancelled": False, "already_terminal": True})

    wc_job_id = (job.meta or {}).get("wc_job_id")
    if wc_job_id:
        try:
            await _wc_client(ctx.settings).cancel(str(wc_job_id))
        except WcClientError as exc:
            return deny(tool_id, code="wc_cancel_failed", message=exc.message)

    job.status = "CANCELLED"
    job.terminal_at = datetime.now(UTC)
    await ctx.session.flush()
    return ok(tool_id, {**_job_dict(job), "cancelled": True})


CODING_EXECUTORS: dict[str, Any] = {
    "coding.execute": execute_coding_execute,
    "coding.job.get": execute_coding_job_get,
    "coding.job.list": execute_coding_job_list,
    "coding.job.cancel": execute_coding_job_cancel,
    "browser.execute": execute_browser_execute,
}
