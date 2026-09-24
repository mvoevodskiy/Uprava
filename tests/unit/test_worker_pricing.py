"""Worker/infra pricing (COST-01 / D-27/D-28 / OWNER-PREP §8.1)."""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest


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


def test_worker_amount_minor_elapsed_times_rate():
    """elapsed × rate → RUB minor (D-27); floor division."""
    from llm.pricing.loader import WorkerPriceTable, worker_amount_minor

    table = WorkerPriceTable(
        currency="RUB",
        provisional=True,
        classes={
            "coding_default": {"minor_per_minute": 50},
            "preview_default": {"minor_per_hour": 20},
            "flat_job": {"minor_per_job": 100},
        },
    )
    # 120 seconds = 2 minutes × 50 = 100
    assert worker_amount_minor(table, "coding_default", elapsed_seconds=120) == 100
    # 30 minutes of preview = 0.5 hour × 20 = 10
    assert worker_amount_minor(table, "preview_default", elapsed_seconds=1800) == 10
    assert worker_amount_minor(table, "flat_job", elapsed_seconds=0) == 100
    assert worker_amount_minor(table, "missing", elapsed_seconds=60) is None


@pytest.mark.asyncio
async def test_record_worker_cost_succeeded_writes_kind_worker(monkeypatch: pytest.MonkeyPatch):
    """SUCCEEDED coding job → kind=worker attribution (D-27)."""
    from llm.accounting import writer as cost_writer
    from llm.pricing.loader import WorkerPriceTable

    cost_writer.reset_cost_metrics()
    session = AsyncMock()
    create = AsyncMock(return_value=SimpleNamespace(id="cost-1"))
    monkeypatch.setattr("llm.accounting.writer.create_cost_attribution", create)
    table = WorkerPriceTable(
        currency="RUB",
        provisional=True,
        classes={"coding_default": {"minor_per_minute": 50}},
    )
    amount = await cost_writer.record_worker_cost(
        session,
        initiative_id="00000000-0000-0000-0000-000000000001",
        task_id="00000000-0000-0000-0000-000000000002",
        class_name="coding_default",
        elapsed_seconds=120,
        actor_id="system",
        kind="worker",
        terminal_status="SUCCEEDED",
        commit=False,
        price_table=table,
    )
    assert amount == 100
    create.assert_awaited_once()
    kwargs = create.await_args.kwargs
    assert kwargs["kind"] == "worker"
    assert kwargs["amount_minor"] == 100
    assert cost_writer.uprava_worker_cost_skip_no_rate_total == 0


@pytest.mark.asyncio
async def test_record_worker_cost_orphan_partial_with_terminal_status(
    monkeypatch: pytest.MonkeyPatch,
):
    """ORPHANED/FAILED → partial elapsed×rate (D-28)."""
    from llm.accounting import writer as cost_writer
    from llm.pricing.loader import WorkerPriceTable

    cost_writer.reset_cost_metrics()
    session = AsyncMock()
    create = AsyncMock(return_value=MagicMock())
    monkeypatch.setattr("llm.accounting.writer.create_cost_attribution", create)
    table = WorkerPriceTable(
        currency="RUB",
        provisional=True,
        classes={"coding_default": {"minor_per_minute": 50}},
    )
    amount = await cost_writer.record_worker_cost(
        session,
        initiative_id="00000000-0000-0000-0000-000000000001",
        task_id="00000000-0000-0000-0000-000000000002",
        class_name="coding_default",
        elapsed_seconds=60,
        actor_id="system",
        kind="worker",
        terminal_status="ORPHANED",
        commit=False,
        price_table=table,
    )
    assert amount == 50
    assert create.await_args.kwargs["kind"] == "worker"


@pytest.mark.asyncio
async def test_record_worker_cost_missing_rate_skip_no_exception(
    monkeypatch: pytest.MonkeyPatch,
):
    """Missing class rate → skip metric; no exception failing job (OWNER-PREP §8.1)."""
    from llm.accounting import writer as cost_writer
    from llm.pricing.loader import WorkerPriceTable

    cost_writer.reset_cost_metrics()
    session = AsyncMock()
    create = AsyncMock()
    monkeypatch.setattr("llm.accounting.writer.create_cost_attribution", create)
    table = WorkerPriceTable(currency="RUB", provisional=True, classes={})
    amount = await cost_writer.record_worker_cost(
        session,
        initiative_id="00000000-0000-0000-0000-000000000001",
        task_id="00000000-0000-0000-0000-000000000002",
        class_name="missing_class",
        elapsed_seconds=60,
        actor_id="system",
        commit=False,
        price_table=table,
    )
    assert amount is None
    create.assert_not_called()
    assert cost_writer.uprava_worker_cost_skip_no_rate_total == 1
