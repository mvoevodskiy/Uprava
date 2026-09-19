"""Initiative domain services: create, profile materialize, link, costs, aggregates.

Business rules live here before HTTP; tests call the same functions as APIs (D-11).
"""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from domain.initiatives.enums import (
    InitiativeType,
    validate_client_source_for_type,
    validate_initiative_type,
)
from observability.audit.writer import write_audit
from storage.db.models import Initiative, Project
from storage.outbox.service import enqueue_outbox
from storage.repositories import initiatives as initiatives_repo


class ValidationError(ValueError):
    """Domain validation failure — routes map to HTTP 422."""


class NotFoundError(LookupError):
    """Missing entity — routes map to HTTP 404."""


class ConflictError(Exception):
    """Conflict — routes map to HTTP 409."""


def stages_from_profile_config(config: dict[str, Any] | None) -> list[dict[str, Any]]:
    """Extract stage row specs from PipelineProfile.config['stages'] (D-06)."""
    if not config or not isinstance(config, dict):
        return []
    raw = config.get("stages")
    if not isinstance(raw, list):
        return []
    out: list[dict[str, Any]] = []
    for i, item in enumerate(raw):
        if not isinstance(item, dict):
            raise ValidationError(f"invalid stages[] entry at index {i}")
        code = item.get("code") or item.get("stage_code")
        if not code:
            raise ValidationError(f"stages[{i}] missing code")
        sort_order = item.get("sort_order", (i + 1) * 10)
        enabled = item.get("enabled", True)
        out.append(
            {
                "stage_code": str(code),
                "sort_order": int(sort_order),
                "enabled": bool(enabled),
            }
        )
    return out


# Alias for Wave 0 unit stubs / profile materialize tests.
materialize_profile_stages = stages_from_profile_config


async def create_initiative(
    session: AsyncSession,
    *,
    name: str,
    initiative_type: str,
    actor_id: str,
    client_source: str | None = None,
    parent_initiative_id: uuid.UUID | str | None = None,
    pipeline_profile_id: uuid.UUID | str | None = None,
    approved_budget_minor: int | None = None,
) -> Initiative:
    """Create Initiative; CLIENT_DELIVERY auto-creates Project in same txn (D-15/D-16)."""
    if not name or not str(name).strip():
        raise ValidationError("name is required")
    itype = validate_initiative_type(initiative_type)
    try:
        source = validate_client_source_for_type(itype, client_source)
    except ValueError as exc:
        raise ValidationError(str(exc)) from exc

    parent_id: uuid.UUID | None = None
    if parent_initiative_id is not None:
        parent_id = uuid.UUID(str(parent_initiative_id))
        parent = await initiatives_repo.get_initiative(session, parent_id)
        if parent is None:
            raise NotFoundError(f"parent initiative not found: {parent_id}")

    profile_id: uuid.UUID | None = None
    if pipeline_profile_id is not None:
        profile_id = uuid.UUID(str(pipeline_profile_id))
        profile = await initiatives_repo.get_profile(session, profile_id)
        if profile is None:
            raise NotFoundError(f"pipeline profile not found: {profile_id}")

    initiative = await initiatives_repo.create_initiative_row(
        session,
        name=str(name).strip(),
        initiative_type=itype,
        client_source=source,
        parent_initiative_id=parent_id,
        pipeline_profile_id=None,  # set via assign so stages materialize
        approved_budget_minor=approved_budget_minor,
    )

    linked_project: Project | None = None
    if itype == InitiativeType.CLIENT_DELIVERY.value:
        linked_project = Project(
            name=initiative.name,
            initiative_id=initiative.id,
            acceptance_status="none",
            order_value_minor=None,
            rework_cost_minor=None,
            acceptance_at=None,
        )
        session.add(linked_project)
        await session.flush()

    if profile_id is not None:
        await _assign_pipeline_profile_flush(
            session, initiative=initiative, profile_id=profile_id
        )

    await write_audit(
        session,
        event_type="initiative.created",
        actor_type="owner",
        actor_id=actor_id,
        resource_type="initiative",
        resource_id=str(initiative.id),
        payload={
            "name": initiative.name,
            "initiative_type": itype,
            "client_source": source,
            "linked_project_id": str(linked_project.id) if linked_project else None,
        },
    )
    await enqueue_outbox(
        session,
        event_type="initiative.created",
        payload={
            "initiative_id": str(initiative.id),
            "initiative_type": itype,
            "linked_project_id": str(linked_project.id) if linked_project else None,
        },
        actor_type="owner",
        actor_id=actor_id,
    )
    if linked_project is not None:
        await write_audit(
            session,
            event_type="project.created",
            actor_type="owner",
            actor_id=actor_id,
            resource_type="project",
            resource_id=str(linked_project.id),
            payload={
                "name": linked_project.name,
                "initiative_id": str(initiative.id),
                "auto": True,
            },
        )
        await enqueue_outbox(
            session,
            event_type="project.created",
            payload={
                "project_id": str(linked_project.id),
                "name": linked_project.name,
                "initiative_id": str(initiative.id),
            },
            actor_type="owner",
            actor_id=actor_id,
        )

    await session.commit()
    await session.refresh(initiative)
    return initiative


