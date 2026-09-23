"""Worker/infra pricing Wave 0 stubs (COST-01 / D-27/D-28).

Unskip when worker_prices.yaml + writer land (plan 05-12). Skip reason locked:
`M4 Wave 0 stub — unskip in later plan`
"""

from __future__ import annotations

import pytest

_SKIP = pytest.mark.skip(reason="M4 Wave 0 stub — unskip in later plan")


@_SKIP
def test_worker_pricing_yaml_classes_to_amount_minor():
    """YAML classes coding_default/browser_default/preview_default → amount_minor."""
    assert False, "unskip in plan 05-12"


@_SKIP
def test_worker_cost_missing_rate_skip_metric_path():
    """Missing worker rate → skip + metric path (OWNER-PREP §8.1 / D-27/D-28)."""
    assert False, "unskip in plan 05-12"
