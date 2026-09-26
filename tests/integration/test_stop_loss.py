"""Commercial stop-loss integration tests (SPEC-14) — plan 07-13.

Hard-block when commercial ratio / budget breach trips stop-loss.
Clear hard-block only after Owner Approval override.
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

from apps.api.settings import Settings, get_settings
from domain.approvals.service import resolve_approve
from domain.economics.stop_loss import evaluate_commercial_stop_loss, set_commercial_hard_block
from domain.initiatives.seed_profiles import seed_profiles
from domain.initiatives.service import create_cost_attribution, create_initiative
from domain.proposals.models import Proposal
from governance.policy_service import hard_kill_applies, kill_flags_from_settings
from storage.db.models import Initiative, Project, Task
from storage.db.session import get_session_factory


def _settings(**overrides: object) -> Settings:
    get_settings.cache_clear()
    base = dict(
        owner_api_token="dev-owner-token",
        tbank_sandbox=True,
        tbank_terminal_key="test-tbank-terminal",
        tbank_password="test-tbank-password",
        commercial_ai_cost_ratio_threshold_bps=2500,
        commercial_external_spend_blocked=False,
        commercial_hard_budget_minor=0,
        disable_all_external_writes=False,
        disable_financial_actions=False,
        disable_outbound_network=False,
        disable_payments=False,
        disable_workers=False,
        disable_self_modification=False,
        disable_production_deploy=False,
    )
    base.update(overrides)
    s = Settings(**base)  # type: ignore[arg-type]
    get_settings.cache_clear()

    import apps.api.settings as settings_mod

    settings_mod.get_settings = lambda: s  # type: ignore[assignment]
    # Clear durable Redis kill left by prior runs / WR-02 persist (test isolation)
    set_commercial_hard_block(s, bool(base.get("commercial_external_spend_blocked", False)))
    return s


@pytest.mark.asyncio
async def test_stop_loss_hard_blocks_on_breach():
    """Stop-loss hard-blocks commercial spend on threshold breach (SPEC-14)."""
    suffix = uuid.uuid4().hex[:8]
    settings = _settings(commercial_hard_budget_minor=50_000)
    factory = get_session_factory()
    async with factory() as session:
        await seed_profiles(session)
        initiative = await create_initiative(
            session,
            name=f"stop-loss-{suffix}",
            initiative_type="AUTONOMOUS_COMMERCIAL",
            actor_id="owner",
        )
        project = (
            await session.execute(
                select(Project).where(Project.initiative_id == initiative.id)
            )
        ).scalar_one()
        task = Task(
            project_id=project.id,
            title=f"cost-{suffix}",
            status="CREATED",
            correlation_id=uuid.uuid4(),
        )
        session.add(task)
        await session.flush()

        # Spend above hard budget → breach even with zero revenue
        await create_cost_attribution(
            session,
            initiative_id=initiative.id,
            task_id=task.id,
            kind="model",
            amount_minor=100_000,
            actor_id="owner",
            commit=False,
        )
        await session.flush()

        result = await evaluate_commercial_stop_loss(
            session, settings=settings, initiative_id=initiative.id
        )
        await session.commit()

        assert result["breached"] is True
        assert result["commercial_external_spend_blocked"] is True
        assert settings.commercial_external_spend_blocked is True
        assert result["proposal_id"] is not None
        assert result["approval_id"] is not None

        flags = kill_flags_from_settings(settings)
        assert flags["commercial_external_spend_blocked"] is True
        assert hard_kill_applies(settings, "payment.create_invoice") is True
        assert hard_kill_applies(settings, "spend_above_limit") is True
        assert hard_kill_applies(settings, "avito.send") is True

        initiative = await session.get(Initiative, initiative.id)
        assert initiative is not None
        assert initiative.status == "soft_hold"

        proposal = await session.get(Proposal, uuid.UUID(result["proposal_id"]))
        assert proposal is not None
        assert proposal.proposal_type == "pause"
        assert proposal.status == "pending_approval"


@pytest.mark.asyncio
async def test_stop_loss_clears_after_owner_override():
    """Owner override / proposal clears stop-loss block (SPEC-14)."""
    suffix = uuid.uuid4().hex[:8]
    settings = _settings(commercial_hard_budget_minor=10_000)
    factory = get_session_factory()
    async with factory() as session:
        # Cancel stale pending stop-loss proposals from prior tests (idempotency SoT)
        from domain.approvals.states import ApprovalStatus
        from domain.proposals.models import ProposalStatus
        from domain.proposals.service import find_open_stop_loss_proposal
        from storage.db.models import Approval

        while True:
            stale = await find_open_stop_loss_proposal(session)
            if stale is None:
                break
            stale.status = ProposalStatus.CANCELLED.value
            if stale.approval_id:
                approval = await session.get(Approval, stale.approval_id)
                if approval is not None and approval.status == ApprovalStatus.PENDING.value:
                    approval.status = ApprovalStatus.REJECTED.value
            await session.flush()

        from domain.economics.stop_loss import set_commercial_hard_block

        set_commercial_hard_block(settings, False)

        await seed_profiles(session)
        initiative = await create_initiative(
            session,
            name=f"stop-clear-{suffix}",
            initiative_type="OWNER_SPONSORED_COMMERCIAL",
            actor_id="owner",
        )
        project = (
            await session.execute(
                select(Project).where(Project.initiative_id == initiative.id)
            )
        ).scalar_one()
        task = Task(
            project_id=project.id,
            title=f"cost-clear-{suffix}",
            status="CREATED",
            correlation_id=uuid.uuid4(),
        )
        session.add(task)
        await session.flush()
        # Avoid write-hook evaluate creating a proposal before we reset blocked flag
        from domain.economics.stop_loss import set_commercial_hard_block

        set_commercial_hard_block(settings, False)
        await create_cost_attribution(
            session,
            initiative_id=initiative.id,
            task_id=task.id,
            kind="model",
            amount_minor=50_000,
            actor_id="owner",
            commit=False,
        )
        # Reset if write-hook already tripped against dirty aggregate
        set_commercial_hard_block(settings, False)
        trip = await evaluate_commercial_stop_loss(
            session,
            settings=settings,
            initiative_id=initiative.id,
            force=True,
        )
        await session.commit()
        assert settings.commercial_external_spend_blocked is True
        assert trip["approval_id"] is not None
        assert trip["proposal_id"] is not None

        proposal = await session.get(Proposal, uuid.UUID(trip["proposal_id"]))
        assert proposal is not None
        assert proposal.initiative_id == initiative.id

        approval_id = uuid.UUID(trip["approval_id"])
        from storage.repositories import approvals as approvals_repo

        approval = await approvals_repo.get_approval(session, approval_id)
        assert approval is not None
        assert approval.status == "PENDING"
        await resolve_approve(
            session,
            approval_id=approval.id,
            version=approval.version,
            actor_id="owner",
            settings=settings,
        )
        proposal.status = ProposalStatus.APPROVED.value
        await session.flush()
        from domain.proposals.service import execute_proposal

        await execute_proposal(
            session,
            proposal_id=proposal.id,
            actor_id="owner",
            approved_approval_id=approval.id,
        )
        await session.commit()

        assert settings.commercial_external_spend_blocked is False
        assert hard_kill_applies(settings, "payment.create_invoice") is False

        await session.refresh(initiative)
        assert initiative.status == "paused"
