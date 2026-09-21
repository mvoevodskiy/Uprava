"""AgentRuntime M2 Wave 0 stubs (not-SoT + OWNER_DIRECTED).

Unskip in plan 04-07. Skip reason locked:
`M3 Wave 0 stub — unskip in later plan`
"""

from __future__ import annotations

import pytest

_SKIP = pytest.mark.skip(reason="M3 Wave 0 stub — unskip in later plan")


@_SKIP
@pytest.mark.asyncio
async def test_runtime_start_inspect_cancel_not_sot():
    """D-19: start/inspect/cancel; Task.status unchanged unless Gateway task.transition."""
    assert False, "unskip in plan 04-07"


@_SKIP
@pytest.mark.asyncio
async def test_owner_directed_happy_path():
    """OWNER_DIRECTED happy path via Runtime start."""
    assert False, "unskip in plan 04-07"


@_SKIP
@pytest.mark.asyncio
async def test_owner_directed_unsupported_type():
    """Non-OWNER_DIRECTED start → explicit unsupported / 4xx."""
    assert False, "unskip in plan 04-07"
