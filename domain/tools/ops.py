"""Owner/ops helpers for Gateway retention (D-28) — callable, not docs-only."""

from __future__ import annotations

import logging

from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.settings import Settings
from domain.tools.idempotency import purge_expired_idempotency

logger = logging.getLogger(__name__)


async def run_idempotency_retention_cleanup(
    session: AsyncSession,
    settings: Settings,
) -> int:
    """Purge expired gateway_idempotency rows using Settings retention days."""
    deleted = await purge_expired_idempotency(
        session,
        retention_days=settings.gateway_idempotency_retention_days,
    )
    logger.info(
        "gateway idempotency retention cleanup deleted=%s retention_days=%s",
        deleted,
        settings.gateway_idempotency_retention_days,
    )
    return deleted
