"""Coding merge gates Wave 0 stubs (CODE-04 / D-22/D-23).

Unskip when merge + Approvals wiring lands (plan 05-12). Skip reason locked:
`M4 Wave 0 stub — unskip in later plan`
"""

from __future__ import annotations

import pytest

_SKIP = pytest.mark.skip(reason="M4 Wave 0 stub — unskip in later plan")


@_SKIP
@pytest.mark.asyncio
async def test_coding_merge_implementation_auto_without_approval():
    """IMPLEMENTATION stage merge auto without Approval OK (CODE-04 / D-22)."""
    assert False, "unskip in plan 05-12"


@_SKIP
@pytest.mark.asyncio
async def test_coding_merge_acceptance_blocked_without_approval():
    """ACCEPTANCE/DELIVERY merge without Approval blocked (CODE-04 / D-23)."""
    assert False, "unskip in plan 05-12"


@_SKIP
@pytest.mark.asyncio
async def test_coding_merge_acceptance_allowed_with_approval():
    """ACCEPTANCE/DELIVERY merge with Approval allowed (CODE-04 / D-23)."""
    assert False, "unskip in plan 05-12"
