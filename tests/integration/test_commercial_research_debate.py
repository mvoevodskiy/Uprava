"""Commercial research + debate (SPEC-02 / D-05 / D-06 / D-07).

Three separate research TaskRuns + debate before investment Approval.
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
from orchestration.langgraph.commercial.investment import (
    deny_investment_without_approval,
)
from orchestration.langgraph.commercial.orchestrator import run_commercial_orchestrator
from orchestration.langgraph.commercial.research import run_research


@pytest.mark.asyncio
async def test_commercial_research_three_task_runs():
    """Research uses three separate TaskRuns, not one multi-persona call (SPEC-02 / D-05)."""
    settings = get_settings()
    out = await run_research(
        task_id=str(uuid.uuid4()),
        agent_id=str(uuid.uuid4()),
        thesis="B2B invoice automation niche",
        settings=settings,
    )
    ids = out.get("research_task_run_ids") or []
    assert len(ids) == 3
    assert len(set(ids)) == 3
    assert out.get("synthesis")
    assert out.get("synthesis_task_run_id")
    assert out.get("synthesis_task_run_id") not in ids


@pytest.mark.asyncio
async def test_commercial_debate_before_investment_approval():
    """Debate completes before CEO investment Approval interrupt (SPEC-02)."""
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
        skip_opportunity=False,
        thesis="marketplace lead-gen hypothesis",
    )
    assert waiting["status"] == TaskStatus.WAITING_APPROVAL.value
    assert waiting.get("debate_complete") is True
    assert len(waiting.get("research_task_run_ids") or []) == 3
    interrupt = waiting.get("interrupt_payload") or {}
    assert interrupt.get("kind") == "ceo_proposal"
    assert interrupt.get("proposal_hash")
    assert waiting.get("investment_active") is not True

    # Investment without Approval must deny (D-07 / T-07-07-ELEV).
    denied = deny_investment_without_approval(
        proposal_approved=False,
        proposal_hash=None,
    )
    assert denied is not None
    assert denied.get("investment_denied") is True

    rejected = await run_commercial_orchestrator(
        task_id=task_id,
        task_run_id=task_run_id,
        agent_id=agent_id,
        enable_external_read=False,
        settings=settings,
        cancel_flag=cancel,
        resume_value={
            "approved": False,
            "proposal_hash": waiting.get("proposal_hash"),
        },
    )
    assert rejected["status"] == TaskStatus.FAILED.value
    assert rejected.get("investment_denied") is True or "approval" in (
        rejected.get("error") or ""
    ).lower()
