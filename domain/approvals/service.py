"""Approval SoT: create / expire / approve / reject with optimistic lock (D-11–D-13, §46)."""

from __future__ import annotations

import logging
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from domain.approvals.states import ApprovalStatus
from domain.policies.matrix import can_owner_resolve
from domain.tasks.state_machine import IllegalTransitionError, TaskStatus, assert_transition
from observability.audit.writer import write_audit
from storage.db.models import Approval, Task
from storage.outbox.service import enqueue_outbox
from storage.repositories import approvals as approvals_repo

logger = logging.getLogger(__name__)


class ConflictError(Exception):
    """Optimistic-lock / already-decided conflict — routes map to HTTP 409."""


class ApprovalNotFoundError(LookupError):
    pass


class ApprovalExpiredError(ConflictError):
    pass


DEFAULT_APPROVAL_TTL = timedelta(hours=24)


# Coding merge Approvals use Core SoT without §22 action_type reuse (D-23 / CODE-04).
CODING_MERGE_ACTION = "coding.merge.execute"


async def create_action_request_with_approval(
    session: AsyncSession,
    *,
    action_type: str,
    actor_id: str,
    actor_type: str = "owner",
    resource: dict[str, Any] | None = None,
    constraints: dict[str, Any] | None = None,
    required_actor_type: str | None = "owner",
    required_actor_id: str | None = None,
    opa_decision: dict[str, Any] | None = None,
    correlation_id: uuid.UUID | None = None,
    task_id: uuid.UUID | None = None,
    expires_at: datetime | None = None,
    ttl: timedelta = DEFAULT_APPROVAL_TTL,
    transition_task: bool = True,
    settings: Any | None = None,
    policy: Any | None = None,
) -> tuple[Any, Approval]:
    """Insert action_request + Approval(PENDING, expires_at, version=1).

    Optional task_id + transition_task=True → Task WAITING_APPROVAL (must already be RUNNING).
    coding.merge.* passes transition_task=False — Task FSM only via task.transition (T-05-SOT).

    After PENDING create (D-03): enqueue channel.approval.notify + best-effort
    in-process messenger card send (fail soft — never rolls back Approval).
    """
    if expires_at is None:
        expires_at = datetime.now(UTC) + ttl

    ar = await approvals_repo.create_action_request(
        session,
        action_type=action_type,
        actor_type=actor_type,
        actor_id=actor_id,
        resource=resource or {},
        constraints=constraints or {},
        opa_decision=opa_decision,
        correlation_id=correlation_id,
        task_id=task_id,
        status="PENDING_APPROVAL",
    )
    approval = await approvals_repo.create_approval(
        session,
        action_request_id=ar.id,
        required_actor_type=required_actor_type,
        required_actor_id=required_actor_id,
        expires_at=expires_at,
    )
    if task_id is not None and transition_task:
        await _transition_task(
            session,
            task_id=task_id,
            target=TaskStatus.WAITING_APPROVAL,
            actor_id=actor_id,
        )
    await write_audit(
        session,
        event_type="approval.created",
        actor_type=actor_type,
        actor_id=actor_id,
        correlation_id=correlation_id,
        resource_type="approval",
        resource_id=str(approval.id),
        payload={
            "action_type": action_type,
            "action_request_id": str(ar.id),
            "expires_at": expires_at.isoformat(),
        },
    )
    await enqueue_outbox(
        session,
        event_type="channel.approval.notify",
        payload={
            "approval_id": str(approval.id),
            "action_type": action_type,
            "version": approval.version,
            "action_request_id": str(ar.id),
        },
        correlation_id=correlation_id,
        actor_type=actor_type,
        actor_id=actor_id,
    )
    await session.flush()
    # Best-effort messenger cards — soft-fail (D-03 / Pitfall 3)
    try:
        from domain.channels import notify as channels_notify

        await channels_notify.notify_approval_created(
            session,
            approval=approval,
            action_type=action_type,
            settings=settings,
            policy=policy,
        )
    except Exception:
        logger.exception(
            "channel.approval.notify soft-fail approval_id=%s",
            approval.id,
        )
    return ar, approval


async def ensure_expiry(session: AsyncSession, *, approval: Approval) -> Approval:
    """If PENDING and past expires_at → EXPIRED (D-11)."""
    if approval.status != ApprovalStatus.PENDING.value:
        return approval
    expires = approval.expires_at
    if expires.tzinfo is None:
        expires = expires.replace(tzinfo=UTC)
    if datetime.now(UTC) <= expires:
        return approval
    updated = await approvals_repo.conditional_expire(
        session,
        approval_id=approval.id,
        expected_version=approval.version,
    )
    if updated is None:
        # Concurrent resolve won — reload
        reloaded = await approvals_repo.get_approval(session, approval.id)
        return reloaded or approval
    await write_audit(
        session,
        event_type="approval.expired",
        actor_type="system",
        resource_type="approval",
        resource_id=str(approval.id),
        payload={"action_request_id": str(approval.action_request_id)},
    )
    await enqueue_outbox(
        session,
        event_type="approval.expired",
        payload={"approval_id": str(approval.id)},
        actor_type="system",
    )
    return updated


