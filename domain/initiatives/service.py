"""Initiative domain services: create, profile materialize, link, costs, aggregates.

Business rules live here before HTTP; tests call the same functions as APIs (D-11).
"""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from domain.initiatives.enums import (
    COMMERCIAL_TYPES,
    ClientSource,
    InitiativeType,
    validate_acceptance_status,
    validate_client_source_for_type,
    validate_cost_kind,
    validate_initiative_type,
)
from domain.payments.models import (
    LedgerEntryType,
    PaymentLedgerEntry,
    ProjectPaymentStatus,
)
from observability.audit.writer import write_audit
from storage.db.models import CostAttribution, Initiative, Project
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
    allow_autonomous_pipeline: bool = False,
    mark_project_paid: bool = False,
) -> Initiative:
    """Create Initiative; commercial types auto-create Project 1:1 in same txn (D-04/D-15).

    ``client_source=autonomous_pipeline`` is system-path only (D-23): set
    ``allow_autonomous_pipeline=True`` from Gateway/orchestrator child spawn —
    Owner/wizard must not pass this flag. ``parent_initiative_id`` is best-effort
    (D-24): omit without hard-fail when source is valid. ``mark_project_paid``
    stamps the auto-linked Project paid after parent commercial confirm.
    """
    if not name or not str(name).strip():
        raise ValidationError("name is required")
    itype = validate_initiative_type(initiative_type)
    try:
        source = validate_client_source_for_type(itype, client_source)
    except ValueError as exc:
        raise ValidationError(str(exc)) from exc

    if (
        source == ClientSource.AUTONOMOUS_PIPELINE.value
        and not allow_autonomous_pipeline
    ):
        raise ValidationError(
            "client_source=autonomous_pipeline is system-path only (D-23)"
        )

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

    # D-04 / Phase 3 D-15: Project 1:1 for delivery + commercial payment SoT types.
    _AUTO_PROJECT_TYPES = frozenset(
        {
            InitiativeType.CLIENT_DELIVERY.value,
            InitiativeType.AUTONOMOUS_COMMERCIAL.value,
            InitiativeType.OWNER_SPONSORED_COMMERCIAL.value,
        }
    )
    linked_project: Project | None = None
    if itype in _AUTO_PROJECT_TYPES:
        linked_project = Project(
            name=initiative.name,
            initiative_id=initiative.id,
            acceptance_status="none",
            order_value_minor=None,
            rework_cost_minor=None,
            acceptance_at=None,
            payment_status=(
                ProjectPaymentStatus.PAID.value
                if mark_project_paid
                else ProjectPaymentStatus.UNPAID.value
            ),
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


async def create_autonomous_pipeline_child(
    session: AsyncSession,
    *,
    name: str,
    actor_id: str,
    parent_initiative_id: uuid.UUID | str | None = None,
    pipeline_profile_id: uuid.UUID | str | None = None,
    approved_budget_minor: int | None = None,
    mark_project_paid: bool = False,
) -> Initiative:
    """System/Gateway path: CLIENT_DELIVERY with client_source=autonomous_pipeline (D-23/D-24).

    ``parent_initiative_id`` is best-effort — omit when unknown; verify does not
    hard-fail without parent when source is correct.
    """
    return await create_initiative(
        session,
        name=name,
        initiative_type=InitiativeType.CLIENT_DELIVERY.value,
        actor_id=actor_id,
        client_source=ClientSource.AUTONOMOUS_PIPELINE.value,
        parent_initiative_id=parent_initiative_id,
        pipeline_profile_id=pipeline_profile_id,
        approved_budget_minor=approved_budget_minor,
        allow_autonomous_pipeline=True,
        mark_project_paid=mark_project_paid,
    )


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


async def update_initiative(
    session: AsyncSession,
    *,
    initiative_id: uuid.UUID | str,
    actor_id: str,
    fields: dict[str, Any],
) -> Initiative:
    """Apply partial update from route (exclude_unset dict)."""
    initiative = await initiatives_repo.get_initiative(session, initiative_id)
    if initiative is None:
        raise NotFoundError(f"initiative not found: {initiative_id}")

    if "name" in fields:
        name = fields["name"]
        if not name or not str(name).strip():
            raise ValidationError("name is required")
        initiative.name = str(name).strip()
    if "status" in fields:
        initiative.status = str(fields["status"]).strip()
    if "client_source" in fields:
        try:
            source = validate_client_source_for_type(
                initiative.initiative_type, fields["client_source"]
            )
        except ValueError as exc:
            raise ValidationError(str(exc)) from exc
        if source == ClientSource.AUTONOMOUS_PIPELINE.value:
            raise ValidationError(
                "client_source=autonomous_pipeline is system-path only (D-23)"
            )
        initiative.client_source = source
    if "parent_initiative_id" in fields:
        parent_raw = fields["parent_initiative_id"]
        if parent_raw is None:
            initiative.parent_initiative_id = None
        else:
            pid = uuid.UUID(str(parent_raw))
            if pid == initiative.id:
                raise ValidationError("initiative cannot be its own parent")
            parent = await initiatives_repo.get_initiative(session, pid)
            if parent is None:
                raise NotFoundError(f"parent initiative not found: {pid}")
            initiative.parent_initiative_id = pid
    if "approved_budget_minor" in fields:
        initiative.approved_budget_minor = fields["approved_budget_minor"]

    await write_audit(
        session,
        event_type="initiative.updated",
        actor_type="owner",
        actor_id=actor_id,
        resource_type="initiative",
        resource_id=str(initiative.id),
        payload={"fields": sorted(fields.keys())},
    )
    await session.commit()
    await session.refresh(initiative)
    return initiative


async def update_project_economics(
    session: AsyncSession,
    *,
    project_id: uuid.UUID | str,
    actor_id: str,
    fields: dict[str, Any],
) -> tuple[Project, int | None]:
    """Patch CLIENT_DELIVERY project economics; return (project, computed margin).

    Rejects if project is not linked to a CLIENT_DELIVERY initiative (T-03-04).
    Never accepts or stores margin (D-02).
    """
    project = await initiatives_repo.get_project(session, project_id)
    if project is None:
        raise NotFoundError(f"project not found: {project_id}")
    if project.initiative_id is None:
        raise ValidationError("project is not linked to a CLIENT_DELIVERY initiative")
    initiative = await initiatives_repo.get_initiative(session, project.initiative_id)
    if initiative is None:
        raise NotFoundError(f"initiative not found: {project.initiative_id}")
    if initiative.initiative_type != InitiativeType.CLIENT_DELIVERY.value:
        raise ValidationError(
            "economics PATCH requires project linked to CLIENT_DELIVERY initiative"
        )

    if "order_value_minor" in fields:
        ov = fields["order_value_minor"]
        if ov is not None and int(ov) < 0:
            raise ValidationError("order_value_minor must be >= 0")
        project.order_value_minor = None if ov is None else int(ov)
    if "acceptance_status" in fields:
        try:
            project.acceptance_status = validate_acceptance_status(
                fields["acceptance_status"]
            )
        except ValueError as exc:
            raise ValidationError(str(exc)) from exc
    if "acceptance_at" in fields:
        project.acceptance_at = fields["acceptance_at"]
    if "rework_cost_minor" in fields:
        rw = fields["rework_cost_minor"]
        if rw is not None and int(rw) < 0:
            raise ValidationError("rework_cost_minor must be >= 0")
        project.rework_cost_minor = None if rw is None else int(rw)

    costs_sum = await initiatives_repo.sum_costs_for_initiative(
        session, initiative_id=initiative.id
    )
    margin = compute_margin(project.order_value_minor, costs_sum)

    await write_audit(
        session,
        event_type="project.economics_updated",
        actor_type="owner",
        actor_id=actor_id,
        resource_type="project",
        resource_id=str(project.id),
        payload={"fields": sorted(fields.keys()), "margin_minor": margin},
    )
    await session.commit()
    await session.refresh(project)
    return project, margin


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
    """Set projects.initiative_id (D-14/D-16).

    Owner UI treats the link as 1:1: attaching a project to an initiative
    detaches any other projects previously linked to that initiative.
    """
    project = await initiatives_repo.get_project(session, project_id)
    if project is None:
        raise NotFoundError(f"project not found: {project_id}")

    new_id: uuid.UUID | None = None
    detached: list[uuid.UUID] = []
    if initiative_id is not None:
        new_id = uuid.UUID(str(initiative_id))
        initiative = await initiatives_repo.get_initiative(session, new_id)
        if initiative is None:
            raise NotFoundError(f"initiative not found: {new_id}")
        detached = await initiatives_repo.clear_initiative_links(
            session, initiative_id=new_id, except_project_id=project.id
        )

    project.initiative_id = new_id
    await write_audit(
        session,
        event_type="project.initiative_linked",
        actor_type="owner",
        actor_id=actor_id,
        resource_type="project",
        resource_id=str(project.id),
        payload={
            "initiative_id": str(new_id) if new_id else None,
            "detached_project_ids": [str(x) for x in detached],
        },
    )
    await session.commit()
    await session.refresh(project)
    return project


async def create_cost_attribution(
    session: AsyncSession,
    *,
    initiative_id: uuid.UUID | str,
    task_id: uuid.UUID | str | None,
    kind: str,
    amount_minor: int,
    actor_id: str,
    currency: str = "RUB",
    actor_type: str = "owner",
    commit: bool = True,
) -> CostAttribution:
    """Write cost attribution; task_id required; do not mutate spent_minor (SoT=attributions).

    ``actor_type`` defaults to ``owner`` (Phase 3 Owner UI/tool). Gateway/Runtime pass
    ``agent`` when attributing model spend. ``commit=False`` for nested session ownership
    (Pitfall 4 — avoid double-commit).
    """
    if task_id is None:
        raise ValidationError("task_id is required")
    if amount_minor < 0:
        raise ValidationError("amount_minor must be >= 0")
    actor_type_v = (actor_type or "owner").strip().lower()
    if actor_type_v not in {"owner", "agent"}:
        raise ValidationError("actor_type must be owner or agent")
    try:
        kind_v = validate_cost_kind(kind)
    except ValueError as exc:
        raise ValidationError(str(exc)) from exc
    if currency != "RUB":
        raise ValidationError("currency must be RUB in Phase 3")

    initiative = await initiatives_repo.get_initiative(session, initiative_id)
    if initiative is None:
        raise NotFoundError(f"initiative not found: {initiative_id}")

    tid = uuid.UUID(str(task_id))
    task = await initiatives_repo.get_task(session, tid)
    if task is None:
        raise NotFoundError(f"task not found: {tid}")

    project = await initiatives_repo.get_project(session, task.project_id)
    if project is None:
        raise NotFoundError(f"project not found for task: {task.project_id}")
    if project.initiative_id is None or project.initiative_id != initiative.id:
        raise ValidationError(
            "task does not belong to a project linked to this initiative"
        )

    # Do NOT increment spent_minor — cost_attributions are SoT (open-question / 03-02).
    row = await initiatives_repo.create_cost_row(
        session,
        initiative_id=initiative.id,
        task_id=tid,
        project_id=project.id,
        kind=kind_v,
        amount_minor=int(amount_minor),
        currency=currency,
        actor_id=actor_id,
    )

    await write_audit(
        session,
        event_type="cost.created",
        actor_type=actor_type_v,
        actor_id=actor_id,
        resource_type="cost_attribution",
        resource_id=str(row.id),
        payload={
            "initiative_id": str(initiative.id),
            "task_id": str(tid),
            "kind": kind_v,
            "amount_minor": int(amount_minor),
            "currency": currency,
        },
    )
    await enqueue_outbox(
        session,
        event_type="cost.created",
        payload={
            "cost_attribution_id": str(row.id),
            "initiative_id": str(initiative.id),
            "amount_minor": int(amount_minor),
        },
        actor_type=actor_type_v,
        actor_id=actor_id,
    )
    if commit:
        await session.commit()
        await session.refresh(row)
    else:
        await session.flush()

    # D-20: evaluate stop-loss after cost attribution write (soft-fail)
    if initiative.initiative_type in COMMERCIAL_TYPES:
        try:
            from domain.economics.stop_loss import evaluate_commercial_stop_loss

            await evaluate_commercial_stop_loss(
                session, initiative_id=initiative.id
            )
            if commit:
                await session.commit()
        except Exception:
            pass
    return row


async def _sum_commercial_ledger_minor(
    session: AsyncSession, *, entry_type: str
) -> int:
    """LTD ledger sum for COMMERCIAL_TYPES only (D-17 / COST-02)."""
    result = await session.execute(
        select(func.coalesce(func.sum(PaymentLedgerEntry.amount_minor), 0))
        .select_from(PaymentLedgerEntry)
        .join(Project, Project.id == PaymentLedgerEntry.project_id)
        .join(Initiative, Initiative.id == Project.initiative_id)
        .where(
            Initiative.initiative_type.in_(COMMERCIAL_TYPES),
            PaymentLedgerEntry.entry_type == entry_type,
        )
    )
    return int(result.scalar_one() or 0)


async def _commercial_pipeline_minor(session: AsyncSession) -> int:
    """Sum order_value_minor of unpaid/pending commercial Projects (plan / open pipeline)."""
    result = await session.execute(
        select(func.coalesce(func.sum(Project.order_value_minor), 0))
        .select_from(Project)
        .join(Initiative, Initiative.id == Project.initiative_id)
        .where(
            Initiative.initiative_type.in_(COMMERCIAL_TYPES),
            Project.payment_status.in_(
                (
                    ProjectPaymentStatus.UNPAID.value,
                    ProjectPaymentStatus.PENDING.value,
                )
            ),
        )
    )
    return int(result.scalar_one() or 0)


def get_commercial_ai_cost_ratio_threshold_bps() -> int:
    """Settings SoT for Ratio threshold (D-18); default 2500; fail if unset/invalid."""
    from apps.api.settings import get_settings

    raw = get_settings().commercial_ai_cost_ratio_threshold_bps
    if raw is None:
        raise ValidationError("commercial_ai_cost_ratio_threshold_bps is required")
    threshold_bps = int(raw)
    if threshold_bps <= 0:
        raise ValidationError("commercial_ai_cost_ratio_threshold_bps must be > 0")
    return threshold_bps


def set_commercial_ai_cost_ratio_threshold_bps(threshold_bps: int) -> int:
    """Owner-editable threshold for Finance (D-18); process Settings cache until DB store."""
    bps = int(threshold_bps)
    if bps <= 0:
        raise ValidationError("commercial_ai_cost_ratio_threshold_bps must be > 0")
    if bps > 100_000:
        raise ValidationError("commercial_ai_cost_ratio_threshold_bps must be <= 100000")
    from apps.api.settings import get_settings

    settings = get_settings()
    settings.commercial_ai_cost_ratio_threshold_bps = bps
    return bps


# Alias used by aggregate path.
_threshold_bps_from_settings = get_commercial_ai_cost_ratio_threshold_bps


async def commercial_ai_cost_aggregate(session: AsyncSession) -> dict[str, Any]:
    """Sum cost_attributions for commercial initiative types only (D-11–D-13 / D-19).

    Membership via COMMERCIAL_TYPES frozenset — no per-row flag (D-12).
    Groups by attribution.initiative_id only — no parent rollup (INIT-04 / T-03-07).
    Ratio = ai_cost / confirmed ledger revenue (D-17); OWNER_DIRECTED excluded (COST-02).
    """
    by_kind_rows = await session.execute(
        select(
            CostAttribution.kind,
            func.coalesce(func.sum(CostAttribution.amount_minor), 0),
        )
        .join(Initiative, Initiative.id == CostAttribution.initiative_id)
        .where(Initiative.initiative_type.in_(COMMERCIAL_TYPES))
        .group_by(CostAttribution.kind)
    )
    by_kind: dict[str, int] = {
        str(kind): int(total or 0) for kind, total in by_kind_rows.all()
    }

    by_type_rows = await session.execute(
        select(
            Initiative.initiative_type,
            func.coalesce(func.sum(CostAttribution.amount_minor), 0),
        )
        .join(CostAttribution, CostAttribution.initiative_id == Initiative.id)
        .where(Initiative.initiative_type.in_(COMMERCIAL_TYPES))
        .group_by(Initiative.initiative_type)
    )
    by_initiative_type: dict[str, int] = {
        str(itype): int(total or 0) for itype, total in by_type_rows.all()
    }

    total_minor = sum(by_kind.values())
    revenue_minor = await _sum_commercial_ledger_minor(
        session, entry_type=LedgerEntryType.CONFIRM.value
    )
    refunds_minor = await _sum_commercial_ledger_minor(
        session, entry_type=LedgerEntryType.REFUND.value
    )
    threshold_bps = _threshold_bps_from_settings()
    ratio: float | None = (
        (total_minor / revenue_minor) if revenue_minor > 0 else None
    )
    breach = bool(ratio is not None and ratio > (threshold_bps / 10_000))
    margin = int(revenue_minor - total_minor)
    pipeline = await _commercial_pipeline_minor(session)

    from apps.api.settings import get_settings

    cfg = get_settings()
    hard_budget = int(getattr(cfg, "commercial_hard_budget_minor", 0) or 0)
    hard_budget_breached = bool(hard_budget > 0 and total_minor > hard_budget)
    commercial_blocked = bool(
        getattr(cfg, "commercial_external_spend_blocked", False)
    )

    # §15.1 bag — always numbers (0 allowed); Finance maps null ratio → 0% (D-27).
    return {
        "currency": "RUB",
        "total_minor": total_minor,
        "by_kind": by_kind,
        "by_initiative_type": by_initiative_type,
        "revenue_minor": revenue_minor,
        "ratio": ratio,
        "threshold_bps": threshold_bps,
        "breach": breach,
        "hard_budget_breached": hard_budget_breached,
        "commercial_external_spend_blocked": commercial_blocked,
        # §15.1 metric inventory (UI-SPEC / Pattern 5)
        "revenue": revenue_minor,
        "margin": margin,
        "ai_cost": total_minor,
        "cac": 0,
        "conversion": 0,
        "pipeline": pipeline,
        "refunds": refunds_minor,
        "payback": 0,
        "capital_efficiency": 0,
        "development_cost_per_delivery": 0,
    }


def compute_margin(
    order_value_minor: int | None, costs_sum_minor: int
) -> int | None:
    """Margin on read only — never persisted (D-02 / COST-03 / T-03-04)."""
    if order_value_minor is None:
        return None
    return int(order_value_minor) - int(costs_sum_minor)
