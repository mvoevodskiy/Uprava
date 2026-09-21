"""Best-effort COST-01 attribution after model completions (D-26).

Never fails the model success path: missing price → skip metric; writer errors → log+metric.
YAML RUB prices only — LiteLLM USD ``response_cost`` is ignored (D-25).
"""

from __future__ import annotations

import logging
import uuid
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from domain.initiatives.service import create_cost_attribution
from llm.pricing.loader import PriceTable, amount_minor, load_price_table

logger = logging.getLogger(__name__)

# Observable skip / write-fail counters (Prometheus later; module-level for Phase 4).
uprava_cost_skip_no_price_total: int = 0
uprava_cost_write_failed_total: int = 0


def reset_cost_metrics() -> None:
    """Test helper — zero module counters."""
    global uprava_cost_skip_no_price_total, uprava_cost_write_failed_total
    uprava_cost_skip_no_price_total = 0
    uprava_cost_write_failed_total = 0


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
