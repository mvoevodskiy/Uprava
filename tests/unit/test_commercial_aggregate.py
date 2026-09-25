"""Unit tests — commercial AI cost aggregate exclusion (COST-02, D-12).

Threat: T-03-03 — OWNER_DIRECTED / INTERNAL_CAPABILITY must not poison commercial totals.
"""

from __future__ import annotations

import os
import uuid
from types import SimpleNamespace

import pytest
from sqlalchemy import select

# Ensure settings load against compose Postgres (same ports as integration suite).
os.environ.setdefault("OWNER_API_TOKEN", "dev-owner-token")
os.environ.setdefault(
    "DATABASE_URL", "postgresql+asyncpg://uprava:uprava@127.0.0.1:5434/uprava"
)
os.environ.setdefault(
    "DATABASE_URL_SYNC",
    "postgresql+psycopg://uprava:uprava@127.0.0.1:5434/uprava",
)

from apps.api.settings import Settings, get_settings
from domain.initiatives.enums import COMMERCIAL_TYPES, InitiativeType
from domain.initiatives.seed_profiles import seed_profiles
from domain.initiatives.service import (
    ValidationError,
    commercial_ai_cost_aggregate,
    compute_margin,
    create_cost_attribution,
    create_initiative,
)
from domain.payments.service import confirm_payment, create_invoice
from domain.tools.executors.domain_initiatives import (
    execute_economics_commercial_ai_cost_get,
)
from integrations.payments.tbank import TBankClient
from storage.db.models import Project, Task
from storage.db.session import get_session_factory
from tests.conftest import make_tbank_client

COMMERCIAL_IN = frozenset(
    {
        "AUTONOMOUS_COMMERCIAL",
        "OWNER_SPONSORED_COMMERCIAL",
        "CLIENT_DELIVERY",
    }
)
COMMERCIAL_OUT = frozenset({"OWNER_DIRECTED", "INTERNAL_CAPABILITY"})


def test_commercial_types_frozenset_matches_d12():
    """COST-02 / D-12: COMMERCIAL_TYPES matches locked membership set."""
    assert COMMERCIAL_TYPES == COMMERCIAL_IN
    assert COMMERCIAL_OUT.isdisjoint(COMMERCIAL_TYPES)


def test_commercial_types_included_in_aggregate():
    """COST-02 / D-12: AUTONOMOUS / OWNER_SPONSORED / CLIENT_DELIVERY included."""
    for t in COMMERCIAL_IN:
        assert t in COMMERCIAL_TYPES


def test_compute_margin_not_persisted():
    """COST-03 / D-02: margin is pure function; None when order_value missing."""
    assert compute_margin(100_00, 40_00) == 60_00
    assert compute_margin(None, 40_00) is None


@pytest.mark.asyncio
async def test_commercial_ratio_is_null():
    """D-17/D-19: §15.1 bag present; ratio null iff revenue_minor==0 (Finance null→0%)."""
    factory = get_session_factory()
    async with factory() as session:
        result = await commercial_ai_cost_aggregate(session)
    assert result["currency"] == "RUB"
    assert "total_minor" in result
    assert "by_kind" in result
    assert "revenue_minor" in result
    assert isinstance(result["revenue_minor"], int)
    assert result["threshold_bps"] == get_settings().commercial_ai_cost_ratio_threshold_bps
    assert isinstance(result["breach"], bool)
    if result["revenue_minor"] == 0:
        assert result["ratio"] is None
        assert result["breach"] is False
    else:
        assert result["ratio"] == pytest.approx(
            result["total_minor"] / result["revenue_minor"]
        )
    assert result["ai_cost"] == result["total_minor"]
    assert result["revenue"] == result["revenue_minor"]
    assert result["cac"] == 0
    assert result["conversion"] == 0
    assert result["payback"] == 0
    assert result["capital_efficiency"] == 0
    assert result["development_cost_per_delivery"] == 0


