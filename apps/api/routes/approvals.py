"""Owner Bearer Approvals API — list / get / approve / reject (D-10–D-13)."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.auth import require_owner
from apps.api.schemas import ApprovalOut, ApproveIn, RejectIn
from domain.approvals.service import (
    ApprovalExpiredError,
    ApprovalNotFoundError,
    ConflictError,
    ensure_expiry,
    resolve_approve,
    resolve_reject,
)
from storage.db.models import Approval
from storage.db.session import get_session
from storage.repositories import approvals as approvals_repo

router = APIRouter(prefix="/approvals", tags=["approvals"])


async def _to_out(session: AsyncSession, approval: Approval) -> ApprovalOut:
    ar = await approvals_repo.get_action_request(session, approval.action_request_id)
    if ar is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Action request not found")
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
    )


@router.get("", response_model=list[ApprovalOut])
async def list_approvals(
    status_filter: str | None = Query(default="PENDING", alias="status"),
    session: AsyncSession = Depends(get_session),
    _: str = Depends(require_owner),
    limit: int = Query(default=100, ge=1, le=200),
) -> list[ApprovalOut]:
    """List approvals; runs ensure_expiry before returning (D-11)."""
    stmt = select(Approval).order_by(Approval.created_at).limit(limit)
    if status_filter:
        stmt = stmt.where(Approval.status == status_filter)
    result = await session.execute(stmt)
    rows = list(result.scalars().all())
    out: list[ApprovalOut] = []
    for approval in rows:
        updated = await ensure_expiry(session, approval=approval)
        if status_filter and updated.status != status_filter:
            continue
        out.append(await _to_out(session, updated))
    await session.commit()
    return out


@router.get("/{approval_id}", response_model=ApprovalOut)
async def get_approval(
    approval_id: uuid.UUID,
    session: AsyncSession = Depends(get_session),
    _: str = Depends(require_owner),
) -> ApprovalOut:
    approval = await approvals_repo.get_approval(session, approval_id)
    if approval is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Approval not found")
    approval = await ensure_expiry(session, approval=approval)
    await session.commit()
    return await _to_out(session, approval)


@router.post("/{approval_id}/approve", response_model=ApprovalOut)
async def approve_approval(
    approval_id: uuid.UUID,
    body: ApproveIn,
    session: AsyncSession = Depends(get_session),
    actor_id: str = Depends(require_owner),
) -> ApprovalOut:
    try:
        updated = await resolve_approve(
            session,
            approval_id=approval_id,
            version=body.version,
            actor_id=actor_id,
        )
    except ApprovalNotFoundError as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Approval not found") from exc
    except ApprovalExpiredError as exc:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "Approval has expired and can no longer be approved",
        ) from exc
    except ConflictError as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, str(exc)) from exc
    return await _to_out(session, updated)


@router.post("/{approval_id}/reject", response_model=ApprovalOut)
async def reject_approval(
    approval_id: uuid.UUID,
    body: RejectIn,
    session: AsyncSession = Depends(get_session),
    actor_id: str = Depends(require_owner),
) -> ApprovalOut:
    try:
        updated = await resolve_reject(
            session,
            approval_id=approval_id,
            version=body.version,
            actor_id=actor_id,
            reason=body.reason,
        )
    except ApprovalNotFoundError as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Approval not found") from exc
    except ApprovalExpiredError as exc:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "Approval has expired and can no longer be rejected",
        ) from exc
    except ValueError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from exc
    except ConflictError as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, str(exc)) from exc
    return await _to_out(session, updated)
