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


@dataclass(frozen=True)
class WorkerPriceTable:
    """Provisional worker/infra class rates (OWNER-PREP §8.1 / D-27)."""

    currency: str
    provisional: bool
    classes: Mapping[str, Mapping[str, int]]


def load_worker_prices(path: str | Path | None = None) -> WorkerPriceTable:
    """Load worker price table from YAML (default: Settings.worker_prices_path)."""
    if path is None:
        settings: Settings = get_settings()
        path = settings.worker_prices_path
    p = Path(path)
    raw = yaml.safe_load(p.read_text(encoding="utf-8")) or {}
    classes_raw = raw.get("classes") or {}
    classes: dict[str, dict[str, int]] = {}
    for name, entry in classes_raw.items():
        if not isinstance(entry, Mapping):
            continue
        rates: dict[str, int] = {}
        if "minor_per_minute" in entry:
            rates["minor_per_minute"] = int(entry["minor_per_minute"])
        if "minor_per_hour" in entry:
            rates["minor_per_hour"] = int(entry["minor_per_hour"])
        if "minor_per_job" in entry:
            rates["minor_per_job"] = int(entry["minor_per_job"])
        if rates:
            classes[str(name)] = rates
    return WorkerPriceTable(
        currency=str(raw.get("currency") or "RUB"),
        provisional=bool(raw.get("provisional", False)),
        classes=classes,
    )


def rate_for_class(table: WorkerPriceTable, class_name: str) -> dict[str, int] | None:
    """Return rate dict for class, or None if missing (skip+metric path; no exception)."""
    entry = table.classes.get(class_name)
    if entry is None:
        return None
    return dict(entry)


def worker_amount_minor(
    table: WorkerPriceTable,
    class_name: str,
    *,
    elapsed_seconds: float,
) -> int | None:
    """Compute RUB minor for worker/infra class × elapsed, or None if missing rate.

    Prefers ``minor_per_minute``, then ``minor_per_hour``, then flat ``minor_per_job``.
    Floor division — never round up fractional slices (parity with model amount_minor).
    """
    rates = rate_for_class(table, class_name)
    if rates is None:
        return None
    elapsed = max(float(elapsed_seconds), 0.0)
    if "minor_per_minute" in rates:
        return int(elapsed / 60.0 * int(rates["minor_per_minute"]))
    if "minor_per_hour" in rates:
        return int(elapsed / 3600.0 * int(rates["minor_per_hour"]))
    if "minor_per_job" in rates:
        return int(rates["minor_per_job"])
    return None
