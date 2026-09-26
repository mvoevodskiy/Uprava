"""Proposal domain service — create / list / get / execute (D-22 / D-26).

Execute always goes through Approval create + Owner resolve (scale never auto).
"""

from __future__ import annotations

import hashlib
import json
import uuid
from dataclasses import dataclass
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from domain.approvals.service import create_action_request_with_approval
from domain.initiatives.enums import COMMERCIAL_TYPES
from domain.proposals.models import Proposal, ProposalStatus, ProposalType
from observability.audit.writer import write_audit
from storage.db.models import Initiative, Project

PROPOSAL_ACTION_TYPE = "proposal.execute"
SOFT_HOLD_STATUS = "soft_hold"
ACTIVE_STATUS = "active"
CLOSED_STATUS = "closed"
PAUSED_STATUS = "paused"

_VALID_TYPES = frozenset(t.value for t in ProposalType)


class ValidationError(ValueError):
    """Domain validation failure — routes map to HTTP 422."""


class NotFoundError(LookupError):
    """Missing entity — routes map to HTTP 404."""


class ConflictError(Exception):
    """Conflict — routes map to HTTP 409."""


@dataclass(frozen=True)
class CreateProposalResult:
    """Outcome of create_proposal — always Approval-gated for execute path."""

    proposal: Proposal
    approval_id: uuid.UUID
    requires_approval: bool = True


def _canonical_payload_hash(payload: dict[str, Any]) -> str:
    """Immutable SHA-256 of structured proposal payload (D-07)."""
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _proposal_dict(proposal: Proposal) -> dict[str, Any]:
    state = proposal.__dict__
    created = state.get("created_at")
    updated = state.get("updated_at")
    created_s = created.isoformat() if created is not None else None
    updated_s = updated.isoformat() if updated is not None else None
    approval_id = state.get("approval_id")
    payload = state.get("payload") or {}
    return {
        "id": str(state.get("id") or proposal.id),
        "initiative_id": str(state.get("initiative_id") or proposal.initiative_id),
        "proposal_type": state.get("proposal_type") or proposal.proposal_type,
        "status": state.get("status") or proposal.status,
        "payload": dict(payload),
        "payload_hash": state.get("payload_hash"),
        "approval_id": str(approval_id) if approval_id else None,
        "created_at": created_s,
        "updated_at": updated_s,
    }


async def create_proposal(
    session: AsyncSession,
    *,
    initiative_id: uuid.UUID | str,
    proposal_type: str,
    payload: dict[str, Any] | None = None,
    actor_id: str = "system",
    actor_type: str = "system",
    settings: Any | None = None,
    policy: Any | None = None,
) -> CreateProposalResult:
    """Create Proposal + PENDING Approval. Scale/pivot/close/pause all Approval-gated."""
    ptype = str(proposal_type or "").strip().lower()
    if ptype not in _VALID_TYPES:
        raise ValidationError(
            f"proposal_type must be one of: {', '.join(sorted(_VALID_TYPES))}"
        )
    iid = uuid.UUID(str(initiative_id))
    initiative = await session.get(Initiative, iid)
    if initiative is None:
        raise NotFoundError(f"initiative not found: {iid}")

    body = dict(payload or {})
    body.setdefault("proposal_type", ptype)
    body.setdefault("initiative_id", str(iid))
    body.setdefault("initiative_type", initiative.initiative_type)
    p_hash = _canonical_payload_hash(body)

    proposal = Proposal(
        initiative_id=iid,
        proposal_type=ptype,
        status=ProposalStatus.PENDING_APPROVAL.value,
        payload=body,
        payload_hash=p_hash,
    )
    session.add(proposal)
    await session.flush()

    _ar, approval = await create_action_request_with_approval(
        session,
        action_type=PROPOSAL_ACTION_TYPE,
        actor_id=actor_id,
        actor_type=actor_type,
        resource={
            "proposal_id": str(proposal.id),
            "initiative_id": str(iid),
            "proposal_type": ptype,
            "payload_hash": p_hash,
        },
        constraints={
            "proposal_type": ptype,
            "payload": body,
            "payload_hash": p_hash,
        },
        required_actor_type="owner",
        transition_task=False,
        settings=settings,
        policy=policy,
    )
    proposal.approval_id = approval.id
    await session.flush()
    await session.refresh(proposal)
    await write_audit(
        session,
        event_type="proposal.created",
        actor_type=actor_type,
        actor_id=actor_id,
        resource_type="proposal",
        resource_id=str(proposal.id),
        payload={
            "proposal_type": ptype,
            "initiative_id": str(iid),
            "approval_id": str(approval.id),
            "payload_hash": p_hash,
        },
    )
    return CreateProposalResult(proposal=proposal, approval_id=approval.id)


