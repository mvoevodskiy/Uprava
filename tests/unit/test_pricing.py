"""Pricing YAML × usage → amount_minor RUB (COST-01 Wave 0 stubs).

Unskip in plan 04-06. Skip reason locked:
`M3 Wave 0 stub — unskip in later plan`
"""

from __future__ import annotations

import pytest

_SKIP = pytest.mark.skip(reason="M3 Wave 0 stub — unskip in later plan")


@_SKIP
def test_pricing_yaml_usage_to_amount_minor():
    """YAML prices × LiteLLM usage → amount_minor in RUB for known model."""
    assert False, "unskip in plan 04-06"


@_SKIP
def test_pricing_missing_model_returns_none_skip_path():
    """Missing model price → None + documented skip path (completion still OK upstream)."""
    assert False, "unskip in plan 04-06"
