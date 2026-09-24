"""Gateway telegram.send / vk.send Wave 0 stubs (CHAT-03 / T-6-03).

Optional live smoke: set UPRAVA_MESSENGER_SMOKE=1 and reuse existing `lan` marker
(do not invent a new marker). Stub below stays skipped until Wave 0 unskip plans.

Unskip when Gateway channel executors + allowlist + kills land (plan 06-04).
Skip reason locked: `M5 Wave 0 stub — unskip in later plan`
"""

from __future__ import annotations

import pytest

_SKIP = pytest.mark.skip(reason="M5 Wave 0 stub — unskip in later plan")


@_SKIP
@pytest.mark.asyncio
async def test_gateway_channels_send_live_not_not_implemented():
    """telegram.send / vk.send leave NOT_IMPLEMENTED when enabled (CHAT-03)."""
    assert False, "unskip in plan 06-04"


@_SKIP
@pytest.mark.asyncio
async def test_gateway_channels_allowlist_enforced():
    """Peer allowlist blocks non-allowed destinations (CHAT-03 / D-07)."""
    assert False, "unskip in plan 06-04"


@_SKIP
@pytest.mark.asyncio
async def test_gateway_channels_kill_disable_telegram():
    """disable_telegram kill flag denies send and skips HTTP (CHAT-03)."""
    assert False, "unskip in plan 06-04"


@_SKIP
@pytest.mark.lan
@pytest.mark.asyncio
async def test_gateway_channels_messenger_smoke_lan():
    """Optional live TG/VK round-trip when UPRAVA_MESSENGER_SMOKE=1 + lan."""
    assert False, "unskip in plan 06-11 with live tokens"
