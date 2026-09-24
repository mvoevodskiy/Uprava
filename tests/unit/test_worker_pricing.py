"""Worker/infra pricing (COST-01 / D-27/D-28 / OWNER-PREP §8.1).

Unskipped in plan 05-06 — rates loadable; COST writer wires in 05-12.
"""

from __future__ import annotations

from pathlib import Path


def test_worker_pricing_yaml_classes_to_amount_minor():
    """YAML classes coding_default/browser_default/preview_default → locked rates."""
    from llm.pricing.loader import load_worker_prices, rate_for_class

    table = load_worker_prices()
    assert table.currency == "RUB"
    assert table.provisional is True
    assert rate_for_class(table, "coding_default") == {
        "minor_per_minute": 50,
    }
    assert rate_for_class(table, "browser_default") == {
        "minor_per_minute": 80,
    }
    assert rate_for_class(table, "preview_default") == {
        "minor_per_hour": 20,
    }


def test_worker_cost_missing_rate_skip_metric_path(tmp_path: Path):
    """Missing worker rate → None (skip path) without exception (D-27)."""
    from llm.pricing.loader import load_worker_prices, rate_for_class

    yaml_path = tmp_path / "worker_prices.yaml"
    yaml_path.write_text(
        "currency: RUB\nprovisional: true\nclasses:\n  coding_default:\n    minor_per_minute: 50\n",
        encoding="utf-8",
    )
    table = load_worker_prices(yaml_path)
    assert rate_for_class(table, "coding_default") == {"minor_per_minute": 50}
    assert rate_for_class(table, "missing_class") is None
