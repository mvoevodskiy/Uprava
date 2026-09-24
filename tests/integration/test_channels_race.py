"""Messenger vs Web Approve race Wave 0 stubs (SPEC-4 / T-6-07).

Unskip when §46 conflict path is wired through messenger callbacks (plan 06-06).
Skip reason locked: `M5 Wave 0 stub — unskip in later plan`
"""

from __future__ import annotations

import pytest

_SKIP = pytest.mark.skip(reason="M5 Wave 0 stub — unskip in later plan")


@_SKIP
@pytest.mark.asyncio
async def test_channels_race_one_winner_on_conflict():
    """Messenger Approve + Web Reject race → one winner (SPEC-4 / §46)."""
    assert False, "unskip in plan 06-06"
