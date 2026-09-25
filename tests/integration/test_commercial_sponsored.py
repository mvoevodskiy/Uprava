"""OWNER_SPONSORED_COMMERCIAL Wave 0 stubs (SPEC-03).

Sponsored path skips opportunity discovery (skip_opportunity).
Unskip when commercial orchestrator sponsored entry lands (plan 07-07).
Skip reason locked: `M7 Wave 0 stub — unskip in later plan`
"""

from __future__ import annotations

import pytest

_SKIP = pytest.mark.skip(reason="M7 Wave 0 stub — unskip in later plan")


@_SKIP
@pytest.mark.asyncio
async def test_commercial_sponsored_skips_opportunity():
    """OWNER_SPONSORED_COMMERCIAL enters with skip_opportunity (SPEC-03 / D-02)."""
    assert False, "unskip in plan 07-07"


@_SKIP
@pytest.mark.asyncio
async def test_commercial_sponsored_still_requires_investment_approval():
    """Sponsored path still gates investment via Approval (SPEC-03)."""
    assert False, "unskip in plan 07-07"
