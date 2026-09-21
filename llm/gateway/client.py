"""In-process LiteLLM ``acompletion`` wrapper (D-06) + best-effort COST-01 (D-26).

No LiteLLM sidecar / no new compose service (D-08). Optional ``Settings.litellm_api_base``.
Does not log API keys or Authorization headers (T-04-05).
"""

from __future__ import annotations

import logging
import os
import uuid
from typing import Any

import litellm
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.settings import Settings, get_settings
from llm.accounting.writer import record_model_cost
from llm.pricing.loader import PriceTable

logger = logging.getLogger(__name__)

# Prefer local cost map in CI/tests — Uprava SoT remains YAML RUB (D-25).
os.environ.setdefault("LITELLM_LOCAL_MODEL_COST_MAP", "True")


async def acompletion(
    *,
    model: str,
    messages: list[dict[str, Any]],
    session: AsyncSession | None = None,
    initiative_id: uuid.UUID | str | None = None,
    task_id: uuid.UUID | str | None = None,
    actor_id: str | None = None,
    actor_type: str = "agent",
    commit: bool = True,
    price_table: PriceTable | None = None,
    settings: Settings | None = None,
    **kwargs: Any,
) -> Any:
    """Call ``litellm.acompletion``; on success optionally record COST-01 attribution.

    Attribution runs only when ``session``, ``initiative_id``, ``task_id``, and
    ``actor_id`` are provided. Writer failures never fail the completion (D-26).
    """
    cfg = settings if settings is not None else get_settings()
    call_kwargs: dict[str, Any] = dict(kwargs)
    # Strip secrets from kwargs we might log; never pass through to logger.
    if cfg.litellm_api_base and "api_base" not in call_kwargs:
        call_kwargs["api_base"] = cfg.litellm_api_base
    # Bare Uprava aliases (e.g. research-cheap) are not LiteLLM provider IDs —
    # route as openai-compatible without changing the pricing key (`model`).
    if "/" not in model and "custom_llm_provider" not in call_kwargs:
        call_kwargs["custom_llm_provider"] = "openai"

    # Never log call_kwargs (may contain api_key / Authorization).
    resp = await litellm.acompletion(model=model, messages=messages, **call_kwargs)

    if (
        session is not None
        and initiative_id is not None
        and task_id is not None
        and actor_id is not None
    ):
        usage = getattr(resp, "usage", None)
        await record_model_cost(
            session,
            initiative_id=initiative_id,
            task_id=task_id,
            model=model,
            usage=usage,
            actor_id=actor_id,
            actor_type=actor_type,
            commit=commit,
            price_table=price_table,
        )
    else:
        logger.debug("acompletion without cost context — attribution skipped")

    return resp
