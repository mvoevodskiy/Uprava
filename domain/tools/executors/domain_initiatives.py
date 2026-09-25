"""Gateway executors for initiative.* / cost.* / economics.* / pipeline_profile.* — wrap Core SoT."""

from __future__ import annotations

from typing import Any

from apps.api.schemas import (
    CostAttributionCreate,
    CostAttributionOut,
    InitiativeCreate,
    InitiativeOut,
    InitiativeStageOut,
    InitiativeUpdate,
    LinkedProjectSummary,
    PipelineProfileOut,
    ProfileAssign,
    StagePatch,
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
    get_commercial_ai_cost_ratio_threshold_bps,
    set_commercial_ai_cost_ratio_threshold_bps,
    toggle_initiative_stage,
    update_initiative,
)
from domain.tools.executors._errors import map_exc, not_found, require_uuid, validation_error
from domain.tools.responses import GatewayResult, ok
from storage.db.models import Initiative
from storage.repositories import initiatives as initiatives_repo


async def _to_initiative_dict(session: Any, initiative: Initiative) -> dict[str, Any]:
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
    out = InitiativeOut(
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
    return out.model_dump(mode="json")


async def execute_initiative_list(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "initiative.list"
    limit = int(payload.get("limit") or 200)
    limit = max(1, min(limit, 500))
    rows = await initiatives_repo.list_initiatives(ctx.session, limit=limit)
    items = [await _to_initiative_dict(ctx.session, row) for row in rows]
    return ok(tool_id, {"items": items})


async def execute_initiative_get(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "initiative.get"
    initiative_id, err = require_uuid(tool_id, payload.get("initiative_id"), field="initiative_id")
    if err:
        return err
    initiative = await initiatives_repo.get_initiative(ctx.session, initiative_id)
    if initiative is None:
        return not_found(tool_id, "Initiative not found")
    return ok(tool_id, await _to_initiative_dict(ctx.session, initiative))


async def execute_initiative_create(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "initiative.create"
    try:
        body = InitiativeCreate.model_validate(payload)
        initiative = await create_initiative(
            ctx.session,
            name=body.name,
            initiative_type=body.initiative_type,
            actor_id=ctx.subject.id,
            client_source=body.client_source,
            parent_initiative_id=body.parent_initiative_id,
            pipeline_profile_id=body.pipeline_profile_id,
            approved_budget_minor=body.approved_budget_minor,
        )
        return ok(tool_id, await _to_initiative_dict(ctx.session, initiative))
    except (ValidationError, NotFoundError, ConflictError, Exception) as exc:
        mapped = map_exc(tool_id, exc)
        if mapped is not None:
            return mapped
        raise


async def execute_initiative_update(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "initiative.update"
    initiative_id, err = require_uuid(tool_id, payload.get("initiative_id"), field="initiative_id")
    if err:
        return err
    try:
        body = InitiativeUpdate.model_validate(
            {k: v for k, v in payload.items() if k != "initiative_id"}
        )
        fields = body.model_dump(exclude_unset=True)
        initiative = await update_initiative(
            ctx.session,
            initiative_id=initiative_id,
            actor_id=ctx.subject.id,
            fields=fields,
        )
        return ok(tool_id, await _to_initiative_dict(ctx.session, initiative))
    except (ValidationError, NotFoundError, ConflictError, Exception) as exc:
        mapped = map_exc(tool_id, exc)
        if mapped is not None:
            return mapped
        raise


async def execute_initiative_profile_assign(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "initiative.profile.assign"
    initiative_id, err = require_uuid(tool_id, payload.get("initiative_id"), field="initiative_id")
    if err:
        return err
    try:
        body = ProfileAssign.model_validate(
            {k: v for k, v in payload.items() if k != "initiative_id"}
        )
        initiative = await assign_pipeline_profile(
            ctx.session,
            initiative_id=initiative_id,
            profile_id=body.pipeline_profile_id,
            actor_id=ctx.subject.id,
        )
        return ok(tool_id, await _to_initiative_dict(ctx.session, initiative))
    except (ValidationError, NotFoundError, ConflictError, Exception) as exc:
        mapped = map_exc(tool_id, exc)
        if mapped is not None:
            return mapped
        raise


async def execute_initiative_stage_toggle(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "initiative.stage.toggle"
    initiative_id, err = require_uuid(tool_id, payload.get("initiative_id"), field="initiative_id")
    if err:
        return err
    stage_id, err2 = require_uuid(tool_id, payload.get("stage_id"), field="stage_id")
    if err2:
        return err2
    try:
        body = StagePatch.model_validate({"enabled": payload.get("enabled")})
        stage = await toggle_initiative_stage(
            ctx.session,
            stage_id=stage_id,
            enabled=body.enabled,
            actor_id=ctx.subject.id,
        )
        if stage.initiative_id != initiative_id:
            return not_found(tool_id, "Initiative stage not found")
        out = InitiativeStageOut(
            id=stage.id,
            stage_code=stage.stage_code,
            sort_order=stage.sort_order,
            enabled=stage.enabled,
        )
        return ok(tool_id, out.model_dump(mode="json"))
    except (ValidationError, NotFoundError, ConflictError, Exception) as exc:
        mapped = map_exc(tool_id, exc)
        if mapped is not None:
            return mapped
        raise


async def execute_cost_list(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "cost.list"
    initiative_id, err = require_uuid(tool_id, payload.get("initiative_id"), field="initiative_id")
    if err:
        return err
    initiative = await initiatives_repo.get_initiative(ctx.session, initiative_id)
    if initiative is None:
        return not_found(tool_id, "Initiative not found")
    limit = int(payload.get("limit") or 200)
    limit = max(1, min(limit, 500))
    rows = await initiatives_repo.list_costs(
        ctx.session, initiative_id=initiative_id, limit=limit
    )
    items = [CostAttributionOut.model_validate(r).model_dump(mode="json") for r in rows]
    return ok(tool_id, {"items": items})


async def execute_cost_create(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "cost.create"
    initiative_id, err = require_uuid(tool_id, payload.get("initiative_id"), field="initiative_id")
    if err:
        return err
    try:
        body = CostAttributionCreate.model_validate(
            {k: v for k, v in payload.items() if k != "initiative_id"}
        )
        row = await create_cost_attribution(
            ctx.session,
            initiative_id=initiative_id,
            task_id=body.task_id,
            kind=body.kind,
            amount_minor=body.amount_minor,
            actor_id=ctx.subject.id,
            currency=body.currency,
        )
        return ok(tool_id, CostAttributionOut.model_validate(row).model_dump(mode="json"))
    except (ValidationError, NotFoundError, ConflictError, Exception) as exc:
        mapped = map_exc(tool_id, exc)
        if mapped is not None:
            return mapped
        raise


async def execute_pipeline_profile_list(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "pipeline_profile.list"
    limit = int(payload.get("limit") or 100)
    limit = max(1, min(limit, 200))
    rows = await initiatives_repo.list_profiles(ctx.session, limit=limit)
    items = [PipelineProfileOut.model_validate(r).model_dump(mode="json") for r in rows]
    return ok(tool_id, {"items": items})


async def execute_economics_commercial_ai_cost_get(
    ctx: Any, payload: dict[str, Any]
) -> GatewayResult:
    tool_id = "economics.commercial_ai_cost.get"
    del payload  # no input — portfolio aggregate
    data = await commercial_ai_cost_aggregate(ctx.session)
    # Full §15.1 bag from aggregate — never recompute Ratio in JS (D-19/Q2).
    return ok(tool_id, data)


async def execute_settings_commercial_ai_cost_ratio_threshold_get(
    ctx: Any, payload: dict[str, Any]
) -> GatewayResult:
    tool_id = "settings.commercial_ai_cost_ratio_threshold.get"
    del payload
    del ctx
    bps = get_commercial_ai_cost_ratio_threshold_bps()
    return ok(
        tool_id,
        {
            "threshold_bps": bps,
            "threshold_percent": bps / 100.0,
        },
    )


async def execute_settings_commercial_ai_cost_ratio_threshold_update(
    ctx: Any, payload: dict[str, Any]
) -> GatewayResult:
    """Owner Finance save — accept threshold_bps or percent (UI ↔ bps, D-18)."""
    tool_id = "settings.commercial_ai_cost_ratio_threshold.update"
    del ctx
    try:
        if "threshold_bps" in payload and payload.get("threshold_bps") is not None:
            bps = int(payload["threshold_bps"])
        elif "threshold_percent" in payload and payload.get("threshold_percent") is not None:
            bps = int(round(float(payload["threshold_percent"]) * 100))
        elif "percent" in payload and payload.get("percent") is not None:
            bps = int(round(float(payload["percent"]) * 100))
        else:
            return validation_error(
                tool_id, "threshold_bps or threshold_percent is required"
            )
        stored = set_commercial_ai_cost_ratio_threshold_bps(bps)
    except (TypeError, ValueError) as exc:
        return validation_error(tool_id, str(exc))
    except ValidationError as exc:
        return validation_error(tool_id, str(exc))
    return ok(
        tool_id,
        {
            "threshold_bps": stored,
            "threshold_percent": stored / 100.0,
        },
    )


DOMAIN_INITIATIVE_EXECUTORS: dict[str, Any] = {
    "initiative.list": execute_initiative_list,
    "initiative.get": execute_initiative_get,
    "initiative.create": execute_initiative_create,
    "initiative.update": execute_initiative_update,
    "initiative.profile.assign": execute_initiative_profile_assign,
    "initiative.stage.toggle": execute_initiative_stage_toggle,
    "cost.list": execute_cost_list,
    "cost.create": execute_cost_create,
    "pipeline_profile.list": execute_pipeline_profile_list,
    "economics.commercial_ai_cost.get": execute_economics_commercial_ai_cost_get,
    "settings.commercial_ai_cost_ratio_threshold.get": (
        execute_settings_commercial_ai_cost_ratio_threshold_get
    ),
    "settings.commercial_ai_cost_ratio_threshold.update": (
        execute_settings_commercial_ai_cost_ratio_threshold_update
    ),
}
