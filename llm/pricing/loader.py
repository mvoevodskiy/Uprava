"""YAML RUB price table → amount_minor (COST-01 / D-24..D-26).

Rounding policy: integer floor —
``(input_tokens * input_minor_per_1k + output_tokens * output_minor_per_1k) // 1000``.
LiteLLM USD ``response_cost`` is never used for SoT (D-25).
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any, Mapping

import yaml

from apps.api.settings import Settings, get_settings


@dataclass(frozen=True)
class PriceTable:
    currency: str
    unit: str
    models: Mapping[str, Mapping[str, int]]


def load_price_table(path: str | Path | None = None) -> PriceTable:
    """Load price table from YAML path (default: Settings.model_prices_path)."""
    if path is None:
        settings: Settings = get_settings()
        path = settings.model_prices_path
    p = Path(path)
    raw = yaml.safe_load(p.read_text(encoding="utf-8")) or {}
    models_raw = raw.get("models") or {}
    models: dict[str, dict[str, int]] = {}
    for alias, entry in models_raw.items():
        if not isinstance(entry, Mapping):
            continue
        models[str(alias)] = {
            "input_minor_per_1k": int(entry.get("input_minor_per_1k", 0)),
            "output_minor_per_1k": int(entry.get("output_minor_per_1k", 0)),
        }
    return PriceTable(
        currency=str(raw.get("currency") or "RUB"),
        unit=str(raw.get("unit") or "per_1k_tokens"),
        models=models,
    )


def _usage_tokens(usage: Any) -> tuple[int, int]:
    if usage is None:
        return 0, 0
    if isinstance(usage, Mapping):
        prompt = usage.get("prompt_tokens", usage.get("input_tokens", 0))
        completion = usage.get("completion_tokens", usage.get("output_tokens", 0))
    else:
        prompt = getattr(usage, "prompt_tokens", None)
        if prompt is None:
            prompt = getattr(usage, "input_tokens", 0)
        completion = getattr(usage, "completion_tokens", None)
        if completion is None:
            completion = getattr(usage, "output_tokens", 0)
    return int(prompt or 0), int(completion or 0)


def amount_minor(table: PriceTable, model: str, usage: Any) -> int | None:
    """Compute RUB minor for model×usage, or None if model has no price (skip path)."""
    entry = table.models.get(model)
    if entry is None:
        return None
    input_tokens, output_tokens = _usage_tokens(usage)
    in_rate = int(entry["input_minor_per_1k"])
    out_rate = int(entry["output_minor_per_1k"])
    # Floor: never round up fractional per-1k slices.
    return (input_tokens * in_rate + output_tokens * out_rate) // 1000
