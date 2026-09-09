from __future__ import annotations

import uuid
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from domain.tasks.state_machine import IllegalTransitionError, TaskStatus, assert_transition
from observability.audit.writer import write_audit
from storage.db.models import Agent, AgentVersion, Artifact, Project, Task, TaskRun
from storage.outbox.service import enqueue_outbox


async def create_agent(
    session: AsyncSession,
    *,
    name: str,
    role: str,
    actor_id: str,
) -> Agent:
    agent = Agent(name=name, role=role)
    session.add(agent)
    await session.flush()
    await write_audit(
        session,
        event_type="agent.created",
        actor_type="owner",
        actor_id=actor_id,
        resource_type="agent",
        resource_id=str(agent.id),
        payload={"name": name, "role": role},
    )
    await enqueue_outbox(
        session,
        event_type="agent.created",
        payload={"agent_id": str(agent.id), "name": name},
        actor_type="owner",
        actor_id=actor_id,
    )
    await session.commit()
    await session.refresh(agent)
    return agent


async def create_agent_version(
    session: AsyncSession,
    *,
    agent_id: uuid.UUID,
    version: str,
    instruction_bundle: dict[str, Any],
    actor_id: str,
) -> AgentVersion:
    agent = await session.get(Agent, agent_id)
    if agent is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Agent not found")
    av = AgentVersion(
        agent_id=agent_id,
        version=version,
        instruction_bundle=instruction_bundle,
        status="draft",
        runtime_type="none",
    )
    session.add(av)
    await session.flush()
    agent.active_version_id = av.id
    await write_audit(
        session,
        event_type="agent_version.created",
        actor_type="owner",
        actor_id=actor_id,
        resource_type="agent_version",
        resource_id=str(av.id),
        payload={"agent_id": str(agent_id), "version": version},
    )
    await enqueue_outbox(
        session,
        event_type="agent_version.created",
        payload={"agent_version_id": str(av.id), "agent_id": str(agent_id)},
        actor_type="owner",
        actor_id=actor_id,
    )
    await session.commit()
    await session.refresh(av)
    return av


async def create_project(
    session: AsyncSession,
    *,
    name: str,
    actor_id: str,
) -> Project:
    project = Project(name=name)
    session.add(project)
    await session.flush()
    await write_audit(
        session,
        event_type="project.created",
        actor_type="owner",
        actor_id=actor_id,
        resource_type="project",
        resource_id=str(project.id),
        payload={"name": name},
    )
    await enqueue_outbox(
        session,
        event_type="project.created",
        payload={"project_id": str(project.id), "name": name},
        actor_type="owner",
        actor_id=actor_id,
    )
    await session.commit()
    await session.refresh(project)
    return project


async def create_task(
    session: AsyncSession,
    *,
    project_id: uuid.UUID,
    title: str,
    assigned_agent_id: uuid.UUID | None,
    actor_id: str,
) -> Task:
    project = await session.get(Project, project_id)
    if project is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Project not found")
    if assigned_agent_id is not None and await session.get(Agent, assigned_agent_id) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Agent not found")
    task = Task(
        project_id=project_id,
        title=title,
        assigned_agent_id=assigned_agent_id,
        status=TaskStatus.CREATED.value,
    )
    session.add(task)
    await session.flush()
    await write_audit(
        session,
        event_type="task.created",
        actor_type="owner",
        actor_id=actor_id,
        correlation_id=task.correlation_id,
        resource_type="task",
        resource_id=str(task.id),
        payload={"title": title, "project_id": str(project_id)},
    )
    await enqueue_outbox(
        session,
        event_type="task.created",
        payload={"task_id": str(task.id), "status": task.status},
        correlation_id=task.correlation_id,
        actor_type="owner",
        actor_id=actor_id,
    )
    await session.commit()
    await session.refresh(task)
    return task


