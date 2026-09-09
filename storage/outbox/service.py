from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from storage.db.models import OutboxEvent


async def enqueue_outbox(
    session: AsyncSession,
    *,
    event_type: str,
    payload: dict[str, Any],
    correlation_id: uuid.UUID | None = None,
    causation_id: uuid.UUID | None = None,
    actor_type: str = "system",
    actor_id: str | None = None,
) -> OutboxEvent:
    event = OutboxEvent(
        event_type=event_type,
        payload=payload,
        correlation_id=correlation_id,
        causation_id=causation_id,
        actor_type=actor_type,
        actor_id=actor_id,
    )
    session.add(event)
    await session.flush()
    return event


async def fetch_unpublished(session: AsyncSession, limit: int = 100) -> list[OutboxEvent]:
    result = await session.execute(
        select(OutboxEvent)
        .where(OutboxEvent.published_at.is_(None))
        .order_by(OutboxEvent.created_at)
        .limit(limit)
    )
    return list(result.scalars().all())


def mark_published(event: OutboxEvent) -> None:
    event.published_at = datetime.now(UTC)
