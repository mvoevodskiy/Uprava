"""Shop wizard via Gateway Wave 0 stubs (CHAT-02 / T-6-05).

Unskip when wizard → initiative.create Gateway path lands (plan 06-07).
Skip reason locked: `M5 Wave 0 stub — unskip in later plan`
"""

from __future__ import annotations

import pytest

_SKIP = pytest.mark.skip(reason="M5 Wave 0 stub — unskip in later plan")


@_SKIP
@pytest.mark.asyncio
async def test_channel_wizard_owner_directed_gateway():
    """OWNER_DIRECTED wizard completes via Gateway initiative.create (CHAT-02)."""
    assert False, "unskip in plan 06-07"


@_SKIP
@pytest.mark.asyncio
async def test_channel_wizard_client_delivery_gateway():
    """CLIENT_DELIVERY × sources completes via Gateway (CHAT-02)."""
    assert False, "unskip in plan 06-07"


@_SKIP
@pytest.mark.asyncio
async def test_channel_wizard_autonomous_reject_gateway():
    """autonomous_pipeline via messenger is rejected before Gateway write (CHAT-02)."""
    assert False, "unskip in plan 06-07"
