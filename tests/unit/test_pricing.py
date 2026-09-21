"""Pricing YAML × usage → amount_minor RUB (COST-01).

Rounding: integer floor — (in_tok * in_minor + out_tok * out_minor) // 1000
(D-24/D-25; LiteLLM USD ignored for SoT).
"""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace

import pytest

from llm.pricing.loader import PriceTable, amount_minor, load_price_table

_REPO_YAML = Path(__file__).resolve().parents[2] / "llm" / "pricing" / "model_prices.yaml"


def test_pricing_yaml_usage_to_amount_minor():
    """YAML prices × LiteLLM usage → amount_minor in RUB for known model."""
    table = load_price_table(_REPO_YAML)
    usage = SimpleNamespace(prompt_tokens=1000, completion_tokens=500)
    # research-cheap: 50/1k in + 150/1k out → (1000*50 + 500*150) // 1000 = 125
    assert amount_minor(table, "research-cheap", usage) == 125
    assert amount_minor(table, "research-cheap", {"prompt_tokens": 100, "completion_tokens": 0}) == 5


def test_pricing_missing_model_returns_none_skip_path():
    """Missing model price → None + documented skip path (completion still OK upstream)."""
    table = load_price_table(_REPO_YAML)
    usage = SimpleNamespace(prompt_tokens=10, completion_tokens=10)
    assert amount_minor(table, "unknown-model-alias", usage) is None


def test_pricing_floor_rounding_partial_thousands():
    """Sub-1k tokens use floor division (not round-half-up)."""
    table = PriceTable(
        currency="RUB",
        unit="per_1k_tokens",
        models={"m": {"input_minor_per_1k": 100, "output_minor_per_1k": 200}},
    )
    # (9*100 + 0) // 1000 = 0 (floor); round-half-up of 0.9 would be 1
    assert amount_minor(table, "m", {"prompt_tokens": 9, "completion_tokens": 0}) == 0
    # (10*100) // 1000 = 1
    assert amount_minor(table, "m", {"prompt_tokens": 10, "completion_tokens": 0}) == 1
