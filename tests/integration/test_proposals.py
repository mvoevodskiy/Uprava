"""Commercial proposals integration tests (SPEC-15) — plan 07-13.

proposal.* Gateway tools create Approval-gated CEO proposals (scale|pivot|close).
"""

from __future__ import annotations

import os
import uuid
from types import SimpleNamespace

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

from apps.api.settings import Settings, get_settings
from domain.approvals.service import resolve_approve
from domain.initiatives.seed_profiles import seed_profiles
from domain.initiatives.service import create_initiative
from domain.proposals.models import Proposal
from domain.tools.executors.proposals import (
    execute_proposal_apply,
    execute_proposal_create,
    execute_proposal_get,
    execute_proposal_list,
)
from storage.db.models import Project
from storage.db.session import get_session_factory
from storage.repositories import approvals as approvals_repo


def _settings(**overrides: object) -> Settings:
    get_settings.cache_clear()
    base = dict(
        owner_api_token="dev-owner-token",
        disable_all_external_writes=False,
        disable_financial_actions=False,
        commercial_external_spend_blocked=False,
    )
    base.update(overrides)
    s = Settings(**base)  # type: ignore[arg-type]
    import apps.api.settings as settings_mod

    settings_mod.get_settings = lambda: s  # type: ignore[assignment]
    return s


def _ctx(session, settings: Settings) -> SimpleNamespace:
    return SimpleNamespace(
        session=session,
        settings=settings,
        subject=SimpleNamespace(type="owner", id="owner"),
        policy=None,
    )


@pytest.mark.asyncio
async def test_proposals_create_requires_approval():
    """proposal.create returns approval_required for investment/scale (SPEC-15)."""
    suffix = uuid.uuid4().hex[:8]
    settings = _settings()
    factory = get_session_factory()
    async with factory() as session:
        await seed_profiles(session)
        initiative = await create_initiative(
            session,
            name=f"prop-scale-{suffix}",
            initiative_type="AUTONOMOUS_COMMERCIAL",
            actor_id="owner",
        )
        ctx = _ctx(session, settings)
        for ptype in ("scale", "pivot", "close"):
            gw = await execute_proposal_create(
                ctx,
                {
                    "initiative_id": str(initiative.id),
                    "proposal_type": ptype,
                    "thesis": f"{ptype} thesis {suffix}",
                    "risks": ["market"],
                    "budget": {"amount_minor": 100_000},
                    "success": "metrics green",
                    "stop": "ratio breach",
                },
            )
            assert gw.status == "approval_required", ptype
            assert gw.approval_id is not None
            assert gw.constraints.get("proposal_id")

        listed = await execute_proposal_list(ctx, {"limit": 50})
        assert listed.status == "ok"
        types = {item["proposal_type"] for item in (listed.result or {}).get("items", [])}
        assert {"scale", "pivot", "close"} <= types


@pytest.mark.asyncio
async def test_proposals_apply_after_approve():
    """Approved proposal applies side effects via Gateway (SPEC-15)."""
    suffix = uuid.uuid4().hex[:8]
    settings = _settings()
    factory = get_session_factory()
    async with factory() as session:
        await seed_profiles(session)
        initiative = await create_initiative(
            session,
            name=f"prop-apply-{suffix}",
            initiative_type="OWNER_SPONSORED_COMMERCIAL",
            actor_id="owner",
        )
        project = (
            await session.execute(
                select(Project).where(Project.initiative_id == initiative.id)
            )
        ).scalar_one()
        assert project.status == "active"

        ctx = _ctx(session, settings)
        created = await execute_proposal_create(
            ctx,
            {
                "initiative_id": str(initiative.id),
                "proposal_type": "close",
                "thesis": f"close {suffix}",
                "clear_hard_block": True,
            },
        )
        assert created.status == "approval_required"
        proposal_id = uuid.UUID(created.constraints["proposal_id"])
        approval_id = created.approval_id
        assert approval_id is not None

        got = await execute_proposal_get(ctx, {"proposal_id": str(proposal_id)})
        assert got.status == "ok"
        assert (got.result or {}).get("proposal_type") == "close"
        assert (got.result or {}).get("status") == "pending_approval"

        approval = await approvals_repo.get_approval(session, approval_id)
        assert approval is not None
        await resolve_approve(
            session,
            approval_id=approval.id,
            version=approval.version,
            actor_id="owner",
            settings=settings,
        )
        await session.commit()

        applied = await execute_proposal_apply(
            ctx,
            {
                "proposal_id": str(proposal_id),
                "approved_approval_id": str(approval_id),
            },
        )
        assert applied.status == "ok"
        assert (applied.result or {}).get("status") == "executed"

        await session.refresh(initiative)
        assert initiative.status == "closed"
        proposal = await session.get(Proposal, proposal_id)
        assert proposal is not None
        assert proposal.status == "executed"
