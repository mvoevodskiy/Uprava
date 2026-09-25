"""Commercial §29 E2E (SPEC-01 / SPEC-06 / SPEC-18).

Happy path with mocked LLM through Approval+investment (07-07).
Full payment/delivery/dogfood unskip remains plan 07-11/07-12.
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
from orchestration.langgraph.commercial.sales import SALES_TOOL_BY_CHANNEL

_SKIP_FULL = pytest.mark.skip(reason="M7 Wave 0 stub — unskip in later plan")


@pytest.mark.asyncio
async def test_commercial_e2e_approval_investment_mocked():
    """§29 path through research→debate→Approval→investment (mocked LLM)."""
    assert "telegram.send" in SALES_TOOL_BY_CHANNEL.values()
    assert "avito.send" in SALES_TOOL_BY_CHANNEL.values()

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
        thesis="§29 e2e mocked commercial loop",
    )
    assert waiting["status"] == TaskStatus.WAITING_APPROVAL.value
    assert waiting.get("proposal_hash")

    done = await run_commercial_orchestrator(
        task_id=task_id,
        task_run_id=task_run_id,
        agent_id=agent_id,
        enable_external_read=False,
        settings=settings,
        cancel_flag=cancel,
        resume_value=True,
    )
    assert done["status"] == TaskStatus.SUCCEEDED.value
    assert done.get("investment_active") is True
    # Unpaid AUTONOMOUS: delivery_gate denies child spawn (SPEC-07); economics still runs
    handoff = done.get("child_delivery_handoff") or {}
    assert handoff.get("denied") is True
    assert handoff.get("ready") is False
    assert done.get("scale_proposal", {}).get("requires_owner_approval") is True


@_SKIP_FULL
@pytest.mark.asyncio
async def test_commercial_e2e_section29_happy_path_mocked():
    """§29 autonomous commercial happy path with mocked LLM/PSP (SPEC-01/06)."""
    assert False, "unskip in plan 07-12"


@pytest.mark.asyncio
async def test_commercial_e2e_dogfood_trace_stub():
    """SPEC-18 dogfood covered by test_commercial_dogfood (07-11); keep e2e pointer."""
    from orchestration.langgraph.commercial.dogfood import (
        dogfood_artifact_complete,
        is_dogfood_objective,
    )

    assert is_dogfood_objective("dogfood: self-mod Управа")
    assert dogfood_artifact_complete(
        {
            "mr_iid": 1,
            "initiative_id": "i",
            "task_id": "t",
            "approval_id": "a",
        }
    )
    # Full runnable path (MR + Approval gate) lives in test_commercial_dogfood.py
    import tests.integration.test_commercial_dogfood as dogfood_mod

    assert hasattr(dogfood_mod, "test_commercial_dogfood_sponsored_mr_approval_gate")

