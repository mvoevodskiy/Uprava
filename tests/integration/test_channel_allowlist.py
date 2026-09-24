"""Channel peer allowlist ACL Wave 0 stubs (SPEC-9 / T-6-03).

Unskip when allowlist gate on webhooks/send lands (plan 06-05).
Skip reason locked: `M5 Wave 0 stub — unskip in later plan`
"""

from __future__ import annotations

import pytest

_SKIP = pytest.mark.skip(reason="M5 Wave 0 stub — unskip in later plan")


@_SKIP
@pytest.mark.asyncio
async def test_channel_allowlist_non_listed_no_side_effect():
    """Non-allowlisted peer produces no Gateway side effect (SPEC-9)."""
    assert False, "unskip in plan 06-05"