async def list_proposals(
    session: AsyncSession,
    *,
    status: str | None = None,
    proposal_type: str | None = None,
    initiative_id: uuid.UUID | str | None = None,
    limit: int = 100,
) -> list[Proposal]:
    """List proposals newest-first (Finance deep-link D-26)."""
    lim = max(1, min(int(limit or 100), 200))
    stmt = select(Proposal).order_by(Proposal.created_at.desc()).limit(lim)
    if status:
        stmt = stmt.where(Proposal.status == str(status).strip())
    if proposal_type:
        stmt = stmt.where(Proposal.proposal_type == str(proposal_type).strip().lower())
    if initiative_id is not None:
        stmt = stmt.where(Proposal.initiative_id == uuid.UUID(str(initiative_id)))
    result = await session.execute(stmt)
    return list(result.scalars().all())


async def get_proposal(
    session: AsyncSession, proposal_id: uuid.UUID | str
) -> Proposal | None:
    return await session.get(Proposal, uuid.UUID(str(proposal_id)))


async def find_open_stop_loss_proposal(
    session: AsyncSession,
) -> Proposal | None:
    """Idempotency: one pause/close with still-PENDING Approval at a time."""
    from domain.approvals.states import ApprovalStatus
    from storage.db.models import Approval

    stmt = (
        select(Proposal)
        .join(Approval, Approval.id == Proposal.approval_id)
        .where(
            Proposal.proposal_type.in_(
                [ProposalType.PAUSE.value, ProposalType.CLOSE.value]
            ),
            Proposal.status == ProposalStatus.PENDING_APPROVAL.value,
            Approval.status == ApprovalStatus.PENDING.value,
        )
        .order_by(Proposal.created_at.desc())
        .limit(1)
    )
    result = await session.execute(stmt)
    return result.scalar_one_or_none()


async def soft_hold_commercial_portfolio(session: AsyncSession) -> int:
    """Mark active commercial Initiatives + Projects as soft_hold pending Approval."""
    result = await session.execute(
        select(Initiative).where(
            Initiative.initiative_type.in_(COMMERCIAL_TYPES),
            Initiative.status == ACTIVE_STATUS,
        )
    )
    count = 0
    for initiative in result.scalars().all():
        initiative.status = SOFT_HOLD_STATUS
        count += 1
        projects = await session.execute(
            select(Project).where(
                Project.initiative_id == initiative.id,
                Project.status == ACTIVE_STATUS,
            )
        )
        for project in projects.scalars().all():
            project.status = SOFT_HOLD_STATUS
    await session.flush()
    return count


