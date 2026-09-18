"""Repository for core.approvals + governance.action_requests (optimistic lock §46)."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from domain.approvals.states import ApprovalStatus
from storage.db.models import ActionRequest, Approval


async def get_approval(session: AsyncSession, approval_id: uuid.UUID | str) -> Approval | None:
    aid = uuid.UUID(str(approval_id))
    return await session.get(Approval, aid)


async def get_action_request(
    session: AsyncSession, action_request_id: uuid.UUID | str
) -> ActionRequest | None:
    return await session.get(ActionRequest, uuid.UUID(str(action_request_id)))


async def create_action_request(
    session: AsyncSession,
    *,
    action_type: str,
    actor_type: str | None,
    actor_id: str | None,
    resource: dict[str, Any],
    constraints: dict[str, Any],
    opa_decision: dict[str, Any] | None = None,
    correlation_id: uuid.UUID | None = None,
    task_id: uuid.UUID | None = None,
    status: str = "PENDING",
) -> ActionRequest:
    ar = ActionRequest(
        action_type=action_type,
        status=status,
        actor_type=actor_type,
        actor_id=actor_id,
        resource=resource,
        constraints=constraints,
        opa_decision=opa_decision,
        correlation_id=correlation_id,
        task_id=task_id,
    )
    session.add(ar)
    await session.flush()
    return ar


async def create_approval(
    session: AsyncSession,
    *,
    action_request_id: uuid.UUID,
    required_actor_type: str | None,
    required_actor_id: str | None,
    expires_at: datetime,
    status: str = ApprovalStatus.PENDING.value,
    version: int = 1,
) -> Approval:
    approval = Approval(
        action_request_id=action_request_id,
        status=status,
        required_actor_type=required_actor_type,
        required_actor_id=required_actor_id,
        expires_at=expires_at,
        version=version,
    )
    session.add(approval)
    await session.flush()
    return approval


async def conditional_resolve(
    session: AsyncSession,
    *,
    approval_id: uuid.UUID | str,
    expected_version: int,
    new_status: str,
    resolution: dict[str, Any],
) -> Approval | None:
    """UPDATE … WHERE version=:v AND status='PENDING'. Returns None on conflict (0 rows)."""
    aid = uuid.UUID(str(approval_id))
    result = await session.execute(
        update(Approval)
        .where(
            Approval.id == aid,
            Approval.version == expected_version,
            Approval.status == ApprovalStatus.PENDING.value,
        )
        .values(
            status=new_status,
            resolution=resolution,
            version=Approval.version + 1,
        )
        .returning(Approval)
    )
    row = result.scalar_one_or_none()
    if row is None:
        return None
    await session.flush()
    return row


async def conditional_expire(
    session: AsyncSession,
    *,
    approval_id: uuid.UUID | str,
    expected_version: int,
) -> Approval | None:
    """Mark PENDING → EXPIRED with version bump; 0 rows if already decided."""
    aid = uuid.UUID(str(approval_id))
    result = await session.execute(
        update(Approval)
        .where(
            Approval.id == aid,
            Approval.version == expected_version,
            Approval.status == ApprovalStatus.PENDING.value,
        )
        .values(
            status=ApprovalStatus.EXPIRED.value,
            version=Approval.version + 1,
            resolution={"reason": "expired"},
        )
        .returning(Approval)
    )
    row = result.scalar_one_or_none()
    if row is None:
        return None
    await session.flush()
    return row


async def list_pending(session: AsyncSession, *, limit: int = 100) -> list[Approval]:
    result = await session.execute(
        select(Approval)
        .where(Approval.status == ApprovalStatus.PENDING.value)
        .order_by(Approval.created_at)
        .limit(limit)
    )
    return list(result.scalars().all())