async def resolve_approve(
    session: AsyncSession,
    *,
    approval_id: uuid.UUID | str,
    version: int,
    actor_id: str,
    settings: Any | None = None,
) -> Approval:
    """APPROVED + Task RUNNING; stale version → ConflictError."""
    approval = await approvals_repo.get_approval(session, approval_id)
    if approval is None:
        raise ApprovalNotFoundError(approval_id)
    approval = await ensure_expiry(session, approval=approval)
    if approval.status == ApprovalStatus.EXPIRED.value:
        raise ApprovalExpiredError("approval expired")
    if approval.status != ApprovalStatus.PENDING.value:
        raise ConflictError(f"approval already {approval.status}")
    # M1: Owner resolves owner|manager|cfo; None required_actor_type → Owner-resolvable.
    if (
        approval.required_actor_type is not None
        and not can_owner_resolve(approval.required_actor_type)
    ):
        raise ConflictError("actor cannot resolve this approval")

    resolution = {
        "decision": "approved",
        "actor_id": actor_id,
        "at": datetime.now(UTC).isoformat(),
    }
    updated = await approvals_repo.conditional_resolve(
        session,
        approval_id=approval.id,
        expected_version=version,
        new_status=ApprovalStatus.APPROVED.value,
        resolution=resolution,
    )
    if updated is None:
        raise ConflictError("approval version conflict or already decided")

    ar = await approvals_repo.get_action_request(session, updated.action_request_id)
    if ar is not None:
        ar.status = "APPROVED"
        if ar.task_id is not None:
            await _transition_task(
                session,
                task_id=ar.task_id,
                target=TaskStatus.RUNNING,
                actor_id=actor_id,
            )

    await write_audit(
        session,
        event_type="approval.approved",
        actor_type="owner",
        actor_id=actor_id,
        resource_type="approval",
        resource_id=str(updated.id),
        payload=resolution,
    )
    # SPEC-11 / D-13: resolve alert (soft-fail; never rolls back Approval)
    try:
        from domain.channels import notify as channels_notify

        await channels_notify.notify_approval_resolved(
            session,
            approval_id=updated.id,
            decision="approved",
            actor_id=actor_id,
            settings=settings,
        )
    except Exception:
        logger.exception(
            "channel.approval.alert soft-fail approval_id=%s",
            updated.id,
        )
    await session.commit()
    await session.refresh(updated)
    return updated


async def resolve_reject(
    session: AsyncSession,
    *,
    approval_id: uuid.UUID | str,
    version: int,
    actor_id: str,
    reason: str,
    settings: Any | None = None,
) -> Approval:
    """REJECTED + Task FAILED; reason required (D-13)."""
    if not reason or not str(reason).strip():
        raise ValueError("reject reason is required")

    approval = await approvals_repo.get_approval(session, approval_id)
    if approval is None:
        raise ApprovalNotFoundError(approval_id)
    approval = await ensure_expiry(session, approval=approval)
    if approval.status == ApprovalStatus.EXPIRED.value:
        raise ApprovalExpiredError("approval expired")
    if approval.status != ApprovalStatus.PENDING.value:
        raise ConflictError(f"approval already {approval.status}")

    resolution = {
        "decision": "rejected",
        "actor_id": actor_id,
        "reason": str(reason).strip(),
        "at": datetime.now(UTC).isoformat(),
    }
    updated = await approvals_repo.conditional_resolve(
        session,
        approval_id=approval.id,
        expected_version=version,
        new_status=ApprovalStatus.REJECTED.value,
        resolution=resolution,
    )
    if updated is None:
        raise ConflictError("approval version conflict or already decided")

    ar = await approvals_repo.get_action_request(session, updated.action_request_id)
    if ar is not None:
        ar.status = "REJECTED"
        if ar.task_id is not None:
            await _transition_task(
                session,
                task_id=ar.task_id,
                target=TaskStatus.FAILED,
                actor_id=actor_id,
                error_reason=str(reason).strip(),
            )

    await write_audit(
        session,
        event_type="approval.rejected",
        actor_type="owner",
        actor_id=actor_id,
        resource_type="approval",
        resource_id=str(updated.id),
        payload=resolution,
    )
    try:
        from domain.channels import notify as channels_notify

        await channels_notify.notify_approval_resolved(
            session,
            approval_id=updated.id,
            decision="rejected",
            actor_id=actor_id,
            settings=settings,
        )
    except Exception:
        logger.exception(
            "channel.approval.alert soft-fail approval_id=%s",
            updated.id,
        )
    await session.commit()
    await session.refresh(updated)
    return updated


async def _transition_task(
    session: AsyncSession,
    *,
    task_id: uuid.UUID,
    target: TaskStatus,
    actor_id: str,
    error_reason: str | None = None,
) -> Task:
    """Mirror Task FSM without nested commit (Approval SoT owns the transaction)."""
    task = await session.get(Task, task_id)
    if task is None:
        raise ApprovalNotFoundError(f"task not found: {task_id}")
    current = TaskStatus(task.status)
    try:
        assert_transition(current, target)
    except IllegalTransitionError as exc:
        raise ConflictError(str(exc)) from exc
    task.status = target.value
    payload: dict[str, Any] = {"from": current.value, "to": target.value}
    if error_reason is not None:
        payload["reason"] = error_reason
    await write_audit(
        session,
        event_type="task.transitioned",
        actor_type="owner",
        actor_id=actor_id,
        correlation_id=task.correlation_id,
        resource_type="task",
        resource_id=str(task.id),
        payload=payload,
    )
    await enqueue_outbox(
        session,
        event_type="task.transitioned",
        payload={"task_id": str(task.id), "from": current.value, "to": target.value},
        correlation_id=task.correlation_id,
        actor_type="owner",
        actor_id=actor_id,
    )
    return task
