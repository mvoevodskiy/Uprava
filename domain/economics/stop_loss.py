"""Commercial stop-loss detector — write hooks + Core lifespan tick (D-20/D-21 / Q3).

On Ratio > threshold or spend > hard budget: hard-block Settings flag + OPA kill_flags,
soft-hold commercial Initiatives, create pause Proposal + PENDING Approval.
Scale is never auto — always Approval-gated via Proposal domain.
"""

from __future__ import annotations

import asyncio
import logging
import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from domain.initiatives.enums import COMMERCIAL_TYPES
from domain.initiatives.service import commercial_ai_cost_aggregate
from storage.db.models import Initiative

logger = logging.getLogger(__name__)

STOP_LOSS_TICK_POLL_SECONDS = 60
STOP_LOSS_ACTION = "proposal.execute"


def _hard_budget_minor(settings: Any) -> int | None:
    """None / 0 → hard-budget check disabled."""
    raw = getattr(settings, "commercial_hard_budget_minor", None)
    if raw is None:
        return None
    try:
        value = int(raw)
    except (TypeError, ValueError):
        return None
    return value if value > 0 else None


def _is_breached(aggregate: dict[str, Any], settings: Any) -> tuple[bool, str | None]:
    """Return (breached, reason)."""
    if aggregate.get("breach"):
        return True, "ratio_above_threshold"
    hard = _hard_budget_minor(settings)
    if hard is not None:
        spend = int(aggregate.get("total_minor") or aggregate.get("ai_cost") or 0)
        if spend > hard:
            return True, "spend_above_hard_budget"
    return False, None


async def evaluate_commercial_stop_loss(
    session: AsyncSession,
    *,
    settings: Any | None = None,
    force: bool = False,
    initiative_id: Any | None = None,
) -> dict[str, Any]:
    """Evaluate Ratio/budget breach; flip hard-block + Proposal on trip (D-20/D-21).

    Idempotent while already blocked with an open pause/close Proposal.
    Optional ``initiative_id`` attaches the pause Proposal to the triggering initiative.
    """
    from apps.api.settings import get_settings
    from domain.proposals.service import (
        SOFT_HOLD_STATUS,
        create_proposal,
        find_open_stop_loss_proposal,
        soft_hold_commercial_portfolio,
    )

    cfg = settings or get_settings()
    aggregate = await commercial_ai_cost_aggregate(session)
    breached, reason = _is_breached(aggregate, cfg)

    already_blocked = bool(getattr(cfg, "commercial_external_spend_blocked", False))
    result: dict[str, Any] = {
        "breached": breached,
        "reason": reason,
        "already_blocked": already_blocked,
        "commercial_external_spend_blocked": already_blocked,
        "ratio": aggregate.get("ratio"),
        "threshold_bps": aggregate.get("threshold_bps"),
        "total_minor": aggregate.get("total_minor"),
        "revenue_minor": aggregate.get("revenue_minor"),
        "proposal_id": None,
        "approval_id": None,
        "soft_held": 0,
    }

    if not breached and not force:
        return result

    if already_blocked and not force:
        open_prop = await find_open_stop_loss_proposal(session)
        if open_prop is not None:
            result["proposal_id"] = str(open_prop.id)
            result["approval_id"] = (
                str(open_prop.approval_id) if open_prop.approval_id else None
            )
            result["commercial_external_spend_blocked"] = True
            return result

    # Flip hard-block (Q3: Settings + OPA kill_flags via kill_flags_from_settings)
    cfg.commercial_external_spend_blocked = True
    result["commercial_external_spend_blocked"] = True

    soft_held = await soft_hold_commercial_portfolio(session)
    result["soft_held"] = soft_held

    open_prop = await find_open_stop_loss_proposal(session)
    if open_prop is not None:
        # Reuse only when it already targets the requested initiative (or none requested)
        if initiative_id is None or str(open_prop.initiative_id) == str(initiative_id):
            result["proposal_id"] = str(open_prop.id)
            result["approval_id"] = (
                str(open_prop.approval_id) if open_prop.approval_id else None
            )
            return result

    initiative = None
    if initiative_id is not None:
        initiative = await session.get(Initiative, uuid.UUID(str(initiative_id)))
    if initiative is None:
        init_row = await session.execute(
            select(Initiative)
            .where(
                Initiative.initiative_type.in_(COMMERCIAL_TYPES),
                Initiative.status == SOFT_HOLD_STATUS,
            )
            .order_by(Initiative.updated_at.desc())
            .limit(1)
        )
        initiative = init_row.scalar_one_or_none()
    if initiative is None:
        init_row = await session.execute(
            select(Initiative)
            .where(Initiative.initiative_type.in_(COMMERCIAL_TYPES))
            .order_by(Initiative.updated_at.desc())
            .limit(1)
        )
        initiative = init_row.scalar_one_or_none()
    if initiative is None:
        logger.warning("stop-loss breach with no commercial initiative to attach Proposal")
        return result

    created = await create_proposal(
        session,
        initiative_id=initiative.id,
        proposal_type="pause",
        payload={
            "source": "stop_loss",
            "reason": reason or "forced",
            "ratio": aggregate.get("ratio"),
            "threshold_bps": aggregate.get("threshold_bps"),
            "total_minor": aggregate.get("total_minor"),
            "revenue_minor": aggregate.get("revenue_minor"),
            "clear_hard_block": True,
            "thesis": "Stop-loss: pause commercial external spend pending Owner decision",
            "risks": ["runaway AI cost / budget breach"],
            "budget": {"total_minor": aggregate.get("total_minor")},
            "success": "Owner approves pause or clears hard-block",
            "stop": "Continue hard-block until Owner Approval",
        },
        actor_id="stop-loss",
        actor_type="system",
        settings=cfg,
    )
    result["proposal_id"] = str(created.proposal.id)
    result["approval_id"] = str(created.approval_id)
    result["reason"] = reason or "forced"
    return result


async def stop_loss_tick_loop(*, poll_seconds: int = STOP_LOSS_TICK_POLL_SECONDS) -> None:
    """Lifespan background loop — Core is SoT for stop-loss tick (D-20); soft-fail forever."""
    from storage.db.session import get_session_factory

    factory = get_session_factory()
    while True:
        try:
            from apps.api.settings import get_settings

            settings = get_settings()
            async with factory() as session:
                await evaluate_commercial_stop_loss(session, settings=settings)
                await session.commit()
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.warning("stop-loss tick loop soft-fail (continuing)", exc_info=True)
        try:
            await asyncio.sleep(poll_seconds)
        except asyncio.CancelledError:
            raise


async def start_stop_loss_tick_task() -> asyncio.Task[None] | None:
    """Spawn stop-loss tick asyncio task (soft-fail wrapper for lifespan)."""
    try:
        task = asyncio.create_task(stop_loss_tick_loop(), name="stop-loss-tick")
        logger.info(
            "stop-loss tick loop started (poll=%ss)", STOP_LOSS_TICK_POLL_SECONDS
        )
        return task
    except Exception:
        logger.warning("stop-loss tick failed to start (continuing)", exc_info=True)
        return None
