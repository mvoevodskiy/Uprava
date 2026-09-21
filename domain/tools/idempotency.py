"""Postgres Gateway idempotency store (D-27..D-30) + retention cleanup (D-28)."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from domain.tools.identity import GatewaySubject
from storage.db.models import GatewayIdempotency


class IdempotencyInProgressError(Exception):
    """Concurrent same key still in_progress (D-29) → HTTP 409."""


class IdempotencyConflictError(Exception):
    """Same key completed with a different request_hash."""


@dataclass(frozen=True, slots=True)
class IdempotencySlot:
    """Outcome of begin(): either a fresh write slot or a completed replay."""

    replay: bool
    result: dict[str, Any] | None = None


async def begin(
    session: AsyncSession,
    *,
    key: str,
    request_hash: str,
    subject: GatewaySubject,
) -> IdempotencySlot:
    """Claim write slot: insert in_progress; replay completed; 409 if in_progress.

    UNIQUE(idempotency_key) — second concurrent insert races to IntegrityError,
    then re-reads row status (D-29 / T-04-02).
    """
    existing = await session.scalar(
        select(GatewayIdempotency).where(GatewayIdempotency.idempotency_key == key)
    )
    if existing is not None:
        return _slot_from_row(existing, request_hash)

    row = GatewayIdempotency(
        idempotency_key=key,
        request_hash=request_hash,
        status="in_progress",
        result=None,
        subject_type=subject.type,
        subject_id=subject.id,
    )
    try:
        async with session.begin_nested():
            session.add(row)
            await session.flush()
    except IntegrityError:
        # Concurrent insert won UNIQUE(idempotency_key) — re-read status (D-29).
        raced = await session.scalar(
            select(GatewayIdempotency).where(GatewayIdempotency.idempotency_key == key)
        )
        if raced is None:
            raise
        return _slot_from_row(raced, request_hash)

    return IdempotencySlot(replay=False)


def _slot_from_row(row: GatewayIdempotency, request_hash: str) -> IdempotencySlot:
    if row.status == "in_progress":
        raise IdempotencyInProgressError(row.idempotency_key)
    if row.status == "completed":
        if row.request_hash != request_hash:
            raise IdempotencyConflictError(
                f"idempotency key reuse with different request_hash"
            )
        return IdempotencySlot(
            replay=True,
            result=dict(row.result) if isinstance(row.result, dict) else {},
        )
    # failed — allow reclaim by treating as conflict for now
    raise IdempotencyConflictError(f"idempotency key in status={row.status}")


async def complete(
    session: AsyncSession,
    *,
    key: str,
    result: dict[str, Any],
) -> None:
    """Mark write slot completed and persist unified result JSON (D-27)."""
    row = await session.scalar(
        select(GatewayIdempotency).where(GatewayIdempotency.idempotency_key == key)
    )
    if row is None:
        raise LookupError(f"idempotency key not found: {key}")
    row.status = "completed"
    row.result = result
    await session.flush()


async def purge_expired_idempotency(
    session: AsyncSession,
    *,
    retention_days: int,
) -> int:
    """Delete gateway_idempotency rows older than retention (D-28).

    Callable for lifespan / Owner ops — not documentation-only.
    """
    if retention_days < 1:
        raise ValueError("retention_days must be >= 1")
    cutoff = datetime.now(UTC) - timedelta(days=retention_days)
    result = await session.execute(
        delete(GatewayIdempotency).where(GatewayIdempotency.created_at < cutoff)
    )
    await session.flush()
    return int(result.rowcount or 0)
