"""Core API — health/version/ops stay direct; former Owner CRUD → 410 Gone (PLT-03).

Kept direct (SPEC req 6 / RESEARCH Q1 RESOLVED):
  GET /health/*, GET /version, GET /audit/events, /ops/*
Retired (Gateway only): /agents, /projects, /tasks, /task-runs, /artifacts
"""

from __future__ import annotations

from datetime import UTC, datetime

from fastapi import APIRouter, Depends, Request
from fastapi.responses import RedirectResponse
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.auth import require_owner
from apps.api.routes.gone import raise_gone
from apps.api.schemas import VersionOut
from apps.api.settings import Settings, get_settings
from storage.db.models import AuditEvent, OutboxEvent
from storage.db.session import get_session

router = APIRouter()
_BUILD_TIME = datetime.now(UTC).isoformat()


@router.get("/")
async def root_redirect() -> RedirectResponse:
    """Bare EDGE hostname → Owner UI (avoids bare 404 on /)."""
    return RedirectResponse(url="/ui/", status_code=302)


@router.get("/health/live")
async def health_live() -> dict[str, str]:
    return {"status": "ok"}


@router.get("/health/ready")
async def health_ready(
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> dict[str, str]:
    await session.execute(text("SELECT 1"))
    return {"status": "ready", "env": settings.app_env}


@router.get("/version", response_model=VersionOut)
async def version(settings: Settings = Depends(get_settings)) -> VersionOut:
    return VersionOut(
        service=settings.app_name,
        release_id=settings.release_id,
        git_sha=settings.git_sha,
        build_time=_BUILD_TIME,
        schema_version=settings.schema_version,
    )


# --- Retired M0 Owner CRUD (410) ---


@router.get("/agents")
async def agents_list_gone() -> None:
    raise_gone(tool_hint="agent.list")


@router.post("/agents")
async def agents_create_gone(_request: Request) -> None:
    raise_gone(tool_hint="agent.list")


@router.post("/agents/{agent_id}/versions")
async def agents_versions_gone(agent_id: str, _request: Request) -> None:
    raise_gone(tool_hint="agent.list")


@router.get("/projects")
async def projects_list_gone() -> None:
    raise_gone(tool_hint="project.list")


@router.post("/projects")
async def projects_create_gone(_request: Request) -> None:
    raise_gone(tool_hint="project.list")


@router.post("/tasks")
async def tasks_create_gone(_request: Request) -> None:
    raise_gone(tool_hint="task.create")


@router.get("/tasks/{task_id}")
async def tasks_get_gone(task_id: str) -> None:
    raise_gone(tool_hint="task.get")


@router.post("/tasks/{task_id}/transition")
async def tasks_transition_gone(task_id: str, _request: Request) -> None:
    raise_gone(tool_hint="task.transition")


@router.post("/tasks/{task_id}/runs")
async def tasks_runs_gone(task_id: str, _request: Request) -> None:
    raise_gone(tool_hint="runtime.start")


@router.get("/task-runs/{run_id}")
async def task_runs_get_gone(run_id: str) -> None:
    raise_gone(tool_hint="runtime.inspect")


@router.post("/task-runs/{run_id}/transition")
async def task_runs_transition_gone(run_id: str, _request: Request) -> None:
    raise_gone(tool_hint="runtime.resume")


@router.post("/artifacts")
async def artifacts_gone(_request: Request) -> None:
    raise_gone(tool_hint="use Gateway domain tools")


# --- Owner ops allowlist (not domain JSON) ---


@router.get("/audit/events")
async def list_audit(
    session: AsyncSession = Depends(get_session),
    _: str = Depends(require_owner),
    limit: int = 50,
) -> list[dict]:
    result = await session.execute(
        select(AuditEvent).order_by(AuditEvent.occurred_at.desc()).limit(min(limit, 200))
    )
    rows = result.scalars().all()
    return [
        {
            "id": str(r.id),
            "event_type": r.event_type,
            "occurred_at": r.occurred_at.isoformat(),
            "actor_type": r.actor_type,
            "actor_id": r.actor_id,
            "resource_type": r.resource_type,
            "resource_id": r.resource_id,
            "payload": r.payload,
        }
        for r in rows
    ]


@router.post("/ops/outbox/dispatch")
async def dispatch_outbox(
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
    _: str = Depends(require_owner),
) -> dict[str, int]:
    from storage.outbox.dispatcher import OutboxDispatcher

    dispatcher = OutboxDispatcher(settings)
    await dispatcher.connect()
    try:
        count = await dispatcher.dispatch_once(session)
    finally:
        await dispatcher.close()
    return {"published": count}


@router.get("/ops/outbox/pending")
async def pending_outbox(
    session: AsyncSession = Depends(get_session),
    _: str = Depends(require_owner),
) -> dict[str, int]:
    result = await session.execute(
        select(OutboxEvent).where(OutboxEvent.published_at.is_(None))
    )
    return {"pending": len(list(result.scalars().all()))}
