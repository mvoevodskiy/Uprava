"""Gateway idempotency concurrent in_progress (D-29 Wave 0 stub).

Unskip in plan 04-03. Skip reason locked:
`M3 Wave 0 stub — unskip in later plan`
"""

from __future__ import annotations

import pytest

_SKIP = pytest.mark.skip(reason="M3 Wave 0 stub — unskip in later plan")


@_SKIP
@pytest.mark.asyncio
async def test_idempotency_concurrent_in_progress():
    """D-29: concurrent same key → 409 in_progress, no double execute."""
    assert False, "unskip in plan 04-03"
