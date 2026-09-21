"""Owner Bearer Initiatives API — CRUD, profile/stages, costs, economics (D-06–D-13)."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.auth import require_owner
from apps.api.schemas import (
    CommercialAiCostOut,
    CostAttributionCreate,
    CostAttributionOut,
    InitiativeCreate,
    InitiativeOut,
    InitiativeStageOut,
    InitiativeUpdate,
    LinkInitiativePatch,
    LinkedProjectSummary,
    PipelineProfileOut,
    ProfileAssign,
    ProjectEconomicsOut,
    ProjectEconomicsPatch,
    StagePatch,
    TaskOut,
)
from domain.initiatives.service import (
    ConflictError,
    NotFoundError,
    ValidationError,
    assign_pipeline_profile,
    commercial_ai_cost_aggregate,
    compute_margin,
    create_cost_attribution,
    create_initiative,
    link_project_to_initiative,
    toggle_initiative_stage,
    update_initiative,
    update_project_economics,
)
from storage.db.models import Initiative
from storage.db.session import get_session
from storage.repositories import initiatives as initiatives_repo

router = APIRouter(tags=["initiatives"])


def _map_domain_error(exc: Exception) -> HTTPException:
    if isinstance(exc, NotFoundError):
        return HTTPException(status.HTTP_404_NOT_FOUND, str(exc))
    if isinstance(exc, ValidationError):
        return HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc))
    if isinstance(exc, ConflictError):
        return HTTPException(status.HTTP_409_CONFLICT, str(exc))
    raise exc


async def _to_initiative_out(
    session: AsyncSession, initiative: Initiative
) -> InitiativeOut:
    stages = await initiatives_repo.list_stages(session, initiative_id=initiative.id)
    projects = await initiatives_repo.list_projects_for_initiative(
        session, initiative_id=initiative.id
    )
    costs_sum = await initiatives_repo.sum_costs_for_initiative(
        session, initiative_id=initiative.id
    )
    linked: list[LinkedProjectSummary] = []
    for p in projects:
        linked.append(
            LinkedProjectSummary(
                id=p.id,
                name=p.name,
                status=p.status,
                order_value_minor=p.order_value_minor,
                acceptance_status=p.acceptance_status,
                rework_cost_minor=p.rework_cost_minor,
                margin_minor=compute_margin(p.order_value_minor, costs_sum),
            )
        )
    return InitiativeOut(
        id=initiative.id,
        name=initiative.name,
        initiative_type=initiative.initiative_type,
        client_source=initiative.client_source,
        status=initiative.status,
        parent_initiative_id=initiative.parent_initiative_id,
        pipeline_profile_id=initiative.pipeline_profile_id,
        approved_budget_minor=initiative.approved_budget_minor,
        spent_minor=initiative.spent_minor,
        linked_project_id=linked[0].id if linked else None,
        linked_projects=linked,
        stages=[
            InitiativeStageOut(
                id=s.id,
                stage_code=s.stage_code,
                sort_order=s.sort_order,
                enabled=s.enabled,
            )
            for s in stages
        ],
        created_at=initiative.created_at,
        updated_at=initiative.updated_at,
    )


@router.get("/pipeline-profiles", response_model=list[PipelineProfileOut])
async def list_pipeline_profiles(
    session: AsyncSession = Depends(get_session),
    _: str = Depends(require_owner),
    limit: int = Query(default=100, ge=1, le=200),
) -> list[PipelineProfileOut]:
    """List seeded PipelineProfiles for Owner UI select (D-07: no profiles-only page)."""
    rows = await initiatives_repo.list_profiles(session, limit=limit)
    return [PipelineProfileOut.model_validate(r) for r in rows]


@router.post("/initiatives", response_model=InitiativeOut, status_code=201)
async def post_initiative(
    body: InitiativeCreate,
    session: AsyncSession = Depends(get_session),
    actor_id: str = Depends(require_owner),
) -> InitiativeOut:
    try:
        initiative = await create_initiative(
            session,
            name=body.name,
            initiative_type=body.initiative_type,
            actor_id=actor_id,
            client_source=body.client_source,
            parent_initiative_id=body.parent_initiative_id,
            pipeline_profile_id=body.pipeline_profile_id,
            approved_budget_minor=body.approved_budget_minor,
        )
    except (ValidationError, NotFoundError, ConflictError) as exc:
        raise _map_domain_error(exc) from exc
    return await _to_initiative_out(session, initiative)


@router.get("/initiatives", response_model=list[InitiativeOut])
async def list_initiatives(
    session: AsyncSession = Depends(get_session),
    _: str = Depends(require_owner),
    limit: int = Query(default=200, ge=1, le=500),
) -> list[InitiativeOut]:
    rows = await initiatives_repo.list_initiatives(session, limit=limit)
    return [await _to_initiative_out(session, row) for row in rows]


@router.get("/initiatives/{initiative_id}", response_model=InitiativeOut)
async def get_initiative(
    initiative_id: uuid.UUID,
    session: AsyncSession = Depends(get_session),
    _: str = Depends(require_owner),
) -> InitiativeOut:
    initiative = await initiatives_repo.get_initiative(session, initiative_id)
    if initiative is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Initiative not found")
    return await _to_initiative_out(session, initiative)


@router.patch("/initiatives/{initiative_id}", response_model=InitiativeOut)
async def patch_initiative(
    initiative_id: uuid.UUID,
    body: InitiativeUpdate,
    session: AsyncSession = Depends(get_session),
    actor_id: str = Depends(require_owner),
) -> InitiativeOut:
    fields = body.model_dump(exclude_unset=True)
    try:
        initiative = await update_initiative(
            session,
            initiative_id=initiative_id,
            actor_id=actor_id,
            fields=fields,
        )
    except (ValidationError, NotFoundError, ConflictError) as exc:
        raise _map_domain_error(exc) from exc
    return await _to_initiative_out(session, initiative)


@router.post("/initiatives/{initiative_id}/profile", response_model=InitiativeOut)
async def post_initiative_profile(
    initiative_id: uuid.UUID,
    body: ProfileAssign,
    session: AsyncSession = Depends(get_session),
    actor_id: str = Depends(require_owner),
) -> InitiativeOut:
    try:
        initiative = await assign_pipeline_profile(
            session,
            initiative_id=initiative_id,
            profile_id=body.pipeline_profile_id,
            actor_id=actor_id,
        )
    except (ValidationError, NotFoundError, ConflictError) as exc:
        raise _map_domain_error(exc) from exc
    return await _to_initiative_out(session, initiative)


@router.patch(
    "/initiatives/{initiative_id}/stages/{stage_id}",
    response_model=InitiativeStageOut,
)
async def patch_initiative_stage(
    initiative_id: uuid.UUID,
    stage_id: uuid.UUID,
    body: StagePatch,
    session: AsyncSession = Depends(get_session),
    actor_id: str = Depends(require_owner),
) -> InitiativeStageOut:
    try:
        stage = await toggle_initiative_stage(
            session,
            stage_id=stage_id,
            enabled=body.enabled,
            actor_id=actor_id,
        )
    except (ValidationError, NotFoundError, ConflictError) as exc:
        raise _map_domain_error(exc) from exc
    if stage.initiative_id != initiative_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Initiative stage not found")
    return InitiativeStageOut(
        id=stage.id,
        stage_code=stage.stage_code,
        sort_order=stage.sort_order,
        enabled=stage.enabled,
    )


@router.post(
    "/initiatives/{initiative_id}/costs",
    response_model=CostAttributionOut,
    status_code=201,
)
async def post_initiative_cost(
    initiative_id: uuid.UUID,
    body: CostAttributionCreate,
    session: AsyncSession = Depends(get_session),
    actor_id: str = Depends(require_owner),
) -> CostAttributionOut:
    try:
        row = await create_cost_attribution(
            session,
            initiative_id=initiative_id,
            task_id=body.task_id,
            kind=body.kind,
            amount_minor=body.amount_minor,
            actor_id=actor_id,
            currency=body.currency,
        )
    except (ValidationError, NotFoundError, ConflictError) as exc:
        raise _map_domain_error(exc) from exc
    return CostAttributionOut.model_validate(row)


@router.get(
    "/initiatives/{initiative_id}/costs",
    response_model=list[CostAttributionOut],
)
async def list_initiative_costs(
    initiative_id: uuid.UUID,
    session: AsyncSession = Depends(get_session),
    _: str = Depends(require_owner),
    limit: int = Query(default=200, ge=1, le=500),
) -> list[CostAttributionOut]:
    initiative = await initiatives_repo.get_initiative(session, initiative_id)
    if initiative is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Initiative not found")
    rows = await initiatives_repo.list_costs(
        session, initiative_id=initiative_id, limit=limit
    )
    return [CostAttributionOut.model_validate(r) for r in rows]


@router.get("/initiatives/{initiative_id}/tasks", response_model=list[TaskOut])
async def list_initiative_tasks(
    initiative_id: uuid.UUID,
    session: AsyncSession = Depends(get_session),
    _: str = Depends(require_owner),
    limit: int = Query(default=200, ge=1, le=500),
) -> list[TaskOut]:
    initiative = await initiatives_repo.get_initiative(session, initiative_id)
    if initiative is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Initiative not found")
    tasks = await initiatives_repo.list_tasks_for_initiative(
        session, initiative_id=initiative_id, limit=limit
    )
    return [TaskOut.model_validate(t) for t in tasks]


@router.get("/economics/commercial-ai-cost", response_model=CommercialAiCostOut)
async def get_commercial_ai_cost(
    session: AsyncSession = Depends(get_session),
    _: str = Depends(require_owner),
) -> CommercialAiCostOut:
    # Delegate to domain SoT — do not reimplement commercial filter in SQL here (T-03-03).
    data = await commercial_ai_cost_aggregate(session)
    return CommercialAiCostOut(
        currency=data["currency"],
        total_minor=data["total_minor"],
        by_kind=data["by_kind"],
        by_initiative_type=data["by_initiative_type"],
        ratio=None,
    )


@router.patch("/projects/{project_id}/link-initiative", response_model=ProjectEconomicsOut)
async def patch_link_initiative(
    project_id: uuid.UUID,
    body: LinkInitiativePatch,
    session: AsyncSession = Depends(get_session),
    actor_id: str = Depends(require_owner),
) -> ProjectEconomicsOut:
    try:
        project = await link_project_to_initiative(
            session,
            project_id=project_id,
            initiative_id=body.initiative_id,
            actor_id=actor_id,
        )
    except (ValidationError, NotFoundError, ConflictError) as exc:
        raise _map_domain_error(exc) from exc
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
    )


@router.patch("/projects/{project_id}/economics", response_model=ProjectEconomicsOut)
async def patch_project_economics(
    project_id: uuid.UUID,
    body: ProjectEconomicsPatch,
    session: AsyncSession = Depends(get_session),
    actor_id: str = Depends(require_owner),
) -> ProjectEconomicsOut:
    fields = body.model_dump(exclude_unset=True)
    # T-03-04: never accept margin in body (extra=forbid on schema).
    try:
        project, margin = await update_project_economics(
            session,
            project_id=project_id,
            actor_id=actor_id,
            fields=fields,
        )
    except (ValidationError, NotFoundError, ConflictError) as exc:
        # Prefer 400 for non-CLIENT_DELIVERY gate per plan acceptance.
        if isinstance(exc, ValidationError) and "CLIENT_DELIVERY" in str(exc):
            raise HTTPException(status.HTTP_400_BAD_REQUEST, str(exc)) from exc
        raise _map_domain_error(exc) from exc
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
    )
