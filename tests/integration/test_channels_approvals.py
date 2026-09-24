"""Messenger approval cards Wave 0 stubs (CHAT-01 / T-6-01).

Unskip when notify + Approve/Reject → SoT land for TG and VK (plan 06-06).
Skip reason locked: `M5 Wave 0 stub — unskip in later plan`
"""

from __future__ import annotations

import pytest

_SKIP = pytest.mark.skip(reason="M5 Wave 0 stub — unskip in later plan")


@_SKIP
@pytest.mark.asyncio
async def test_channels_approvals_telegram_approve_reject_sot():
    """Telegram Approve/Reject cards drive Approvals SoT (CHAT-01)."""
    assert False, "unskip in plan 06-06"


@_SKIP
@pytest.mark.asyncio
async def test_channels_approvals_vk_approve_reject_parity():
    """VK Approve/Reject parity with Telegram cards (CHAT-01 / backlog 999.1)."""
    assert False, "unskip in plan 06-06"
