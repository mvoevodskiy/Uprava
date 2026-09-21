"""Repository helpers for initiatives / profiles / stages / cost attributions.

Session queries only — domain service owns commit (mirror approvals.py).
"""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from storage.db.models import (
    CostAttribution,
    Initiative,
    InitiativeStage,
    PipelineProfile,
    Project,
    Task,
)


async def get_initiative(
    session: AsyncSession, initiative_id: uuid.UUID | str
) -> Initiative | None:
    return await session.get(Initiative, uuid.UUID(str(initiative_id)))


async def list_initiatives(
    session: AsyncSession, *, limit: int = 200
) -> list[Initiative]:
    result = await session.execute(
        select(Initiative).order_by(Initiative.created_at.desc()).limit(limit)
    )
    return list(result.scalars().all())


async def create_initiative_row(
    session: AsyncSession,
    *,
    name: str,
    initiative_type: str,
    client_source: str | None = None,
    parent_initiative_id: uuid.UUID | None = None,
    pipeline_profile_id: uuid.UUID | None = None,
    approved_budget_minor: int | None = None,
    status: str = "active",
) -> Initiative:
    row = Initiative(
        name=name,
        initiative_type=initiative_type,
        client_source=client_source,
        parent_initiative_id=parent_initiative_id,
        pipeline_profile_id=pipeline_profile_id,
        approved_budget_minor=approved_budget_minor,
        status=status,
        spent_minor=0,
    )
    session.add(row)
    await session.flush()
    return row


async def get_profile(
    session: AsyncSession, profile_id: uuid.UUID | str
) -> PipelineProfile | None:
    return await session.get(PipelineProfile, uuid.UUID(str(profile_id)))


async def get_profile_by_code(
    session: AsyncSession, code: str
) -> PipelineProfile | None:
    result = await session.execute(
        select(PipelineProfile).where(PipelineProfile.code == code)
    )
    return result.scalar_one_or_none()


async def list_profiles(
    session: AsyncSession, *, limit: int = 100
) -> list[PipelineProfile]:
    result = await session.execute(
        select(PipelineProfile).order_by(PipelineProfile.code).limit(limit)
    )
    return list(result.scalars().all())


async def list_stages(
    session: AsyncSession, *, initiative_id: uuid.UUID | str
) -> list[InitiativeStage]:
    iid = uuid.UUID(str(initiative_id))
    result = await session.execute(
        select(InitiativeStage)
        .where(InitiativeStage.initiative_id == iid)
        .order_by(InitiativeStage.sort_order, InitiativeStage.stage_code)
    )
    return list(result.scalars().all())


async def replace_stages(
    session: AsyncSession,
    *,
    initiative_id: uuid.UUID,
    stages: list[dict[str, Any]],
) -> list[InitiativeStage]:
    """DELETE all stages for initiative, then INSERT from stages specs (D-06)."""
    await session.execute(
        delete(InitiativeStage).where(InitiativeStage.initiative_id == initiative_id)
    )
    rows: list[InitiativeStage] = []
    for spec in stages:
        row = InitiativeStage(
            initiative_id=initiative_id,
            stage_code=str(spec["stage_code"]),
            sort_order=int(spec["sort_order"]),
            enabled=bool(spec.get("enabled", True)),
        )
        session.add(row)
        rows.append(row)
    await session.flush()
    return rows


async def get_stage(
    session: AsyncSession, stage_id: uuid.UUID | str
) -> InitiativeStage | None:
    return await session.get(InitiativeStage, uuid.UUID(str(stage_id)))


async def get_project(
    session: AsyncSession, project_id: uuid.UUID | str
) -> Project | None:
    return await session.get(Project, uuid.UUID(str(project_id)))


async def get_task(session: AsyncSession, task_id: uuid.UUID | str) -> Task | None:
    return await session.get(Task, uuid.UUID(str(task_id)))


async def list_costs(
    session: AsyncSession,
    *,
    initiative_id: uuid.UUID | str,
    limit: int = 500,
) -> list[CostAttribution]:
    iid = uuid.UUID(str(initiative_id))
    result = await session.execute(
        select(CostAttribution)
        .where(CostAttribution.initiative_id == iid)
        .order_by(CostAttribution.created_at.desc())
        .limit(limit)
    )
    return list(result.scalars().all())


async def create_cost_row(
    session: AsyncSession,
    *,
    initiative_id: uuid.UUID,
    task_id: uuid.UUID,
    kind: str,
    amount_minor: int,
    currency: str = "RUB",
    project_id: uuid.UUID | None = None,
    actor_id: str | None = None,
) -> CostAttribution:
    row = CostAttribution(
        initiative_id=initiative_id,
        task_id=task_id,
        project_id=project_id,
        kind=kind,
        amount_minor=amount_minor,
        currency=currency,
        actor_id=actor_id,
    )
    session.add(row)
    await session.flush()
    return row


async def sum_costs_for_initiative(
    session: AsyncSession, *, initiative_id: uuid.UUID | str
) -> int:
    """Sum amount_minor for one initiative only — no parent rollup (INIT-04)."""
    from sqlalchemy import func

    iid = uuid.UUID(str(initiative_id))
    total = await session.scalar(
        select(func.coalesce(func.sum(CostAttribution.amount_minor), 0)).where(
            CostAttribution.initiative_id == iid
        )
    )
    return int(total or 0)


async def list_projects_for_initiative(
    session: AsyncSession, *, initiative_id: uuid.UUID | str
) -> list[Project]:
    iid = uuid.UUID(str(initiative_id))
    result = await session.execute(
        select(Project)
        .where(Project.initiative_id == iid)
        .order_by(Project.created_at.desc())
    )
    return list(result.scalars().all())


async def clear_initiative_links(
    session: AsyncSession,
    *,
    initiative_id: uuid.UUID | str,
    except_project_id: uuid.UUID | str | None = None,
) -> list[uuid.UUID]:
    """Detach other projects from initiative (Owner UI 1:1 primary link)."""
    iid = uuid.UUID(str(initiative_id))
    stmt = select(Project).where(Project.initiative_id == iid)
    if except_project_id is not None:
        stmt = stmt.where(Project.id != uuid.UUID(str(except_project_id)))
    result = await session.execute(stmt)
    detached: list[uuid.UUID] = []
    for row in result.scalars().all():
        row.initiative_id = None
        detached.append(row.id)
    return detached


async def list_tasks_for_initiative(
    session: AsyncSession, *, initiative_id: uuid.UUID | str, limit: int = 500
) -> list[Task]:
    """Tasks on projects linked to this initiative (cost dropdown helper)."""
    iid = uuid.UUID(str(initiative_id))
    result = await session.execute(
        select(Task)
        .join(Project, Project.id == Task.project_id)
        .where(Project.initiative_id == iid)
        .order_by(Task.created_at)
        .limit(limit)
    )
    return list(result.scalars().all())
