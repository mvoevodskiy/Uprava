"""Gateway executors for coding.* / browser.execute / preview.* / coding.merge.* (D-25).

Creates Core Job SoT then calls WC; stub adapter completes to SUCCEEDED in-process (D-40).
Preview tools call staging orch (D-09) and persist core.previews (Postgres SoT).
Forge: ephemeral GitLab tokens + trusted MR ensure on Core (D-20/D-21/D-42) — never
inject ``uprava-bot`` PAT into sandbox. Merge via coding.merge.* + Approvals (CODE-04).
Never UPDATEs Task.status — only core.jobs (T-05-SOT).
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import select

from apps.api.routes.workers_callbacks import hash_job_token, mint_job_token
from domain.approvals.service import (
    CODING_MERGE_ACTION,
    create_action_request_with_approval,
)
from domain.preview.allocator import DEFAULT_TTL_SEC, QuotaExceededError
from domain.secrets.gitlab_tokens import (
    create_secret_reference_for_mint,
    default_vault,
    persist_secret_reference,
)
from domain.secrets.store import load_gitlab_bot_token
from domain.tools.executors._errors import map_exc, not_found, require_uuid, validation_error
from domain.tools.responses import GatewayResult, deny, ok
from integrations.adapters.gitlab_ce import GitLabCeClient, GitLabCeError
from integrations.orch.client import OrchClient, OrchClientError, orch_client_from_settings
from llm.accounting.writer import record_infra_cost, record_worker_cost
from storage.db.models import Job, Preview, Project, Task
from workers.adapters.browser import BrowserRuntime
from workers.adapters.stub import StubCodingRuntime
from workers.client import WcClient, WcClientError

_ALLOWED_ADAPTERS = frozenset({"stub", "openhands", "browser"})
_TERMINAL_STATUSES = frozenset({"SUCCEEDED", "FAILED", "CANCELLED", "ORPHANED"})

_wc_override: WcClient | None = None
_orch_override: OrchClient | None = None
_gitlab_override: GitLabCeClient | None = None


def set_wc_client_override(client: WcClient | None) -> None:
    """Tests only — inject MockTransport-backed WcClient."""
    global _wc_override
    _wc_override = client


def set_orch_client_override(client: OrchClient | None) -> None:
    """Tests only — inject in-memory orch backend."""
    global _orch_override
    _orch_override = client


def set_gitlab_client_override(client: GitLabCeClient | None) -> None:
    """Tests only — inject MockTransport-backed GitLabCeClient (bot on Core)."""
    global _gitlab_override
    _gitlab_override = client


def _wc_client(settings: Any) -> WcClient:
    if _wc_override is not None:
        return _wc_override
    return WcClient(
        base_url=str(settings.wc_base_url or ""),
        service_token=str(settings.wc_service_token or ""),
    )


def _orch_client(settings: Any) -> OrchClient:
    if _orch_override is not None:
        return _orch_override
    return orch_client_from_settings(settings)


def _gitlab_client(settings: Any) -> GitLabCeClient:
    if _gitlab_override is not None:
        return _gitlab_override
    bot = load_gitlab_bot_token(settings)
    return GitLabCeClient.from_settings(settings, bot_token=bot or None)


def _truthy(value: Any) -> bool:
    if isinstance(value, bool):
        return value
    if value is None:
        return False
    return str(value).strip().lower() in {"1", "true", "yes", "on"}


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
    meta = dict(job.meta or {})
    # Owner UI merge deep-link (D-33): prefer explicit meta keys from Runtime/merge flow.
    approval_id = (
        meta.get("approval_id")
        or meta.get("merge_approval_id")
        or meta.get("pending_approval_id")
    )
    out: dict[str, Any] = {
        "id": str(job.id),
        "task_id": str(job.task_id),
        "task_run_id": str(job.task_run_id) if job.task_run_id else None,
        "status": job.status,
        "profile": job.profile,
        "adapter": job.adapter,
        "created_at": job.created_at.isoformat() if job.created_at else None,
        "updated_at": job.updated_at.isoformat() if job.updated_at else None,
        "terminal_at": job.terminal_at.isoformat() if job.terminal_at else None,
        "meta": meta,
    }
    if approval_id:
        out["approval_id"] = str(approval_id)
    return out


async def _preview_for_job(ctx: Any, job_id: UUID) -> dict[str, Any] | None:
    """Latest Preview linked to job (prefer active, then any) for Owner UI (D-34)."""
    result = await ctx.session.execute(
        select(Preview)
        .where(Preview.job_id == job_id)
        .order_by(Preview.expires_at.desc())
    )
    rows = list(result.scalars().all())
    if not rows:
        return None
    active = [r for r in rows if r.status in ("allocating", "active")]
    row = active[0] if active else rows[0]
    return _preview_dict(row)


def _preview_dict(row: Preview) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "initiative_id": str(row.initiative_id),
        "job_id": str(row.job_id) if row.job_id else None,
        "port": row.port,
        "lan_url": row.lan_url,
        "expires_at": row.expires_at.isoformat() if row.expires_at else None,
        "status": row.status,
    }


def _looks_uuid(value: str) -> bool:
    try:
        UUID(value)
        return True
    except (ValueError, TypeError):
        return False


async def _resolve_initiative_id(
    ctx: Any, tool_id: str, payload: dict[str, Any]
) -> tuple[UUID | None, GatewayResult | None]:
    if payload.get("initiative_id"):
        return require_uuid(tool_id, payload.get("initiative_id"), field="initiative_id")
    if payload.get("job_id"):
        job_id, err = require_uuid(tool_id, payload.get("job_id"), field="job_id")
        if err:
            return None, err
        job = await ctx.session.get(Job, job_id)
        if job is None:
            return None, not_found(tool_id, f"job {job_id} not found")
        task = await ctx.session.get(Task, job.task_id)
        if task is None:
            return None, not_found(tool_id, f"task {job.task_id} not found")
        project = await ctx.session.get(Project, task.project_id)
        if project is None or project.initiative_id is None:
            return None, validation_error(tool_id, "job task project has no initiative_id")
        return project.initiative_id, None
    return None, validation_error(tool_id, "initiative_id or job_id required")


async def _cleanup_job_previews(ctx: Any, job_id: UUID) -> None:
    """On cancel/orphan — free orch ports for linked previews (Pitfall 4)."""
    result = await ctx.session.execute(
        select(Preview).where(
            Preview.job_id == job_id,
            Preview.status.in_(("allocating", "active")),
        )
    )
    rows = list(result.scalars().all())
    if not rows:
        return
    orch = _orch_client(ctx.settings)
    for row in rows:
        try:
            await orch.destroy(str(row.id))
        except OrchClientError:
            pass
        row.status = "released"


async def _mint_job_gitlab_token(
    ctx: Any,
    *,
    tool_id: str,
    job: Job,
    project_id: int | str,
) -> GatewayResult | None:
    """Mint ephemeral Project Access Token; persist SecretReference; vault plaintext.

    Returns deny GatewayResult on failure; None on success.
    """
    bot = load_gitlab_bot_token(ctx.settings)
    if not bot and _gitlab_override is None:
        return deny(
            tool_id,
            code="forge.bot_token_missing",
            message="gitlab bot token missing on Core — cannot mint job token",
        )
    client = _gitlab_client(ctx.settings)
    expires = (datetime.now(UTC) + timedelta(days=1)).date().isoformat()
    try:
        minted = await client.create_project_access_token(
            project_id=project_id,
            name=f"job-{job.id}",
            scopes=["write_repository", "api"],
            expires_at=expires,
        )
    except GitLabCeError as exc:
        return deny(
            tool_id,
            code="forge.token_mint_failed",
            message=str(exc),
        )

    draft = create_secret_reference_for_mint(
        job_id=job.id,
        mint=minted,
        project_id=project_id,
        vault=default_vault(),
        scope="write_repository,api",
    )
    persist_secret_reference(ctx.session, draft)
    meta = dict(job.meta or {})
    meta["secret_ref_id"] = str(draft.id)
    meta["gitlab_project_id"] = (
        int(project_id) if str(project_id).isdigit() else project_id
    )
    meta["gitlab_token_id"] = minted.id
    # Never store bot or ephemeral plaintext in job.meta
    job.meta = meta
    await ctx.session.flush()
    return None


async def _ensure_mr_after_success(
    ctx: Any,
    *,
    job: Job,
    project_id: int | str,
    source_branch: str,
    target_branch: str,
    title: str,
    description: str = "",
) -> None:
    """Trusted Core path — create/find MR with bot PAT (D-21). Not called from job sandbox."""
    client = _gitlab_client(ctx.settings)
    mr = await client.ensure_merge_request(
        project_id=project_id,
        source_branch=source_branch,
        target_branch=target_branch,
        title=title,
        description=description,
    )
    meta = dict(job.meta or {})
    meta["mr_iid"] = mr.iid
    meta["mr_url"] = mr.web_url
    meta["mr_source_branch"] = mr.source_branch
    meta["mr_target_branch"] = mr.target_branch
    meta["mr_ensured_by"] = "core_trusted_adapter"
    job.meta = meta
    await ctx.session.flush()


def _job_elapsed_seconds(job: Job) -> float:
    start = job.created_at
    end = job.terminal_at or datetime.now(UTC)
    if start is None:
        return 0.0
    if start.tzinfo is None:
        start = start.replace(tzinfo=UTC)
    if end.tzinfo is None:
        end = end.replace(tzinfo=UTC)
    return max((end - start).total_seconds(), 0.0)


async def _initiative_id_for_task(session: Any, task: Task) -> UUID | None:
    project = await session.get(Project, task.project_id)
    if project is None or project.initiative_id is None:
        return None
    return project.initiative_id


async def _record_job_worker_cost(
    ctx: Any,
    *,
    job: Job,
    actor_id: str,
) -> None:
    """Best-effort COST-01 worker attribution on terminal jobs (D-27/D-28)."""
    if job.status not in _TERMINAL_STATUSES:
        return
    task = await ctx.session.get(Task, job.task_id)
    if task is None:
        return
    initiative_id = await _initiative_id_for_task(ctx.session, task)
    if initiative_id is None:
        return
    class_name = str(job.profile or "coding_default")
    await record_worker_cost(
        ctx.session,
        initiative_id=initiative_id,
        task_id=job.task_id,
        class_name=class_name,
        elapsed_seconds=_job_elapsed_seconds(job),
        actor_id=actor_id,
        kind="worker",
        terminal_status=job.status,
        actor_type="agent",
        commit=False,
    )


async def _create_and_dispatch(
    ctx: Any,
    *,
    tool_id: str,
    task_id: UUID,
    profile: str,
    adapter: str,
    task_run_id: UUID | None = None,
    extra_meta: dict[str, Any] | None = None,
    forge: dict[str, Any] | None = None,
) -> GatewayResult:
    """Insert Job QUEUED → WC create → RUNNING; stub completes to SUCCEEDED."""
    task = await ctx.session.get(Task, task_id)
    if task is None:
        return not_found(tool_id, f"task {task_id} not found")

    # SPEC-07 / D-10: AUTONOMOUS + autonomous_pipeline child require Project paid
    from orchestration.langgraph.commercial.delivery_gate import (
        evaluate_delivery_gate_for_task,
    )

    gate = await evaluate_delivery_gate_for_task(ctx.session, task_id=task_id)
    if not gate.allowed:
        return deny(
            tool_id,
            code=gate.code or "payment_required",
            message=gate.message or "DELIVERY/coding denied until Project paid",
        )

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

    forge_opts = forge or {}
    gitlab_project_id = forge_opts.get("gitlab_project_id")
    if gitlab_project_id is not None:
        mint_err = await _mint_job_gitlab_token(
            ctx, tool_id=tool_id, job=job, project_id=gitlab_project_id
        )
        if mint_err is not None:
            job.status = "FAILED"
            job.terminal_at = datetime.now(UTC)
            fail_meta = dict(job.meta or {})
            fail_meta["error"] = mint_err.message
            fail_meta["error_code"] = mint_err.code
            job.meta = fail_meta
            await ctx.session.flush()
            await _record_job_worker_cost(
                ctx, job=job, actor_id=getattr(ctx.subject, "id", "agent")
            )
            return mint_err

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
        await _record_job_worker_cost(
            ctx, job=job, actor_id=getattr(ctx.subject, "id", "agent")
        )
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
    elif adapter == "browser":
        # Mock Playwright path in CI (D-15); live image on workers when WC_RUNTIME=podman
        handle = await BrowserRuntime().start(
            {
                "id": str(job.id),
                "profile": profile,
                "adapter": "browser",
                "meta": dict(job.meta or {}),
            }
        )
        job.status = handle.status
        browser_meta = dict(job.meta or {})
        browser_meta["message"] = handle.message
        if handle.detail:
            browser_meta["detail"] = handle.detail
        job.meta = browser_meta
        if handle.status in {"SUCCEEDED", "FAILED", "CANCELLED", "ORPHANED"}:
            job.terminal_at = datetime.now(UTC)
        await ctx.session.flush()

    # Trusted MR ensure after job success — Core bot PAT only (D-21)
    if (
        job.status == "SUCCEEDED"
        and forge_opts.get("mr")
        and gitlab_project_id is not None
    ):
        source = str(
            forge_opts.get("source_branch")
            or (job.meta or {}).get("branch")
            or f"job/{job.id}"
        )
        target = str(forge_opts.get("target_branch") or "main")
        title = str(forge_opts.get("mr_title") or f"job {job.id}")
        description = str(forge_opts.get("mr_description") or "")
        try:
            await _ensure_mr_after_success(
                ctx,
                job=job,
                project_id=gitlab_project_id,
                source_branch=source,
                target_branch=target,
                title=title,
                description=description,
            )
        except GitLabCeError as exc:
            fail_meta = dict(job.meta or {})
            fail_meta["mr_error"] = str(exc)
            job.meta = fail_meta
            await ctx.session.flush()
            return deny(tool_id, code="forge.mr_ensure_failed", message=str(exc))

    if job.status in _TERMINAL_STATUSES:
        await _record_job_worker_cost(
            ctx, job=job, actor_id=getattr(ctx.subject, "id", "agent")
        )

    return ok(
        tool_id,
        {
            "job_id": str(job.id),
            "status": job.status,
            "profile": job.profile,
            "adapter": job.adapter,
            "wc_job_id": (job.meta or {}).get("wc_job_id"),
            "mr_iid": (job.meta or {}).get("mr_iid"),
            "mr_url": (job.meta or {}).get("mr_url"),
            "secret_ref_id": (job.meta or {}).get("secret_ref_id"),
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

    want_mr = _truthy(payload.get("mr"))
    gitlab_project_id = payload.get("gitlab_project_id")
    if want_mr and gitlab_project_id is None:
        return validation_error(
            tool_id, "gitlab_project_id required when mr=true"
        )

    # Fail closed before job create when forge identity required but bot absent
    if gitlab_project_id is not None:
        bot = load_gitlab_bot_token(ctx.settings)
        if not bot and _gitlab_override is None:
            return deny(
                tool_id,
                code="forge.bot_token_missing",
                message="gitlab bot token missing on Core — fail closed (CODE-05)",
            )

    forge: dict[str, Any] | None = None
    if gitlab_project_id is not None or want_mr:
        forge = {
            "gitlab_project_id": gitlab_project_id,
            "mr": want_mr,
            "source_branch": payload.get("source_branch"),
            "target_branch": payload.get("target_branch") or "main",
            "mr_title": payload.get("mr_title"),
            "mr_description": payload.get("mr_description") or "",
        }

    try:
        return await _create_and_dispatch(
            ctx,
            tool_id=tool_id,
            task_id=task_id,
            profile=profile,
            adapter=adapter,
            task_run_id=task_run_id,
            forge=forge,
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
    body = _job_dict(job)
    preview = await _preview_for_job(ctx, job_id)
    if preview is not None:
        body["preview"] = preview
    return ok(tool_id, body)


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

    await _cleanup_job_previews(ctx, job_id)
    job.status = "CANCELLED"
    job.terminal_at = datetime.now(UTC)
    await ctx.session.flush()
    await _record_job_worker_cost(
        ctx, job=job, actor_id=getattr(ctx.subject, "id", "agent")
    )
    return ok(tool_id, {**_job_dict(job), "cancelled": True})


async def execute_preview_create(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "preview.create"
    disabled = _coding_disabled(ctx, tool_id)
    if disabled:
        return disabled

    initiative_id, err = await _resolve_initiative_id(ctx, tool_id, payload)
    if err:
        return err
    assert initiative_id is not None

    job_id: UUID | None = None
    if payload.get("job_id"):
        job_id, jerr = require_uuid(tool_id, payload.get("job_id"), field="job_id")
        if jerr:
            return jerr

    ttl_sec = float(payload.get("ttl_sec") or DEFAULT_TTL_SEC)
    orch = _orch_client(ctx.settings)
    try:
        alloc = await orch.allocate(str(initiative_id), ttl_sec=ttl_sec)
    except OrchClientError as exc:
        if exc.code == "quota_exceeded":
            return deny(tool_id, code="quota_exceeded", message=exc.message)
        return deny(tool_id, code="orch_allocate_failed", message=exc.message)
    except QuotaExceededError as exc:
        return deny(tool_id, code="quota_exceeded", message=str(exc))

    lan_base = str(
        getattr(ctx.settings, "preview_lan_base", None) or "http://192.168.33.213"
    ).rstrip("/")
    lan_url = alloc.lan_url or f"{lan_base}:{alloc.port}/"
    preview_uuid = UUID(alloc.id) if _looks_uuid(alloc.id) else uuid4()

    row = Preview(
        id=preview_uuid,
        initiative_id=initiative_id,
        job_id=job_id,
        port=alloc.port,
        lan_url=lan_url,
        expires_at=alloc.expires_at
        if alloc.expires_at.tzinfo
        else alloc.expires_at.replace(tzinfo=UTC),
        status="active",
    )
    ctx.session.add(row)
    await ctx.session.flush()
    return ok(tool_id, _preview_dict(row))


async def execute_preview_get(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "preview.get"
    disabled = _coding_disabled(ctx, tool_id)
    if disabled:
        return disabled

    row: Preview | None = None
    raw_id = payload.get("preview_id") or payload.get("id")
    if raw_id is not None:
        preview_id, err = require_uuid(tool_id, raw_id, field="preview_id")
        if err:
            return err
        row = await ctx.session.get(Preview, preview_id)
        if row is None:
            return not_found(tool_id, f"preview {preview_id} not found")
    elif payload.get("job_id") is not None:
        job_id, jerr = require_uuid(tool_id, payload.get("job_id"), field="job_id")
        if jerr:
            return jerr
        preview_body = await _preview_for_job(ctx, job_id)
        if preview_body is None:
            return not_found(tool_id, f"preview for job {job_id} not found")
        # Re-load ORM row for expiry side effect below
        row = await ctx.session.get(Preview, UUID(preview_body["id"]))
        if row is None:
            return not_found(tool_id, f"preview for job {job_id} not found")
    else:
        return validation_error(tool_id, "preview_id or job_id required")

    # TTL expiry path: destroy-on-read ensure_expiry (D-18)
    now = datetime.now(UTC)
    if row.status == "active" and row.expires_at <= now:
        orch = _orch_client(ctx.settings)
        try:
            await orch.destroy(str(row.id))
        except OrchClientError:
            pass
        row.status = "expired"
        await ctx.session.flush()

    return ok(tool_id, _preview_dict(row))


async def execute_preview_destroy(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "preview.destroy"
    disabled = _coding_disabled(ctx, tool_id)
    if disabled:
        return disabled

    preview_id, err = require_uuid(
        tool_id, payload.get("preview_id") or payload.get("id"), field="preview_id"
    )
    if err:
        return err
    row = await ctx.session.get(Preview, preview_id)
    if row is None:
        return not_found(tool_id, f"preview {preview_id} not found")

    orch = _orch_client(ctx.settings)
    free_before = orch.free_count()
    try:
        await orch.destroy(str(row.id))
    except OrchClientError as exc:
        return deny(tool_id, code="orch_destroy_failed", message=exc.message)

    row.status = "released"
    await ctx.session.flush()
    free_after = orch.free_count()

    # Preview slot → kind=infra (D-27); best-effort — destroy still succeeds on skip.
    task_id_for_cost: UUID | None = None
    if row.job_id is not None:
        linked = await ctx.session.get(Job, row.job_id)
        if linked is not None:
            task_id_for_cost = linked.task_id
    if task_id_for_cost is not None:
        expires = row.expires_at
        if expires.tzinfo is None:
            expires = expires.replace(tzinfo=UTC)
        remaining = max((expires - datetime.now(UTC)).total_seconds(), 0.0)
        elapsed = max(float(DEFAULT_TTL_SEC) - remaining, 0.0)
        await record_infra_cost(
            ctx.session,
            initiative_id=row.initiative_id,
            task_id=task_id_for_cost,
            class_name="preview_default",
            elapsed_seconds=elapsed,
            actor_id=getattr(ctx.subject, "id", "agent"),
            terminal_status="released",
            actor_type="agent",
            commit=False,
        )

    return ok(
        tool_id,
        {
            **_preview_dict(row),
            "freed": True,
            "free_count_before": free_before,
            "free_count_after": free_after,
        },
    )


def _merge_payload_fields(
    tool_id: str, payload: dict[str, Any]
) -> tuple[str, Any, int | None, GatewayResult | None]:
    """Extract stage / gitlab_project_id / mr_iid; return err GatewayResult on validation fail."""
    stage = str(payload.get("stage") or "").strip().upper()
    project_raw = payload.get("gitlab_project_id") or payload.get("project_id")
    if project_raw is None:
        return stage, None, None, validation_error(
            tool_id, "gitlab_project_id is required"
        )
    try:
        mr_raw = payload.get("mr_iid")
        if mr_raw is None:
            mr_raw = payload.get("merge_request_iid")
        if mr_raw is None:
            return stage, project_raw, None, validation_error(
                tool_id, "mr_iid is required"
            )
        mr_iid = int(mr_raw)
    except (TypeError, ValueError):
        return stage, project_raw, None, validation_error(
            tool_id, "mr_iid must be an integer"
        )
    return stage, project_raw, mr_iid, None


async def execute_coding_merge_request(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    """Create Core Approval for a later coding.merge.execute (D-23). No GitLab side effect."""
    tool_id = "coding.merge.request"
    disabled = _coding_disabled(ctx, tool_id)
    if disabled:
        return disabled

    stage, project_id, mr_iid, verr = _merge_payload_fields(tool_id, payload)
    if verr:
        return verr

    task_id, err = require_uuid(tool_id, payload.get("task_id"), field="task_id")
    if err:
        return err
    task = await ctx.session.get(Task, task_id)
    if task is None:
        return not_found(tool_id, f"task {task_id} not found")

    resource = {
        "task_id": str(task_id),
        "stage": stage or None,
        "gitlab_project_id": project_id,
        "mr_iid": mr_iid,
        "action": CODING_MERGE_ACTION,
    }
    _ar, approval = await create_action_request_with_approval(
        ctx.session,
        action_type=CODING_MERGE_ACTION,
        actor_id=ctx.subject.id,
        actor_type=ctx.subject.type,
        resource=resource,
        constraints={"stage": stage} if stage else {},
        required_actor_type="owner",
        task_id=None,  # T-05-SOT: Task only via task.transition; id lives in resource
        transition_task=False,
    )
    return ok(
        tool_id,
        {
            "approval_id": str(approval.id),
            "action_request_id": str(_ar.id),
            "action_type": CODING_MERGE_ACTION,
            "stage": stage or None,
            "mr_iid": mr_iid,
            "gitlab_project_id": project_id,
            "status": approval.status,
        },
    )


async def execute_coding_merge_execute(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    """Trusted GitLab merge after OPA stage gate (+ optional approved_approval_id)."""
    tool_id = "coding.merge.execute"
    disabled = _coding_disabled(ctx, tool_id)
    if disabled:
        return disabled

    stage, project_id, mr_iid, verr = _merge_payload_fields(tool_id, payload)
    if verr:
        return verr
    assert mr_iid is not None

    task_raw = payload.get("task_id")
    if task_raw is not None:
        task_id, err = require_uuid(tool_id, task_raw, field="task_id")
        if err:
            return err
        task = await ctx.session.get(Task, task_id)
        if task is None:
            return not_found(tool_id, f"task {task_id} not found")

    client = _gitlab_client(ctx.settings)
    try:
        mr = await client.merge(project_id=project_id, mr_iid=mr_iid)
    except GitLabCeError as exc:
        return deny(tool_id, code="forge.merge_failed", message=str(exc))

    return ok(
        tool_id,
        {
            "merged": True,
            "mr_iid": mr.iid,
            "mr_url": mr.web_url,
            "state": mr.state,
            "stage": stage or None,
            "gitlab_project_id": project_id,
            # Explicit: merge success must not imply Task SUCCEEDED (T-05-SOT).
            "task_status_unchanged": True,
        },
    )


CODING_EXECUTORS: dict[str, Any] = {
    "coding.execute": execute_coding_execute,
    "coding.job.get": execute_coding_job_get,
    "coding.job.list": execute_coding_job_list,
    "coding.job.cancel": execute_coding_job_cancel,
    "browser.execute": execute_browser_execute,
    "preview.create": execute_preview_create,
    "preview.get": execute_preview_get,
    "preview.destroy": execute_preview_destroy,
    "coding.merge.request": execute_coding_merge_request,
    "coding.merge.execute": execute_coding_merge_execute,
}
