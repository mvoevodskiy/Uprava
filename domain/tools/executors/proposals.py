"""Gateway executors for proposal.list / get / create / apply|execute (D-22/D-26).

scale|pivot|close|pause always Approval-gated on create; apply after Owner approve.
"""

from __future__ import annotations

from typing import Any

from domain.proposals import service as proposals_svc
from domain.proposals.models import ProposalStatus
from domain.tools.executors._errors import map_exc, not_found, require_uuid, validation_error
from domain.tools.responses import GatewayResult, approval_required, ok


async def execute_proposal_list(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "proposal.list"
    limit = int(payload.get("limit") or 100)
    try:
        rows = await proposals_svc.list_proposals(
            ctx.session,
            status=payload.get("status"),
            proposal_type=payload.get("proposal_type"),
            initiative_id=payload.get("initiative_id"),
            limit=limit,
        )
        items = [proposals_svc.proposal_to_dict(p) for p in rows]
        result_body = {"items": items}
        await ctx.session.commit()
        return ok(tool_id, result_body)
    except Exception as exc:
        mapped = map_exc(tool_id, exc)
        if mapped is not None:
            return mapped
        raise


async def execute_proposal_get(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "proposal.get"
    proposal_id, err = require_uuid(tool_id, payload.get("proposal_id"), field="proposal_id")
    if err:
        return err
    try:
        proposal = await proposals_svc.get_proposal(ctx.session, proposal_id)
        if proposal is None:
            return not_found(tool_id, "Proposal not found")
        body = proposals_svc.proposal_to_dict(proposal)
        await ctx.session.commit()
        return ok(tool_id, body)
    except Exception as exc:
        mapped = map_exc(tool_id, exc)
        if mapped is not None:
            return mapped
        raise


async def execute_proposal_create(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    """Create scale|pivot|close|pause Proposal → always approval_required (D-21/D-22)."""
    tool_id = "proposal.create"
    initiative_id, err = require_uuid(
        tool_id, payload.get("initiative_id"), field="initiative_id"
    )
    if err:
        return err
    ptype = payload.get("proposal_type") or payload.get("type")
    if not ptype or not str(ptype).strip():
        return validation_error(tool_id, "proposal_type is required")
    body = payload.get("payload")
    if body is None:
        body = {
            k: v
            for k, v in payload.items()
            if k
            not in {
                "initiative_id",
                "proposal_type",
                "type",
                "payload",
                "approved_approval_id",
            }
        }
    try:
        created = await proposals_svc.create_proposal(
            ctx.session,
            initiative_id=initiative_id,
            proposal_type=str(ptype),
            payload=dict(body or {}),
            actor_id=getattr(ctx.subject, "id", "owner"),
            actor_type=getattr(ctx.subject, "type", "owner"),
            settings=ctx.settings,
            policy=getattr(ctx, "policy", None),
        )
        result = proposals_svc.proposal_to_dict(created.proposal)
        result["requires_approval"] = True
        approval_id = created.approval_id
        await ctx.session.commit()
        return approval_required(
            tool_id,
            approval_id,
            constraints={"proposal_id": str(created.proposal.id)},
            decision={"result": result},
        )
    except Exception as exc:
        mapped = map_exc(tool_id, exc)
        if mapped is not None:
            return mapped
        raise


async def execute_proposal_apply(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    """Apply approved proposal side effects (alias: proposal.execute)."""
    tool_id = "proposal.apply"
    proposal_id, err = require_uuid(tool_id, payload.get("proposal_id"), field="proposal_id")
    if err:
        return err
    approved_raw = payload.get("approved_approval_id")
    approved_id = None
    if approved_raw is not None and str(approved_raw).strip():
        approved_id, aerr = require_uuid(
            tool_id, approved_raw, field="approved_approval_id"
        )
        if aerr:
            return aerr
    try:
        proposal = await proposals_svc.get_proposal(ctx.session, proposal_id)
        if proposal is None:
            return not_found(tool_id, "Proposal not found")
        # Mark approved if Approval already APPROVED but proposal still pending
        if proposal.status == ProposalStatus.PENDING_APPROVAL.value:
            proposal.status = ProposalStatus.APPROVED.value
            await ctx.session.flush()
        updated = await proposals_svc.execute_proposal(
            ctx.session,
            proposal_id=proposal_id,
            actor_id=getattr(ctx.subject, "id", "owner"),
            approved_approval_id=approved_id,
        )
        body = proposals_svc.proposal_to_dict(updated)
        await ctx.session.commit()
        return ok(tool_id, body)
    except Exception as exc:
        mapped = map_exc(tool_id, exc)
        if mapped is not None:
            return mapped
        raise


async def execute_proposal_execute(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    """Alias of proposal.apply for Finance / Gateway callers."""
    # Preserve tool_id in response as proposal.execute
    result = await execute_proposal_apply(ctx, payload)
    if result.tool_id == "proposal.apply":
        result.tool_id = "proposal.execute"
    return result


PROPOSAL_EXECUTORS = {
    "proposal.list": execute_proposal_list,
    "proposal.get": execute_proposal_get,
    "proposal.create": execute_proposal_create,
    "proposal.apply": execute_proposal_apply,
    "proposal.execute": execute_proposal_execute,
}
