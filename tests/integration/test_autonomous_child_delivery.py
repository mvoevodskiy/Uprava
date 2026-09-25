"""Autonomous → child CLIENT_DELIVERY (SPEC-04 / SPEC-05 / SPEC-07).

Paid AUTONOMOUS creates/starts child CLIENT_DELIVERY via system path
(client_source=autonomous_pipeline). parent_initiative_id is best-effort.
"""

from __future__ import annotations

import os
import uuid

import pytest
from sqlalchemy import select

os.environ.setdefault("OWNER_API_TOKEN", "dev-owner-token")
os.environ.setdefault(
    "DATABASE_URL", "postgresql+asyncpg://uprava:uprava@127.0.0.1:5434/uprava"
)
os.environ.setdefault(
    "DATABASE_URL_SYNC",
    "postgresql+psycopg://uprava:uprava@127.0.0.1:5434/uprava",
)

from domain.initiatives.enums import ClientSource, InitiativeType
from domain.initiatives.seed_profiles import seed_profiles
from domain.initiatives.service import (
    ValidationError,
    create_autonomous_pipeline_child,
    create_initiative,
)
from domain.payments.models import ProjectPaymentStatus
from orchestration.langgraph.commercial.delivery_gate import evaluate_delivery_gate
from storage.db.models import Project
from storage.db.session import get_session_factory


@pytest.mark.asyncio
async def test_autonomous_child_delivery_spawned_after_paid():
    """After paid, system path spawns child CLIENT_DELIVERY (SPEC-04 / D-23/D-24)."""
    factory = get_session_factory()
    suffix = uuid.uuid4().hex[:8]
    async with factory() as session:
        await seed_profiles(session)
        parent = await create_initiative(
            session,
            name=f"auto-parent-{suffix}",
            initiative_type=InitiativeType.AUTONOMOUS_COMMERCIAL.value,
            actor_id="system",
        )
        parent_project = (
            await session.execute(
                select(Project).where(Project.initiative_id == parent.id)
            )
        ).scalar_one()
        parent_project.payment_status = ProjectPaymentStatus.PAID.value
        await session.commit()

        # Gate on parent allows after paid
        gate = evaluate_delivery_gate(
            initiative_type=parent.initiative_type,
            payment_status=parent_project.payment_status,
        )
        assert gate.allowed is True

        child = await create_autonomous_pipeline_child(
            session,
            name=f"auto-child-{suffix}",
            actor_id="system",
            parent_initiative_id=parent.id,
            mark_project_paid=True,
        )
        assert child.initiative_type == InitiativeType.CLIENT_DELIVERY.value
        assert child.client_source == ClientSource.AUTONOMOUS_PIPELINE.value
        assert child.parent_initiative_id == parent.id

        child_project = (
            await session.execute(
                select(Project).where(Project.initiative_id == child.id)
            )
        ).scalar_one()
        assert child_project.payment_status == ProjectPaymentStatus.PAID.value

        child_gate = evaluate_delivery_gate(
            initiative_type=child.initiative_type,
            client_source=child.client_source,
            payment_status=child_project.payment_status,
        )
        assert child_gate.allowed is True

        # D-24: without parent_initiative_id still succeeds
        orphan = await create_autonomous_pipeline_child(
            session,
            name=f"auto-orphan-{suffix}",
            actor_id="system",
            parent_initiative_id=None,
            mark_project_paid=True,
        )
        assert orphan.client_source == ClientSource.AUTONOMOUS_PIPELINE.value
        assert orphan.parent_initiative_id is None


@pytest.mark.asyncio
async def test_autonomous_child_delivery_denied_before_paid():
    """Before paid, child CLIENT_DELIVERY coding is denied; Owner create rejected (SPEC-05/07)."""
    gate = evaluate_delivery_gate(
        initiative_type=InitiativeType.AUTONOMOUS_COMMERCIAL.value,
        payment_status=ProjectPaymentStatus.UNPAID.value,
    )
    assert gate.allowed is False
    assert gate.code == "payment_required"

    child_gate = evaluate_delivery_gate(
        initiative_type=InitiativeType.CLIENT_DELIVERY.value,
        client_source=ClientSource.AUTONOMOUS_PIPELINE.value,
        payment_status=ProjectPaymentStatus.UNPAID.value,
    )
    assert child_gate.allowed is False

    # Owner/manual path must not create autonomous_pipeline (D-23 / T-07-08-TAMPER)
    factory = get_session_factory()
    async with factory() as session:
        await seed_profiles(session)
        with pytest.raises(ValidationError, match="system-path only"):
            await create_initiative(
                session,
                name=f"spoof-{uuid.uuid4().hex[:8]}",
                initiative_type=InitiativeType.CLIENT_DELIVERY.value,
                actor_id="owner",
                client_source=ClientSource.AUTONOMOUS_PIPELINE.value,
            )
