from __future__ import annotations

import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, Depends
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.auth import require_owner
from apps.api.schemas import (
    AgentCreate,
    AgentOut,
    AgentVersionCreate,
    AgentVersionOut,
    ArtifactCreate,
    ArtifactOut,
    ProjectCreate,
    ProjectOut,
    TaskCreate,
    TaskOut,
    TaskRunCreate,
    TaskRunOut,
    TaskRunTransitionIn,
    TransitionIn,
    VersionOut,
)
from apps.api.settings import Settings, get_settings
from domain.initiatives.service import compute_margin
from storage.db.models import Agent, AgentVersion, Artifact, AuditEvent, OutboxEvent, Project, Task, TaskRun
from storage.db.session import get_session
from storage.repositories import commands
from storage.repositories import initiatives as initiatives_repo

router = APIRouter()
_BUILD_TIME = datetime.now(UTC).isoformat()


async def _project_out(session: AsyncSession, project: Project) -> ProjectOut:
    """Serialize Project with nullable M2 economics fields; margin computed on read."""
    margin: int | None = None
    if project.initiative_id is not None and project.order_value_minor is not None:
        costs_sum = await initiatives_repo.sum_costs_for_initiative(
            session, initiative_id=project.initiative_id
        )
        margin = compute_margin(project.order_value_minor, costs_sum)
    return ProjectOut(
        id=project.id,
        name=project.name,
        status=project.status,
        created_at=project.created_at,
        initiative_id=project.initiative_id,
        order_value_minor=project.order_value_minor,
        acceptance_status=project.acceptance_status,
        acceptance_at=project.acceptance_at,
        rework_cost_minor=project.rework_cost_minor,
        margin_minor=margin,
    )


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


@router.post("/agents", response_model=AgentOut, status_code=201)
async def post_agent(
    body: AgentCreate,
    session: AsyncSession = Depends(get_session),
    actor_id: str = Depends(require_owner),
) -> Agent:
    return await commands.create_agent(session, name=body.name, role=body.role, actor_id=actor_id)


@router.get("/agents", response_model=list[AgentOut])
async def list_agents(
    session: AsyncSession = Depends(get_session),
    _: str = Depends(require_owner),
) -> list[Agent]:
    result = await session.execute(select(Agent).order_by(Agent.created_at))
    return list(result.scalars().all())


@router.post("/agents/{agent_id}/versions", response_model=AgentVersionOut, status_code=201)
async def post_agent_version(
    agent_id: uuid.UUID,
    body: AgentVersionCreate,
    session: AsyncSession = Depends(get_session),
    actor_id: str = Depends(require_owner),
) -> AgentVersion:
    return await commands.create_agent_version(
        session,
        agent_id=agent_id,
        version=body.version,
        instruction_bundle=body.instruction_bundle,
        actor_id=actor_id,
    )


@router.post("/projects", response_model=ProjectOut, status_code=201)
async def post_project(
    body: ProjectCreate,
    session: AsyncSession = Depends(get_session),
    actor_id: str = Depends(require_owner),
) -> ProjectOut:
    project = await commands.create_project(session, name=body.name, actor_id=actor_id)
    return await _project_out(session, project)


@router.get("/projects", response_model=list[ProjectOut])
async def list_projects(
    session: AsyncSession = Depends(get_session),
    _: str = Depends(require_owner),
) -> list[ProjectOut]:
    result = await session.execute(select(Project).order_by(Project.created_at))
    rows = list(result.scalars().all())
    return [await _project_out(session, p) for p in rows]


@router.post("/tasks", response_model=TaskOut, status_code=201)
async def post_task(
    body: TaskCreate,
    session: AsyncSession = Depends(get_session),
    actor_id: str = Depends(require_owner),
) -> Task:
    return await commands.create_task(
        session,
        project_id=body.project_id,
        title=body.title,
        assigned_agent_id=body.assigned_agent_id,
        actor_id=actor_id,
    )


@router.get("/tasks/{task_id}", response_model=TaskOut)
async def get_task(
    task_id: uuid.UUID,
    session: AsyncSession = Depends(get_session),
    _: str = Depends(require_owner),
) -> Task:
    task = await session.get(Task, task_id)
    if task is None:
        from fastapi import HTTPException, status

        raise HTTPException(status.HTTP_404_NOT_FOUND, "Task not found")
    return task


@router.post("/tasks/{task_id}/transition", response_model=TaskOut)
async def post_task_transition(
    task_id: uuid.UUID,
    body: TransitionIn,
    session: AsyncSession = Depends(get_session),
    actor_id: str = Depends(require_owner),
) -> Task:
    return await commands.transition_task(
        session, task_id=task_id, target=body.target, actor_id=actor_id
    )


@router.post("/tasks/{task_id}/runs", response_model=TaskRunOut, status_code=201)
async def post_task_run(
    task_id: uuid.UUID,
    body: TaskRunCreate,
    session: AsyncSession = Depends(get_session),
    actor_id: str = Depends(require_owner),
) -> TaskRun:
    return await commands.create_task_run(
        session,
        task_id=task_id,
        agent_version_id=body.agent_version_id,
        actor_id=actor_id,
    )


@router.post("/task-runs/{run_id}/transition", response_model=TaskRunOut)
async def post_task_run_transition(
    run_id: uuid.UUID,
    body: TaskRunTransitionIn,
    session: AsyncSession = Depends(get_session),
    actor_id: str = Depends(require_owner),
) -> TaskRun:
    return await commands.transition_task_run(
        session,
        run_id=run_id,
        target=body.target,
        actor_id=actor_id,
        error_message=body.error_message,
    )


@router.get("/task-runs/{run_id}", response_model=TaskRunOut)
async def get_task_run(
    run_id: uuid.UUID,
    session: AsyncSession = Depends(get_session),
    _: str = Depends(require_owner),
) -> TaskRun:
    run = await session.get(TaskRun, run_id)
    if run is None:
        from fastapi import HTTPException, status

        raise HTTPException(status.HTTP_404_NOT_FOUND, "TaskRun not found")
    return run


@router.post("/artifacts", response_model=ArtifactOut, status_code=201)
async def post_artifact(
    body: ArtifactCreate,
    session: AsyncSession = Depends(get_session),
    actor_id: str = Depends(require_owner),
) -> Artifact:
    return await commands.create_artifact(
        session,
        task_run_id=body.task_run_id,
        kind=body.kind,
        uri=body.uri,
        checksum=body.checksum,
        actor_id=actor_id,
    )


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
