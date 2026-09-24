"""Gateway executors for approval.* / policy.* — wrap Approval SoT + matrix promote/revoke (D-35/D-36)."""

from __future__ import annotations

from typing import Any

from sqlalchemy import select

from apps.api.schemas import ApprovalOut, ApproveIn, MatrixRowOut, PromoteScopeIn, RejectIn
from domain.approvals.service import (
    ApprovalExpiredError,
    ApprovalNotFoundError,
    ConflictError,
    ensure_expiry,
    resolve_approve,
    resolve_reject,
)
from domain.policies.matrix import promote_scoped, reject_global_wildcard_scope, revoke_matrix_row
from domain.tools.executors._errors import map_exc, not_found, require_uuid, validation_error
from domain.tools.responses import GatewayResult, ok
from governance.policy_client import OpaClient
from storage.db.models import Approval
from storage.repositories import approvals as approvals_repo
from storage.repositories import policies as policies_repo


async def _approval_dict(session: Any, approval: Approval) -> dict[str, Any]:
    ar = await approvals_repo.get_action_request(session, approval.action_request_id)
    if ar is None:
        raise ApprovalNotFoundError("Action request not found")
    return ApprovalOut(
        id=approval.id,
        action_request_id=approval.action_request_id,
        action_type=ar.action_type,
        resource=ar.resource or {},
        constraints=ar.constraints or {},
        status=approval.status,
        required_actor_type=approval.required_actor_type,
        required_actor_id=approval.required_actor_id,
        expires_at=approval.expires_at,
        version=approval.version,
        resolution=approval.resolution,
        created_at=approval.created_at,
    ).model_dump(mode="json")


def _opa_client(ctx: Any) -> OpaClient:
    return OpaClient(settings=ctx.settings)


async def execute_approval_list(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "approval.list"
    status_filter = payload.get("status", "PENDING")
    if status_filter is not None and status_filter == "":
        status_filter = None
    limit = int(payload.get("limit") or 100)
    limit = max(1, min(limit, 200))
    stmt = select(Approval).order_by(Approval.created_at).limit(limit)
    if status_filter:
        stmt = stmt.where(Approval.status == status_filter)
    result = await ctx.session.execute(stmt)
    rows = list(result.scalars().all())
    items: list[dict[str, Any]] = []
    for approval in rows:
        updated = await ensure_expiry(ctx.session, approval=approval)
        if status_filter and updated.status != status_filter:
            continue
        items.append(await _approval_dict(ctx.session, updated))
    await ctx.session.commit()
    return ok(tool_id, {"items": items})


async def execute_approval_get(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "approval.get"
    approval_id, err = require_uuid(tool_id, payload.get("approval_id"), field="approval_id")
    if err:
        return err
    approval = await approvals_repo.get_approval(ctx.session, approval_id)
    if approval is None:
        return not_found(tool_id, "Approval not found")
    approval = await ensure_expiry(ctx.session, approval=approval)
    await ctx.session.commit()
    try:
        return ok(tool_id, await _approval_dict(ctx.session, approval))
    except Exception as exc:
        mapped = map_exc(tool_id, exc)
        if mapped is not None:
            return mapped
        raise


async def execute_approval_approve(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "approval.approve"
    approval_id, err = require_uuid(tool_id, payload.get("approval_id"), field="approval_id")
    if err:
        return err
    try:
        body = ApproveIn.model_validate(
            {k: v for k, v in payload.items() if k != "approval_id"}
        )
        updated = await resolve_approve(
            ctx.session,
            approval_id=approval_id,
            version=body.version,
            actor_id=ctx.subject.id,
            settings=ctx.settings,
        )
        return ok(tool_id, await _approval_dict(ctx.session, updated))
    except (ApprovalNotFoundError, ApprovalExpiredError, ConflictError, Exception) as exc:
        mapped = map_exc(tool_id, exc)
        if mapped is not None:
            return mapped
        raise


async def execute_approval_reject(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "approval.reject"
    approval_id, err = require_uuid(tool_id, payload.get("approval_id"), field="approval_id")
    if err:
        return err
    try:
        body = RejectIn.model_validate(
            {k: v for k, v in payload.items() if k != "approval_id"}
        )
        updated = await resolve_reject(
            ctx.session,
            approval_id=approval_id,
            version=body.version,
            actor_id=ctx.subject.id,
            reason=body.reason,
            settings=ctx.settings,
        )
        return ok(tool_id, await _approval_dict(ctx.session, updated))
    except (ApprovalNotFoundError, ApprovalExpiredError, ConflictError, Exception) as exc:
        mapped = map_exc(tool_id, exc)
        if mapped is not None:
            return mapped
        raise


async def execute_policy_list(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    """List approval_matrix rows for Owner Policies UI (after REST 410)."""
    tool_id = "policy.list"
    rows = await policies_repo.list_matrix_rows(ctx.session)
    items = [MatrixRowOut.model_validate(r).model_dump(mode="json") for r in rows]
    return ok(tool_id, {"items": items})


async def execute_policy_always_allow(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    """D-36: map to promote_scoped (Phase 2 D-16)."""
    tool_id = "policy.always_allow"
    try:
        body = PromoteScopeIn.model_validate(payload)
        reject_global_wildcard_scope(body.scope)
        row = await promote_scoped(
            ctx.session,
            action_type=body.action_type,
            scope=body.scope,
            actor_id=ctx.subject.id,
            opa_client=_opa_client(ctx),
        )
        return ok(tool_id, MatrixRowOut.model_validate(row).model_dump(mode="json"))
    except Exception as exc:
        mapped = map_exc(tool_id, exc)
        if mapped is not None:
            return mapped
        raise


async def execute_policy_revoke(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    """D-36: map to revoke_matrix_row (Phase 2 D-17)."""
    tool_id = "policy.revoke"
    action_type = payload.get("action_type")
    if not action_type or not str(action_type).strip():
        return validation_error(tool_id, "action_type is required")
    try:
        row = await revoke_matrix_row(
            ctx.session,
            action_type=str(action_type).strip(),
            actor_id=ctx.subject.id,
            opa_client=_opa_client(ctx),
        )
        return ok(tool_id, MatrixRowOut.model_validate(row).model_dump(mode="json"))
    except Exception as exc:
        mapped = map_exc(tool_id, exc)
        if mapped is not None:
            return mapped
        raise


APPROVAL_POLICY_EXECUTORS: dict[str, Any] = {
    "approval.list": execute_approval_list,
    "approval.get": execute_approval_get,
    "approval.approve": execute_approval_approve,
    "approval.reject": execute_approval_reject,
    "policy.list": execute_policy_list,
    "policy.always_allow": execute_policy_always_allow,
    "policy.revoke": execute_policy_revoke,
}
