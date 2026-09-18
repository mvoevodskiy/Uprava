"""PEP entry: POST /actions/request (PLT-02).

M1 PEP surface = this route only for §22 action_types.
Existing M0 CRUD (POST /agents|/projects|/tasks|…) remains Owner Bearer
control-plane admin WITHOUT OPA until Phase 4 Tool Gateway (Open Q1 RESOLVED).
Health/version/read GETs are non-protected (D-09) — never call OPA.
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.auth import require_owner
from apps.api.deps import get_policy_service
from apps.api.schemas import ActionRequestIn, ActionRequestOut
from domain.approvals.service import create_action_request_with_approval
from governance.policy_service import PolicyService
from observability.audit.writer import write_audit
from storage.db.session import get_session
from storage.outbox.service import enqueue_outbox
from storage.repositories import policies as policies_repo

router = APIRouter(tags=["actions"])


def _decision_payload(decision: Any) -> dict[str, Any]:
    return {
        "allow": decision.allow,
        "approval_required": decision.approval_required,
        "constraints": decision.constraints,
        "error": decision.error,
    }


@router.post("/actions/request", response_model=ActionRequestOut)
async def post_action_request(
    body: ActionRequestIn,
    response: Response,
    session: AsyncSession = Depends(get_session),
    actor_id: str = Depends(require_owner),
    policy: PolicyService = Depends(get_policy_service),
) -> ActionRequestOut:
    """Evaluate PolicyService then mutate only on allow / approval_required (T-02-01)."""
    decision = await policy.evaluate(
        actor_id=actor_id,
        action_type=body.action_type,
        resource=body.resource,
        environment=body.environment,
        path="/actions/request",
    )
    opa_doc = _decision_payload(decision)

    # Fail-closed: OPA down / undefined / hard_kill → 403 + audit (D-03)
    if decision.error is not None:
        event_type = (
            "opa.unavailable" if decision.error == "opa_unavailable" else "opa.deny"
        )
        await write_audit(
            session,
            event_type=event_type,
            actor_type="owner",
            actor_id=actor_id,
            resource_type="action",
            resource_id=body.action_type,
            payload={"action_type": body.action_type, "decision": opa_doc},
        )
        if decision.error == "opa_unavailable":
            await enqueue_outbox(
                session,
                event_type="opa.unavailable",
                payload={"action_type": body.action_type, "error": decision.error},
                actor_type="owner",
                actor_id=actor_id,
            )
        await session.commit()
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            detail={
                "decision": "deny",
                "code": decision.error,
                "message": f"action denied ({decision.error})",
            },
        )

    # Human gate — create Approval before any side-effect mutate (D-10)
    if decision.approval_required:
        matrix = await policies_repo.get_matrix_row(session, body.action_type)
        required_actor_type = (
            matrix.required_actor_type if matrix is not None else "owner"
        )
        _ar, approval = await create_action_request_with_approval(
            session,
            action_type=body.action_type,
            actor_id=actor_id,
            actor_type="owner",
            resource=body.resource,
            constraints=decision.constraints or {},
            required_actor_type=required_actor_type or "owner",
            opa_decision=opa_doc,
            task_id=body.task_id,
        )
        # Rego maps approval_required → allow=true; mock may use allow=false.
        # Audit as opa.allow when gated (human gate continues); else opa.deny.
        await write_audit(
            session,
            event_type="opa.allow" if decision.allow else "opa.deny",
            actor_type="owner",
            actor_id=actor_id,
            resource_type="approval",
            resource_id=str(approval.id),
            payload={
                "action_type": body.action_type,
                "decision": opa_doc,
                "outcome": "approval_required",
            },
        )
        await session.commit()
        response.status_code = status.HTTP_202_ACCEPTED
        return ActionRequestOut(
            decision="approval_required",
            approval_id=approval.id,
            constraints=decision.constraints or {},
        )

    if decision.allow:
        await write_audit(
            session,
            event_type="opa.allow",
            actor_type="owner",
            actor_id=actor_id,
            resource_type="action",
            resource_id=body.action_type,
            payload={"action_type": body.action_type, "decision": opa_doc},
        )
        await session.commit()
        response.status_code = status.HTTP_200_OK
        return ActionRequestOut(
            decision="allow",
            constraints=decision.constraints or {},
        )

    await write_audit(
        session,
        event_type="opa.deny",
        actor_type="owner",
        actor_id=actor_id,
        resource_type="action",
        resource_id=body.action_type,
        payload={"action_type": body.action_type, "decision": opa_doc},
    )
    await session.commit()
    raise HTTPException(
        status.HTTP_403_FORBIDDEN,
        detail={
            "decision": "deny",
            "code": "denied",
            "message": "action denied by policy",
        },
    )
