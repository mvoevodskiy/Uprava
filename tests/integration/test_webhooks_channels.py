"""Public TG/VK webhooks Wave 0 stubs (SPEC-8 / T-6-04).

Unskip when /v1/webhooks/telegram|vk land (plan 06-05).
Skip reason locked: `M5 Wave 0 stub — unskip in later plan`
"""

from __future__ import annotations

import pytest

_SKIP = pytest.mark.skip(reason="M5 Wave 0 stub — unskip in later plan")


@_SKIP
@pytest.mark.asyncio
async def test_webhooks_channels_webhook_invalid_sig():
    """Invalid Telegram/VK webhook signature → 4xx (SPEC-8)."""
    assert False, "unskip in plan 06-05"


@_SKIP
@pytest.mark.asyncio
async def test_webhooks_channels_vk_confirmation():
    """VK confirmation challenge returns plain-text confirmation string (SPEC-8)."""
    assert False, "unskip in plan 06-05"
