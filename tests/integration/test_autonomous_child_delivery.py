"""Autonomous → child CLIENT_DELIVERY Wave 0 stubs (SPEC-04 / SPEC-05 / SPEC-07).

Paid AUTONOMOUS creates/starts child CLIENT_DELIVERY after payment confirm.
Unskip when delivery gate + child spawn land (plan 07-08).
Skip reason locked: `M7 Wave 0 stub — unskip in later plan`
"""

from __future__ import annotations

import pytest

_SKIP = pytest.mark.skip(reason="M7 Wave 0 stub — unskip in later plan")


@_SKIP
@pytest.mark.asyncio
async def test_autonomous_child_delivery_spawned_after_paid():
    """After paid, AUTONOMOUS spawns child CLIENT_DELIVERY Task (SPEC-04)."""
    assert False, "unskip in plan 07-08"


@_SKIP
@pytest.mark.asyncio
async def test_autonomous_child_delivery_denied_before_paid():
    """Before paid, child CLIENT_DELIVERY is not started (SPEC-05 / SPEC-07)."""
    assert False, "unskip in plan 07-08"
