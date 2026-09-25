"""Commercial stop-loss Wave 0 stubs (SPEC-14).

Hard-block when commercial ratio / budget breach trips stop-loss.
Unskip when stop-loss tick lands (plan 07-13).
Skip reason locked: `M7 Wave 0 stub — unskip in later plan`
"""

from __future__ import annotations

import pytest

_SKIP = pytest.mark.skip(reason="M7 Wave 0 stub — unskip in later plan")


@_SKIP
@pytest.mark.asyncio
async def test_stop_loss_hard_blocks_on_breach():
    """Stop-loss hard-blocks commercial spend on threshold breach (SPEC-14)."""
    assert False, "unskip in plan 07-13"


@_SKIP
@pytest.mark.asyncio
async def test_stop_loss_clears_after_owner_override():
    """Owner override / proposal clears stop-loss block (SPEC-14)."""
    assert False, "unskip in plan 07-13"
