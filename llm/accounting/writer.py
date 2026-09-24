"""Best-effort COST-01 attribution after model completions and worker/infra jobs.

Never fails the success path: missing price → skip metric; writer errors → log+metric.
YAML RUB prices only — LiteLLM USD ``response_cost`` is ignored (D-25).
Worker/infra: provisional ``worker_prices.yaml`` (D-27/D-28 / OWNER-PREP §8.1).
"""

from __future__ import annotations

import logging
import uuid
from typing import Any, Literal

from sqlalchemy.ext.asyncio import AsyncSession

from domain.initiatives.service import create_cost_attribution
from llm.pricing.loader import (
    PriceTable,
    WorkerPriceTable,
    amount_minor,
    load_price_table,
    load_worker_prices,
    worker_amount_minor,
)

logger = logging.getLogger(__name__)

# Observable skip / write-fail counters (Prometheus later; module-level for Phase 4/5).
uprava_cost_skip_no_price_total: int = 0
uprava_cost_write_failed_total: int = 0
uprava_worker_cost_skip_no_rate_total: int = 0


def reset_cost_metrics() -> None:
    """Test helper — zero module counters."""
    global uprava_cost_skip_no_price_total, uprava_cost_write_failed_total
    global uprava_worker_cost_skip_no_rate_total
    uprava_cost_skip_no_price_total = 0
    uprava_cost_write_failed_total = 0
    uprava_worker_cost_skip_no_rate_total = 0


async def record_model_cost(
    session: AsyncSession,
    *,
    initiative_id: uuid.UUID | str,
    task_id: uuid.UUID | str,
    model: str,
    usage: Any,
    actor_id: str,
    actor_type: str = "agent",
    currency: str = "RUB",
    commit: bool = True,
    price_table: PriceTable | None = None,
) -> int | None:
    """Compute RUB minor and write ``kind=model`` attribution; return amount or None on skip.

    Swallows all exceptions (D-26 / T-04-07). Missing price increments
    ``uprava_cost_skip_no_price_total`` and returns None without raising.
    """
    global uprava_cost_skip_no_price_total, uprava_cost_write_failed_total
    try:
        table = price_table if price_table is not None else load_price_table()
        amount = amount_minor(table, model, usage)
        if amount is None:
            uprava_cost_skip_no_price_total += 1
            logger.info(
                "cost skip: no price for model=%s (metric=uprava_cost_skip_no_price_total)",
                model,
            )
            return None
        await create_cost_attribution(
            session,
            initiative_id=initiative_id,
            task_id=task_id,
            kind="model",
            amount_minor=amount,
            actor_id=actor_id,
            currency=currency,
            actor_type=actor_type,
            commit=commit,
        )
        return amount
    except Exception:
        uprava_cost_write_failed_total += 1
        logger.exception(
            "cost attribution failed (metric=uprava_cost_write_failed_total); model ok"
        )
        return None


async def record_worker_cost(
    session: AsyncSession,
    *,
    initiative_id: uuid.UUID | str,
    task_id: uuid.UUID | str,
    class_name: str,
    elapsed_seconds: float,
    actor_id: str,
    kind: Literal["worker", "infra"] = "worker",
    terminal_status: str | None = None,
    actor_type: str = "agent",
    currency: str = "RUB",
    commit: bool = True,
    price_table: WorkerPriceTable | None = None,
) -> int | None:
    """Write ``kind=worker|infra`` attribution from YAML class rates (D-27/D-28).

    Best-effort: missing rate → skip+metric (job still completes); writer errors swallowed.
    ``terminal_status`` is logged for partial orphan/failed attribution (not a DB column).
    """
    global uprava_worker_cost_skip_no_rate_total, uprava_cost_write_failed_total
    try:
        table = price_table if price_table is not None else load_worker_prices()
        amount = worker_amount_minor(
            table, class_name, elapsed_seconds=elapsed_seconds
        )
        if amount is None:
            uprava_worker_cost_skip_no_rate_total += 1
            logger.info(
                "worker cost skip: no rate for class=%s terminal=%s "
                "(metric=uprava_worker_cost_skip_no_rate_total)",
                class_name,
                terminal_status,
            )
            return None
        await create_cost_attribution(
            session,
            initiative_id=initiative_id,
            task_id=task_id,
            kind=kind,
            amount_minor=amount,
            actor_id=actor_id,
            currency=currency,
            actor_type=actor_type,
            commit=commit,
        )
        if terminal_status:
            logger.info(
                "worker cost written kind=%s class=%s amount_minor=%s terminal_status=%s",
                kind,
                class_name,
                amount,
                terminal_status,
            )
        return amount
    except Exception:
        uprava_cost_write_failed_total += 1
        logger.exception(
            "worker cost attribution failed (metric=uprava_cost_write_failed_total); "
            "job terminal path continues"
        )
        return None


async def record_infra_cost(
    session: AsyncSession,
    *,
    initiative_id: uuid.UUID | str,
    task_id: uuid.UUID | str,
    class_name: str,
    elapsed_seconds: float,
    actor_id: str,
    terminal_status: str | None = None,
    actor_type: str = "agent",
    currency: str = "RUB",
    commit: bool = True,
    price_table: WorkerPriceTable | None = None,
) -> int | None:
    """Convenience wrapper — ``kind=infra`` (preview destroy / infra slots)."""
    return await record_worker_cost(
        session,
        initiative_id=initiative_id,
        task_id=task_id,
        class_name=class_name,
        elapsed_seconds=elapsed_seconds,
        actor_id=actor_id,
        kind="infra",
        terminal_status=terminal_status,
        actor_type=actor_type,
        currency=currency,
        commit=commit,
        price_table=price_table,
    )