async def _assign_pipeline_profile_flush(
    session: AsyncSession,
    *,
    initiative: Initiative,
    profile_id: uuid.UUID,
) -> list[Any]:
    profile = await initiatives_repo.get_profile(session, profile_id)
    if profile is None:
        raise NotFoundError(f"pipeline profile not found: {profile_id}")
    specs = stages_from_profile_config(profile.config)
    initiative.pipeline_profile_id = profile.id
    rows = await initiatives_repo.replace_stages(
        session, initiative_id=initiative.id, stages=specs
    )
    return rows


async def assign_pipeline_profile(
    session: AsyncSession,
    *,
    initiative_id: uuid.UUID | str,
    profile_id: uuid.UUID | str,
    actor_id: str,
) -> Initiative:
    """Replace initiative_stages from profile.config stages[] in one txn (D-06)."""
    initiative = await initiatives_repo.get_initiative(session, initiative_id)
    if initiative is None:
        raise NotFoundError(f"initiative not found: {initiative_id}")
    pid = uuid.UUID(str(profile_id))
    rows = await _assign_pipeline_profile_flush(
        session, initiative=initiative, profile_id=pid
    )
    await write_audit(
        session,
        event_type="initiative.profile_assigned",
        actor_type="owner",
        actor_id=actor_id,
        resource_type="initiative",
        resource_id=str(initiative.id),
        payload={
            "pipeline_profile_id": str(pid),
            "stage_count": len(rows),
        },
    )
    await session.commit()
    await session.refresh(initiative)
    return initiative


async def toggle_initiative_stage(
    session: AsyncSession,
    *,
    stage_id: uuid.UUID | str,
    enabled: bool,
    actor_id: str,
) -> Any:
    """Update enabled flag only (D-06 Owner toggle)."""
    stage = await initiatives_repo.get_stage(session, stage_id)
    if stage is None:
        raise NotFoundError(f"initiative stage not found: {stage_id}")
    stage.enabled = bool(enabled)
    await write_audit(
        session,
        event_type="initiative.stage_toggled",
        actor_type="owner",
        actor_id=actor_id,
        resource_type="initiative_stage",
        resource_id=str(stage.id),
        payload={"enabled": stage.enabled, "stage_code": stage.stage_code},
    )
    await session.commit()
    await session.refresh(stage)
    return stage


async def link_project_to_initiative(
    session: AsyncSession,
    *,
    project_id: uuid.UUID | str,
    initiative_id: uuid.UUID | str | None,
    actor_id: str,
) -> Project:
    """Set projects.initiative_id (D-14/D-16 link path for non-auto types)."""
    project = await initiatives_repo.get_project(session, project_id)
    if project is None:
        raise NotFoundError(f"project not found: {project_id}")

    new_id: uuid.UUID | None = None
    if initiative_id is not None:
        new_id = uuid.UUID(str(initiative_id))
        initiative = await initiatives_repo.get_initiative(session, new_id)
        if initiative is None:
            raise NotFoundError(f"initiative not found: {new_id}")

    project.initiative_id = new_id
    await write_audit(
        session,
        event_type="project.initiative_linked",
        actor_type="owner",
        actor_id=actor_id,
        resource_type="project",
        resource_id=str(project.id),
        payload={"initiative_id": str(new_id) if new_id else None},
    )
    await session.commit()
    await session.refresh(project)
    return project