async def transition_task(
    session: AsyncSession,
    *,
    task_id: uuid.UUID,
    target: TaskStatus,
    actor_id: str,
) -> Task:
    task = await session.get(Task, task_id)
    if task is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Task not found")
    current = TaskStatus(task.status)
    try:
        assert_transition(current, target)
    except IllegalTransitionError as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, str(exc)) from exc
    task.status = target.value
    await write_audit(
        session,
        event_type="task.transitioned",
        actor_type="owner",
        actor_id=actor_id,
        correlation_id=task.correlation_id,
        resource_type="task",
        resource_id=str(task.id),
        payload={"from": current.value, "to": target.value},
    )
    await enqueue_outbox(
        session,
        event_type="task.transitioned",
        payload={"task_id": str(task.id), "from": current.value, "to": target.value},
        correlation_id=task.correlation_id,
        actor_type="owner",
        actor_id=actor_id,
    )
    await session.commit()
    await session.refresh(task)
    return task


async def create_task_run(
    session: AsyncSession,
    *,
    task_id: uuid.UUID,
    agent_version_id: uuid.UUID | None,
    actor_id: str,
) -> TaskRun:
    task = await session.get(Task, task_id)
    if task is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Task not found")
    if agent_version_id is not None and await session.get(AgentVersion, agent_version_id) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "AgentVersion not found")
    attempt = await session.scalar(
        select(func.coalesce(func.max(TaskRun.attempt), 0)).where(TaskRun.task_id == task_id)
    )
    run = TaskRun(
        task_id=task_id,
        attempt=int(attempt or 0) + 1,
        agent_version_id=agent_version_id,
        status=TaskStatus.CREATED.value,
        correlation_id=task.correlation_id,
    )
    session.add(run)
    await session.flush()
    await write_audit(
        session,
        event_type="task_run.created",
        actor_type="owner",
        actor_id=actor_id,
        correlation_id=run.correlation_id,
        resource_type="task_run",
        resource_id=str(run.id),
        payload={"task_id": str(task_id), "attempt": run.attempt},
    )
    await enqueue_outbox(
        session,
        event_type="task_run.created",
        payload={"task_run_id": str(run.id), "task_id": str(task_id), "attempt": run.attempt},
        correlation_id=run.correlation_id,
        actor_type="owner",
        actor_id=actor_id,
    )
    await session.commit()
    await session.refresh(run)
    return run


async def transition_task_run(
    session: AsyncSession,
    *,
    run_id: uuid.UUID,
    target: TaskStatus,
    actor_id: str,
    error_message: str | None = None,
) -> TaskRun:
    run = await session.get(TaskRun, run_id)
    if run is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "TaskRun not found")
    current = TaskStatus(run.status)
    try:
        assert_transition(current, target)
    except IllegalTransitionError as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, str(exc)) from exc
    run.status = target.value
    if error_message is not None:
        run.error_message = error_message
    await write_audit(
        session,
        event_type="task_run.transitioned",
        actor_type="owner",
        actor_id=actor_id,
        correlation_id=run.correlation_id,
        resource_type="task_run",
        resource_id=str(run.id),
        payload={"from": current.value, "to": target.value},
    )
    await enqueue_outbox(
        session,
        event_type="task_run.transitioned",
        payload={"task_run_id": str(run.id), "from": current.value, "to": target.value},
        correlation_id=run.correlation_id,
        actor_type="owner",
        actor_id=actor_id,
    )
    await session.commit()
    await session.refresh(run)
    return run


async def create_artifact(
    session: AsyncSession,
    *,
    task_run_id: uuid.UUID | None,
    kind: str,
    uri: str,
    checksum: str | None,
    actor_id: str,
) -> Artifact:
    if task_run_id is not None and await session.get(TaskRun, task_run_id) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "TaskRun not found")
    artifact = Artifact(task_run_id=task_run_id, kind=kind, uri=uri, checksum=checksum)
    session.add(artifact)
    await session.flush()
    await write_audit(
        session,
        event_type="artifact.created",
        actor_type="owner",
        actor_id=actor_id,
        resource_type="artifact",
        resource_id=str(artifact.id),
        payload={"kind": kind, "uri": uri},
    )
    await session.commit()
    await session.refresh(artifact)
    return artifact