async def execute_proposal(
    session: AsyncSession,
    *,
    proposal_id: uuid.UUID | str,
    actor_id: str,
    approved_approval_id: uuid.UUID | str | None = None,
) -> Proposal:
    """Apply approved proposal side effects (pause/close/pivot/scale).

    Requires matching APPROVED approval (scale always gated — never auto).
    """
    from domain.approvals.states import ApprovalStatus
    from storage.repositories import approvals as approvals_repo

    proposal = await get_proposal(session, proposal_id)
    if proposal is None:
        raise NotFoundError(f"proposal not found: {proposal_id}")
    if proposal.status == ProposalStatus.EXECUTED.value:
        return proposal
    if proposal.status == ProposalStatus.REJECTED.value:
        raise ConflictError("proposal rejected")
    if proposal.status == ProposalStatus.CANCELLED.value:
        raise ConflictError("proposal cancelled")

    aid = approved_approval_id or proposal.approval_id
    if aid is None:
        raise ConflictError("proposal has no approval_id")
    approval = await approvals_repo.get_approval(session, uuid.UUID(str(aid)))
    if approval is None:
        raise NotFoundError(f"approval not found: {aid}")
    if approval.status != ApprovalStatus.APPROVED.value:
        raise ConflictError("proposal execute requires APPROVED approval")
    if proposal.approval_id and approval.id != proposal.approval_id:
        raise ConflictError("approved_approval_id does not match proposal")

    initiative = await session.get(Initiative, proposal.initiative_id)
    if initiative is None:
        raise NotFoundError(f"initiative not found: {proposal.initiative_id}")

    ptype = proposal.proposal_type
    if ptype == ProposalType.PAUSE.value:
        initiative.status = PAUSED_STATUS
        await _set_projects_status(session, initiative.id, PAUSED_STATUS)
        # Clear hard-block only when Owner explicitly approved pause path with clear flag
        if bool((proposal.payload or {}).get("clear_hard_block")):
            _clear_hard_block()
    elif ptype == ProposalType.CLOSE.value:
        initiative.status = CLOSED_STATUS
        await _set_projects_status(session, initiative.id, CLOSED_STATUS)
        if bool((proposal.payload or {}).get("clear_hard_block", True)):
            _clear_hard_block()
    elif ptype == ProposalType.PIVOT.value:
        # Pivot: release soft-hold back to active; payload may carry new thesis
        initiative.status = ACTIVE_STATUS
        await _set_projects_status(session, initiative.id, ACTIVE_STATUS)
        if bool((proposal.payload or {}).get("clear_hard_block")):
            _clear_hard_block()
    elif ptype == ProposalType.SCALE.value:
        # Scale never auto — already Approval-gated before this execute path
        initiative.status = ACTIVE_STATUS
        await _set_projects_status(session, initiative.id, ACTIVE_STATUS)
        if bool((proposal.payload or {}).get("clear_hard_block")):
            _clear_hard_block()
    else:
        raise ValidationError(f"unsupported proposal_type: {ptype}")

    proposal.status = ProposalStatus.EXECUTED.value
    await session.flush()
    await session.refresh(proposal)
    await write_audit(
        session,
        event_type="proposal.executed",
        actor_type="owner",
        actor_id=actor_id,
        resource_type="proposal",
        resource_id=str(proposal.id),
        payload={
            "proposal_type": ptype,
            "initiative_id": str(proposal.initiative_id),
            "approval_id": str(approval.id),
        },
    )
    return proposal


def _clear_hard_block() -> None:
    """Clear Settings.commercial_external_spend_blocked after Owner Approval only."""
    from apps.api.settings import get_settings
    from domain.economics.stop_loss import set_commercial_hard_block

    settings = get_settings()
    set_commercial_hard_block(settings, False)


async def clear_hard_block_after_approval(
    session: AsyncSession,
    *,
    actor_id: str,
    approval_id: uuid.UUID | str | None = None,
) -> dict[str, Any]:
    """Owner override: clear hard-block (SPEC-14). Requires APPROVED approval when given."""
    from domain.approvals.states import ApprovalStatus
    from storage.repositories import approvals as approvals_repo

    if approval_id is not None:
        approval = await approvals_repo.get_approval(session, uuid.UUID(str(approval_id)))
        if approval is None:
            raise NotFoundError(f"approval not found: {approval_id}")
        if approval.status != ApprovalStatus.APPROVED.value:
            raise ConflictError("clear hard-block requires APPROVED approval")

    _clear_hard_block()
    # Release soft_hold commercial initiatives back to active when override clears block
    result = await session.execute(
        select(Initiative).where(
            Initiative.initiative_type.in_(COMMERCIAL_TYPES),
            Initiative.status == SOFT_HOLD_STATUS,
        )
    )
    released = 0
    for initiative in result.scalars().all():
        initiative.status = ACTIVE_STATUS
        released += 1
        await _set_projects_status(session, initiative.id, ACTIVE_STATUS)
    await session.flush()
    await write_audit(
        session,
        event_type="stop_loss.cleared",
        actor_type="owner",
        actor_id=actor_id,
        resource_type="settings",
        resource_id="commercial_external_spend_blocked",
        payload={
            "approval_id": str(approval_id) if approval_id else None,
            "initiatives_released": released,
        },
    )
    return {
        "commercial_external_spend_blocked": False,
        "initiatives_released": released,
    }


async def _set_projects_status(
    session: AsyncSession, initiative_id: uuid.UUID, status: str
) -> None:
    result = await session.execute(
        select(Project).where(Project.initiative_id == initiative_id)
    )
    for project in result.scalars().all():
        if project.status in {ACTIVE_STATUS, SOFT_HOLD_STATUS, PAUSED_STATUS}:
            project.status = status


def proposal_to_dict(proposal: Proposal) -> dict[str, Any]:
    return _proposal_dict(proposal)
