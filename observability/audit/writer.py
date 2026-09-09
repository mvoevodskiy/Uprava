from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from storage.db.models import AuditEvent


async def write_audit(
    session: AsyncSession,
    *,
    event_type: str,
    payload: dict[str, Any] | None = None,
    actor_type: str = "system",
    actor_id: str | None = None,
    correlation_id: uuid.UUID | None = None,
    resource_type: str | None = None,
    resource_id: str | None = None,
) -> AuditEvent:
    event = AuditEvent(
        event_type=event_type,
        payload=payload or {},
        actor_type=actor_type,
        actor_id=actor_id,
        correlation_id=correlation_id,
        resource_type=resource_type,
        resource_id=resource_id,
    )
    session.add(event)
    await session.flush()
    return event