@pytest.mark.asyncio
async def test_owner_directed_and_internal_excluded_from_aggregate():
    """COST-02 / T-03-03: OWNER_DIRECTED and INTERNAL_CAPABILITY costs excluded."""
    factory = get_session_factory()
    suffix = uuid.uuid4().hex[:8]
    async with factory() as session:
        await seed_profiles(session)
        await session.commit()

    async with factory() as session:
        before = await commercial_ai_cost_aggregate(session)
        baseline = before["total_minor"]

        owner = await create_initiative(
            session,
            name=f"owner-{suffix}",
            initiative_type=InitiativeType.OWNER_DIRECTED.value,
            actor_id="owner",
        )
        internal = await create_initiative(
            session,
            name=f"internal-{suffix}",
            initiative_type=InitiativeType.INTERNAL_CAPABILITY.value,
            actor_id="owner",
        )
        commercial = await create_initiative(
            session,
            name=f"commercial-{suffix}",
            initiative_type=InitiativeType.AUTONOMOUS_COMMERCIAL.value,
            actor_id="owner",
        )

    async with factory() as session:
        # Link projects + tasks for non-CLIENT types (D-16 + D-09).
        for init_name, init_id, amount in (
            (f"p-owner-{suffix}", owner.id, 1000),
            (f"p-internal-{suffix}", internal.id, 2000),
            (f"p-commercial-{suffix}", commercial.id, 5000),
        ):
            project = Project(name=init_name, initiative_id=init_id)
            session.add(project)
            await session.flush()
            task = Task(project_id=project.id, title=f"t-{init_name}", status="CREATED")
            session.add(task)
            await session.flush()
            await create_cost_attribution(
                session,
                initiative_id=init_id,
                task_id=task.id,
                kind="model",
                amount_minor=amount,
                actor_id="owner",
            )

        after = await commercial_ai_cost_aggregate(session)
        # Only commercial +5000 should affect the aggregate.
        assert after["total_minor"] == baseline + 5000
        assert "OWNER_DIRECTED" not in after.get("by_initiative_type", {})
        assert "INTERNAL_CAPABILITY" not in after.get("by_initiative_type", {})
        # Owner / internal costs must not appear in commercial by_kind totals delta.
        assert after["ai_cost"] == after["total_minor"]


@pytest.mark.asyncio
async def test_create_cost_requires_task_id_and_preserves_spent_minor():
    """D-09 / T-03-02: missing task_id fails; valid write does not bump spent_minor."""
    factory = get_session_factory()
    suffix = uuid.uuid4().hex[:8]
    async with factory() as session:
        init = await create_initiative(
            session,
            name=f"cost-init-{suffix}",
            initiative_type=InitiativeType.OWNER_SPONSORED_COMMERCIAL.value,
            actor_id="owner",
        )

    async with factory() as session:
        with pytest.raises(ValidationError, match="task_id"):
            await create_cost_attribution(
                session,
                initiative_id=init.id,
                task_id=None,
                kind="model",
                amount_minor=100,
                actor_id="owner",
            )

    async with factory() as session:
        from storage.repositories import initiatives as initiatives_repo

        initiative = await initiatives_repo.get_initiative(session, init.id)
        assert initiative is not None
        spent_before = initiative.spent_minor

        project = Project(name=f"p-cost-{suffix}", initiative_id=init.id)
        session.add(project)
        await session.flush()
        task = Task(project_id=project.id, title="cost-task", status="CREATED")
        session.add(task)
        await session.flush()

        row = await create_cost_attribution(
            session,
            initiative_id=init.id,
            task_id=task.id,
            kind="tool",
            amount_minor=250,
            actor_id="owner",
        )
        assert row.amount_minor == 250
        assert row.project_id == project.id

        await session.refresh(initiative)
        assert initiative.spent_minor == spent_before


