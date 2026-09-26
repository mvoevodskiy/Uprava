"""Commercial stop-loss detector — write hooks + Core lifespan tick (D-20/D-21 / Q3).

On Ratio > threshold or spend > hard budget: hard-block Settings flag + OPA kill_flags,
soft-hold commercial Initiatives, create pause Proposal + PENDING Approval.
Scale is never auto — always Approval-gated via Proposal domain.

Hard-block persists across Core restart via Redis + open stop-loss Proposal hydrate (WR-02).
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
# Durable kill flag — Settings singleton alone resets on process restart (WR-02)
HARD_BLOCK_REDIS_KEY = "uprava:kill:commercial_external_spend_blocked"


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


def persist_commercial_hard_block(settings: Any, blocked: bool) -> None:
    """Persist hard-block to Redis so multi-worker / restart keep OPA kill in sync."""
    try:
        import redis as redis_sync

        url = getattr(settings, "redis_url", None) or "redis://127.0.0.1:6381/0"
        client = redis_sync.from_url(url, decode_responses=True)
        try:
            if blocked:
                client.set(HARD_BLOCK_REDIS_KEY, "1")
            else:
                client.delete(HARD_BLOCK_REDIS_KEY)
        finally:
            client.close()
    except Exception:
        logger.warning("commercial hard-block redis persist soft-fail", exc_info=True)


def read_commercial_hard_block_redis(settings: Any) -> bool | None:
    """Return True/False from Redis, or None if Redis unavailable."""
    try:
        import redis as redis_sync

        url = getattr(settings, "redis_url", None) or "redis://127.0.0.1:6381/0"
        client = redis_sync.from_url(url, decode_responses=True)
        try:
            val = client.get(HARD_BLOCK_REDIS_KEY)
            return val == "1"
        finally:
            client.close()
    except Exception:
        logger.warning("commercial hard-block redis read soft-fail", exc_info=True)
        return None


def set_commercial_hard_block(settings: Any, blocked: bool) -> None:
    """Flip in-memory Settings flag and durable Redis key together."""
    settings.commercial_external_spend_blocked = bool(blocked)
    persist_commercial_hard_block(settings, bool(blocked))


async def hydrate_commercial_hard_block(
    session: AsyncSession,
    *,
    settings: Any | None = None,
) -> bool:
    """Restore Settings.commercial_external_spend_blocked from DB Proposal / Redis.

    Call at Core lifespan before kill_flags are served (WR-02).
    """
    from apps.api.settings import get_settings
    from domain.proposals.service import find_open_stop_loss_proposal

    cfg = settings or get_settings()
    blocked = False
    open_prop = await find_open_stop_loss_proposal(session)
    if open_prop is not None:
        blocked = True
    else:
        redis_flag = read_commercial_hard_block_redis(cfg)
        if redis_flag is True:
            blocked = True
    cfg.commercial_external_spend_blocked = blocked
    # Re-sync Redis when Proposal is the SoT so multi-worker sees the same flag
    if blocked:
        persist_commercial_hard_block(cfg, True)
    return blocked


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

    # Durable restore before in-memory check (Core restart / multi-worker)
    open_prop_early = await find_open_stop_loss_proposal(session)
    redis_flag = read_commercial_hard_block_redis(cfg)
    if not bool(getattr(cfg, "commercial_external_spend_blocked", False)) and (
        open_prop_early is not None or redis_flag is True
    ):
        set_commercial_hard_block(cfg, True)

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
        if already_blocked and open_prop_early is not None:
            result["proposal_id"] = str(open_prop_early.id)
            result["approval_id"] = (
                str(open_prop_early.approval_id) if open_prop_early.approval_id else None
            )
            result["commercial_external_spend_blocked"] = True
        return result

    # Flip / keep hard-block (Q3: Settings + Redis + OPA kill_flags via kill_flags_from_settings)
    set_commercial_hard_block(cfg, True)
    result["commercial_external_spend_blocked"] = True

    # Always soft-hold active commercial portfolio on breach (idempotent; covers Redis
    # hydrate / already_blocked early path that previously skipped soft_hold — WR-02).
    soft_held = await soft_hold_commercial_portfolio(session)
    result["soft_held"] = soft_held

    if already_blocked and not force:
        open_prop = open_prop_early or await find_open_stop_loss_proposal(session)
        if open_prop is not None:
            # Reuse only when it already targets the requested initiative (or none requested)
            if initiative_id is None or str(open_prop.initiative_id) == str(initiative_id):
                result["proposal_id"] = str(open_prop.id)
                result["approval_id"] = (
                    str(open_prop.approval_id) if open_prop.approval_id else None
                )
                return result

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
