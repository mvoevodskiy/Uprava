"""OWNER_SPONSORED_COMMERCIAL path (SPEC-03 / D-02 / D-07).

Sponsored path skips opportunity discovery (skip_opportunity) but still
gates investment via Owner Approval.
"""

from __future__ import annotations

import asyncio
import os
import uuid

import pytest

os.environ.setdefault("OWNER_API_TOKEN", "dev-owner-token")
os.environ.setdefault(
    "DATABASE_URL", "postgresql+asyncpg://uprava:uprava@127.0.0.1:5434/uprava"
)
os.environ.setdefault(
    "DATABASE_URL_SYNC",
    "postgresql+psycopg://uprava:uprava@127.0.0.1:5434/uprava",
)
os.environ.setdefault("REDIS_URL", "redis://127.0.0.1:6381/0")

from apps.api.settings import get_settings
from domain.tasks.state_machine import TaskStatus
from orchestration.langgraph.commercial.orchestrator import run_commercial_orchestrator
from orchestration.runtime.service import _SUPPORTED_INITIATIVE_TYPES


@pytest.mark.asyncio
async def test_commercial_sponsored_skips_opportunity():
    """OWNER_SPONSORED_COMMERCIAL enters with skip_opportunity (SPEC-03 / D-02)."""
    assert "OWNER_SPONSORED_COMMERCIAL" in _SUPPORTED_INITIATIVE_TYPES
    assert "AUTONOMOUS_COMMERCIAL" in _SUPPORTED_INITIATIVE_TYPES

    settings = get_settings()
    cancel = asyncio.Event()
    waiting = await run_commercial_orchestrator(
        task_id=uuid.uuid4(),
        task_run_id=uuid.uuid4(),
        agent_id=uuid.uuid4(),
        enable_external_read=False,
        settings=settings,
        cancel_flag=cancel,
        skip_opportunity=True,
        thesis="Owner thesis: dogfood self-mod tooling",
    )
    assert waiting["status"] == TaskStatus.WAITING_APPROVAL.value
    assert waiting.get("opportunity_skipped") is True
    assert waiting.get("debate_complete") is True
    assert len(waiting.get("research_task_run_ids") or []) == 3


@pytest.mark.asyncio
async def test_commercial_sponsored_still_requires_investment_approval():
    """Sponsored path still gates investment via Approval (SPEC-03)."""
    settings = get_settings()
    cancel = asyncio.Event()
    task_id = uuid.uuid4()
    task_run_id = uuid.uuid4()
    agent_id = uuid.uuid4()

    waiting = await run_commercial_orchestrator(
        task_id=task_id,
        task_run_id=task_run_id,
        agent_id=agent_id,
        enable_external_read=False,
        settings=settings,
        cancel_flag=cancel,
        skip_opportunity=True,
        thesis="sponsored hypothesis needs Owner gate",
    )
    assert waiting["status"] == TaskStatus.WAITING_APPROVAL.value
    assert (waiting.get("interrupt_payload") or {}).get("kind") == "ceo_proposal"

    approved = await run_commercial_orchestrator(
        task_id=task_id,
        task_run_id=task_run_id,
        agent_id=agent_id,
        enable_external_read=False,
        settings=settings,
        cancel_flag=cancel,
        resume_value={
            "approved": True,
            "proposal_hash": waiting.get("proposal_hash"),
        },
    )
    assert approved["status"] == TaskStatus.SUCCEEDED.value
    assert approved.get("proposal_approved") is True
    assert approved.get("investment_active") is True
    assert approved.get("investment_denied") is not True
