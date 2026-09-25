"""Commercial research + debate Wave 0 stubs (SPEC-02).

Three separate research TaskRuns + debate before investment Approval.
Unskip when commercial orchestrator research/debate nodes land (plan 07-07).
Skip reason locked: `M7 Wave 0 stub — unskip in later plan`
"""

from __future__ import annotations

import pytest

_SKIP = pytest.mark.skip(reason="M7 Wave 0 stub — unskip in later plan")


@_SKIP
@pytest.mark.asyncio
async def test_commercial_research_three_task_runs():
    """Research uses three separate TaskRuns, not one multi-persona call (SPEC-02 / D-05)."""
    assert False, "unskip in plan 07-07"


@_SKIP
@pytest.mark.asyncio
async def test_commercial_debate_before_investment_approval():
    """Debate completes before CEO investment Approval interrupt (SPEC-02)."""
    assert False, "unskip in plan 07-07"
