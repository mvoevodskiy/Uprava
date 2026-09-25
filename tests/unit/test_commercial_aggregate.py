"""Unit tests — commercial AI cost aggregate exclusion (COST-02, D-12).

Threat: T-03-03 — OWNER_DIRECTED / INTERNAL_CAPABILITY must not poison commercial totals.
"""

from __future__ import annotations

import os
import uuid

import pytest

# Ensure settings load against compose Postgres (same ports as integration suite).
os.environ.setdefault("OWNER_API_TOKEN", "dev-owner-token")
os.environ.setdefault(
    "DATABASE_URL", "postgresql+asyncpg://uprava:uprava@127.0.0.1:5434/uprava"
)
os.environ.setdefault(
    "DATABASE_URL_SYNC",
    "postgresql+psycopg://uprava:uprava@127.0.0.1:5434/uprava",
)

from domain.initiatives.enums import COMMERCIAL_TYPES, InitiativeType
from domain.initiatives.seed_profiles import seed_profiles
from domain.initiatives.service import (
    ValidationError,
    commercial_ai_cost_aggregate,
    compute_margin,
    create_cost_attribution,
    create_initiative,
)
from storage.db.models import Project, Task
from storage.db.session import get_session_factory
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
    """D-11–D-13: aggregate returns ratio=None (not computed / not stored)."""
    factory = get_session_factory()
    async with factory() as session:
        result = await commercial_ai_cost_aggregate(session)
    assert result["ratio"] is None
    assert result["currency"] == "RUB"
    assert "total_minor" in result
    assert "by_kind" in result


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
        assert after["ratio"] is None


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


_M7_SKIP = pytest.mark.skip(reason="M7 Wave 0 stub — unskip in later plan")


@_M7_SKIP
@pytest.mark.asyncio
async def test_commercial_aggregate_ratio_threshold_bps():
    """SPEC-13 / Phase 7: ratio computed server-side vs commercial_ai_cost_ratio_threshold_bps.

    Unskip when economics ratio lands (plan 07-09). Wave 0 extend stub.
    """
    assert False, "unskip in plan 07-09"


@_M7_SKIP
@pytest.mark.asyncio
async def test_commercial_aggregate_economics_get_tool():
    """SPEC-13: economics.commercial_ai_cost.get returns ratio + threshold fields.

    Unskip when aggregate ratio fields land (plan 07-09).
    """
    assert False, "unskip in plan 07-09"
