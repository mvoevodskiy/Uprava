"""Gateway coding tools Wave 0 stubs (SPEC kill / D-25).

Unskip when coding/browser/preview tools leave NOT_IMPLEMENTED (plan 05-08).
Skip reason locked: `M4 Wave 0 stub — unskip in later plan`
"""

from __future__ import annotations

import pytest

_SKIP = pytest.mark.skip(reason="M4 Wave 0 stub — unskip in later plan")


@_SKIP
@pytest.mark.asyncio
async def test_gateway_coding_live_tools_not_not_implemented():
    """coding/browser/preview tools not NOT_IMPLEMENTED when enable_coding_workers."""
    assert False, "unskip in plan 05-08"


@_SKIP
@pytest.mark.asyncio
async def test_gateway_coding_disabled_deny_no_container():
    """enable_coding_workers false → deny and no container (SPEC kill / D-25)."""
    assert False, "unskip in plan 05-08"
