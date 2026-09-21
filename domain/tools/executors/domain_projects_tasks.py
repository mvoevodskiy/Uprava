"""Gateway executors for project.* / task.* — wrap Core commands / initiatives SoT."""

from __future__ import annotations

from typing import Any

from sqlalchemy import select

from apps.api.schemas import (
    ProjectEconomicsOut,
    ProjectOut,
    TaskCreate,
    TaskOut,
    TransitionIn,
)
from domain.initiatives.service import (
    ConflictError,
    NotFoundError,
    ValidationError,
    compute_margin,
    link_project_to_initiative,
    update_project_economics,
)
from domain.tools.executors._errors import map_exc, not_found, require_uuid, validation_error
from domain.tools.responses import GatewayResult, ok
from storage.db.models import Project, Task
from storage.repositories import commands
from storage.repositories import initiatives as initiatives_repo


async def _project_dict(session: Any, project: Project) -> dict[str, Any]:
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
    ).model_dump(mode="json")


async def _economics_dict(session: Any, project: Project) -> dict[str, Any]:
    margin: int | None = None
    if project.initiative_id is not None:
        costs_sum = await initiatives_repo.sum_costs_for_initiative(
            session, initiative_id=project.initiative_id
        )
        margin = compute_margin(project.order_value_minor, costs_sum)
    return ProjectEconomicsOut(
        id=project.id,
        name=project.name,
        status=project.status,
        initiative_id=project.initiative_id,
        order_value_minor=project.order_value_minor,
        acceptance_status=project.acceptance_status,
        acceptance_at=project.acceptance_at,
        rework_cost_minor=project.rework_cost_minor,
        margin_minor=margin,
        created_at=project.created_at,
    ).model_dump(mode="json")


async def execute_project_list(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "project.list"
    result = await ctx.session.execute(select(Project).order_by(Project.created_at))
    rows = list(result.scalars().all())
    items = [await _project_dict(ctx.session, p) for p in rows]
    return ok(tool_id, {"items": items})


async def execute_project_link_initiative(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "project.link_initiative"
    project_id, err = require_uuid(tool_id, payload.get("project_id"), field="project_id")
    if err:
        return err
    raw_init = payload.get("initiative_id")
    initiative_id = None
    if raw_init is not None:
        initiative_id, err2 = require_uuid(tool_id, raw_init, field="initiative_id")
        if err2:
            return err2
    try:
        project = await link_project_to_initiative(
            ctx.session,
            project_id=project_id,
            initiative_id=initiative_id,
            actor_id=ctx.subject.id,
        )
        return ok(tool_id, await _economics_dict(ctx.session, project))
    except (ValidationError, NotFoundError, ConflictError, Exception) as exc:
        mapped = map_exc(tool_id, exc)
        if mapped is not None:
            return mapped
        raise


async def execute_project_economics_update(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "project.economics.update"
    project_id, err = require_uuid(tool_id, payload.get("project_id"), field="project_id")
    if err:
        return err
    from apps.api.schemas import ProjectEconomicsPatch

    try:
        body = ProjectEconomicsPatch.model_validate(
            {k: v for k, v in payload.items() if k != "project_id"}
        )
        fields = body.model_dump(exclude_unset=True)
        project, margin = await update_project_economics(
            ctx.session,
            project_id=project_id,
            actor_id=ctx.subject.id,
            fields=fields,
        )
        data = await _economics_dict(ctx.session, project)
        data["margin_minor"] = margin
        return ok(tool_id, data)
    except (ValidationError, NotFoundError, ConflictError, Exception) as exc:
        if isinstance(exc, ValidationError) and "CLIENT_DELIVERY" in str(exc):
            return validation_error(tool_id, str(exc))
        mapped = map_exc(tool_id, exc)
        if mapped is not None:
            return mapped
        raise


async def execute_task_list(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "task.list"
    limit = int(payload.get("limit") or 200)
    limit = max(1, min(limit, 500))

    if payload.get("initiative_id") is not None:
        initiative_id, err = require_uuid(
            tool_id, payload.get("initiative_id"), field="initiative_id"
        )
        if err:
            return err
        initiative = await initiatives_repo.get_initiative(ctx.session, initiative_id)
        if initiative is None:
            return not_found(tool_id, "Initiative not found")
        tasks = await initiatives_repo.list_tasks_for_initiative(
            ctx.session, initiative_id=initiative_id, limit=limit
        )
        items = [TaskOut.model_validate(t).model_dump(mode="json") for t in tasks]
        return ok(tool_id, {"items": items})

    stmt = select(Task).order_by(Task.created_at.desc()).limit(limit)
    if payload.get("project_id") is not None:
        project_id, err = require_uuid(tool_id, payload.get("project_id"), field="project_id")
        if err:
            return err
        stmt = (
            select(Task)
            .where(Task.project_id == project_id)
            .order_by(Task.created_at.desc())
            .limit(limit)
        )
    result = await ctx.session.execute(stmt)
    tasks = list(result.scalars().all())
    items = [TaskOut.model_validate(t).model_dump(mode="json") for t in tasks]
    return ok(tool_id, {"items": items})


async def execute_task_create(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "task.create"
    try:
        body = TaskCreate.model_validate(payload)
        task = await commands.create_task(
            ctx.session,
            project_id=body.project_id,
            title=body.title,
            assigned_agent_id=body.assigned_agent_id,
            actor_id=ctx.subject.id,
        )
        return ok(tool_id, TaskOut.model_validate(task).model_dump(mode="json"))
    except Exception as exc:
        mapped = map_exc(tool_id, exc)
        if mapped is not None:
            return mapped
        raise


async def execute_task_get(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "task.get"
    task_id, err = require_uuid(tool_id, payload.get("task_id"), field="task_id")
    if err:
        return err
    task = await ctx.session.get(Task, task_id)
    if task is None:
        return not_found(tool_id, "Task not found")
    return ok(tool_id, TaskOut.model_validate(task).model_dump(mode="json"))


async def execute_task_transition(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "task.transition"
    task_id, err = require_uuid(tool_id, payload.get("task_id"), field="task_id")
    if err:
        return err
    try:
        body = TransitionIn.model_validate(
            {k: v for k, v in payload.items() if k != "task_id"}
        )
        task = await commands.transition_task(
            ctx.session,
            task_id=task_id,
            target=body.target,
            actor_id=ctx.subject.id,
        )
        return ok(tool_id, TaskOut.model_validate(task).model_dump(mode="json"))
    except Exception as exc:
        mapped = map_exc(tool_id, exc)
        if mapped is not None:
            return mapped
        raise


DOMAIN_PROJECT_TASK_EXECUTORS: dict[str, Any] = {
    "project.list": execute_project_list,
    "project.link_initiative": execute_project_link_initiative,
    "project.economics.update": execute_project_economics_update,
    "task.list": execute_task_list,
    "task.create": execute_task_create,
    "task.get": execute_task_get,
    "task.transition": execute_task_transition,
}