def _pay_settings(**overrides: object) -> Settings:
    base = dict(
        owner_api_token="dev-owner-token",
        tbank_sandbox=True,
        tbank_terminal_key="test-tbank-terminal",
        tbank_password="test-tbank-password",
        payment_refund_authority_minor=100_000,
        commercial_ai_cost_ratio_threshold_bps=2500,
    )
    base.update(overrides)
    return Settings(**base)  # type: ignore[arg-type]


@pytest.mark.asyncio
async def test_commercial_aggregate_ratio_threshold_bps():
    """SPEC-13 / D-17..D-19: numeric ratio vs commercial_ai_cost_ratio_threshold_bps."""
    factory = get_session_factory()
    suffix = uuid.uuid4().hex[:8]
    payment_id = f"agg-{suffix}"

    async with factory() as session:
        before = await commercial_ai_cost_aggregate(session)
        revenue_before = before["revenue_minor"]
        cost_before = before["total_minor"]

    async with factory() as session:
        await seed_profiles(session)
        initiative = await create_initiative(
            session,
            name=f"ratio-{suffix}",
            initiative_type=InitiativeType.AUTONOMOUS_COMMERCIAL.value,
            actor_id="owner",
        )
        project = (
            await session.execute(
                select(Project).where(Project.initiative_id == initiative.id)
            )
        ).scalar_one()
        task = Task(project_id=project.id, title=f"t-ratio-{suffix}", status="CREATED")
        session.add(task)
        await session.flush()

        http_client, mock = make_tbank_client()
        mock.next_payment_id = payment_id
        tbank = TBankClient(
            terminal_key="test-tbank-terminal",
            password="test-tbank-password",
            sandbox=True,
            client=http_client,
        )
        try:
            invoice = await create_invoice(
                session,
                project_id=project.id,
                amount_minor=20_000,
                idempotency_key=f"inv-ratio-{suffix}",
                settings=_pay_settings(),
                client=tbank,
                initiative_id=initiative.id,
            )
            await confirm_payment(
                session,
                psp_payment_id=invoice.psp_payment_id or payment_id,
                amount_minor=20_000,
                idempotency_key=f"cfm-ratio-{suffix}",
            )
            await create_cost_attribution(
                session,
                initiative_id=initiative.id,
                task_id=task.id,
                kind="model",
                amount_minor=5_000,
                actor_id="owner",
            )
            await session.commit()
        finally:
            await http_client.aclose()

    async with factory() as session:
        result = await commercial_ai_cost_aggregate(session)

    assert result["revenue_minor"] == revenue_before + 20_000
    assert result["total_minor"] == cost_before + 5_000
    assert result["ratio"] is not None
    assert result["ratio"] == pytest.approx(
        result["total_minor"] / result["revenue_minor"]
    )
    assert result["threshold_bps"] == 2500
    expected_breach = result["ratio"] > (result["threshold_bps"] / 10_000)
    assert result["breach"] is expected_breach
    assert result["revenue"] == result["revenue_minor"]
    assert result["ai_cost"] == result["total_minor"]
    assert result["margin"] == result["revenue_minor"] - result["total_minor"]
    assert isinstance(result["refunds"], int)
    assert isinstance(result["pipeline"], int)


@pytest.mark.asyncio
async def test_commercial_aggregate_economics_get_tool():
    """SPEC-13: economics.commercial_ai_cost.get returns ratio + threshold fields."""
    factory = get_session_factory()
    async with factory() as session:
        ctx = SimpleNamespace(session=session)
        gw = await execute_economics_commercial_ai_cost_get(ctx, {})
    assert gw.status == "ok"
    body = gw.result
    assert body is not None
    assert "ratio" in body
    assert "threshold_bps" in body
    assert "revenue_minor" in body
    assert "breach" in body
    assert body["threshold_bps"] == get_settings().commercial_ai_cost_ratio_threshold_bps
    for key in (
        "revenue",
        "margin",
        "ai_cost",
        "cac",
        "conversion",
        "pipeline",
        "refunds",
        "payback",
        "capital_efficiency",
        "development_cost_per_delivery",
    ):
        assert key in body
        assert isinstance(body[key], (int, float))
