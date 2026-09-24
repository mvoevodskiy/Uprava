"""CEO Chat Gateway/Runtime Wave 0 stubs (SPEC-14 / D-14/D-15).

Unskip when ceo_chat list/send via Gateway Runtime land (plan 06-09).
Skip reason locked: `M5 Wave 0 stub — unskip in later plan`
"""

from __future__ import annotations

import pytest

_SKIP = pytest.mark.skip(reason="M5 Wave 0 stub — unskip in later plan")


@_SKIP
@pytest.mark.asyncio
async def test_ceo_chat_list_send_via_gateway():
    """ceo_chat.message.list + send go through Gateway Runtime (D-14)."""
    assert False, "unskip in plan 06-09"
