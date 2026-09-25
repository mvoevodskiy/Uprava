"""Commercial proposals Wave 0 stubs (SPEC-15).

proposal.* Gateway tools create Approval-gated CEO proposals.
Unskip when proposals domain + executors land (plan 07-13).
Skip reason locked: `M7 Wave 0 stub — unskip in later plan`
"""

from __future__ import annotations

import pytest

_SKIP = pytest.mark.skip(reason="M7 Wave 0 stub — unskip in later plan")


@_SKIP
@pytest.mark.asyncio
async def test_proposals_create_requires_approval():
    """proposal.create returns approval_required for investment/scale (SPEC-15)."""
    assert False, "unskip in plan 07-13"


@_SKIP
@pytest.mark.asyncio
async def test_proposals_apply_after_approve():
    """Approved proposal applies side effects via Gateway (SPEC-15)."""
    assert False, "unskip in plan 07-13"
