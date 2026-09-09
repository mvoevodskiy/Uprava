from __future__ import annotations

import json
import logging
from typing import Any

import redis.asyncio as redis
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.settings import Settings
from storage.outbox.service import fetch_unpublished, mark_published

logger = logging.getLogger(__name__)


class OutboxDispatcher:
    """Publishes unpublished outbox rows to Redis Streams (M0 in-process stub)."""

    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._redis: redis.Redis | None = None

    async def connect(self) -> None:
        self._redis = redis.from_url(self._settings.redis_url, decode_responses=True)

    async def close(self) -> None:
        if self._redis is not None:
            await self._redis.aclose()
            self._redis = None

    async def dispatch_once(self, session: AsyncSession, limit: int = 100) -> int:
        if self._redis is None:
            raise RuntimeError("OutboxDispatcher not connected")
        events = await fetch_unpublished(session, limit=limit)
        published = 0
        for event in events:
            fields: dict[str, Any] = {
                "event_id": str(event.id),
                "event_type": event.event_type,
                "version": str(event.version),
                "occurred_at": event.occurred_at.isoformat(),
                "correlation_id": str(event.correlation_id) if event.correlation_id else "",
                "causation_id": str(event.causation_id) if event.causation_id else "",
                "actor_type": event.actor_type,
                "actor_id": event.actor_id or "",
                "payload": json.dumps(event.payload),
            }
            await self._redis.xadd(self._settings.outbox_stream, fields)
            mark_published(event)
            published += 1
        if published:
            await session.commit()
            logger.info("Published %s outbox events", published)
        return published
