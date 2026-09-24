"""Approval alerts + daily brief Wave 0 stubs (SPEC-11).

Unskip when brief tick + approve/deny alerts land (plan 06-08).
Skip reason locked: `M5 Wave 0 stub — unskip in later plan`
"""

from __future__ import annotations

import pytest

_SKIP = pytest.mark.skip(reason="M5 Wave 0 stub — unskip in later plan")


@_SKIP
@pytest.mark.asyncio
async def test_channel_brief_idempotent_slot():
    """brief.daily:{day}:{slot} tick is idempotent (SPEC-11 / D-12)."""
    assert False, "unskip in plan 06-08"


@_SKIP
@pytest.mark.asyncio
async def test_channel_brief_alert_on_approve_deny():
    """Owner alert fires on approval approve/deny (SPEC-11)."""
    assert False, "unskip in plan 06-08"
