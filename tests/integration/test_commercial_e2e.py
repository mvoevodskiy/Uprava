"""Commercial §29 E2E Wave 0 stubs (SPEC-01 / SPEC-06 / SPEC-18).

Happy path with mocked LLM + T-Bank MockTransport (no live money in CI).
Dogfood MR traceability covered more fully in plan 07-11.
Unskip when commercial loop + payments integrate (plan 07-12).
Skip reason locked: `M7 Wave 0 stub — unskip in later plan`
"""

from __future__ import annotations

import pytest

_SKIP = pytest.mark.skip(reason="M7 Wave 0 stub — unskip in later plan")


@_SKIP
@pytest.mark.asyncio
async def test_commercial_e2e_section29_happy_path_mocked():
    """§29 autonomous commercial happy path with mocked LLM/PSP (SPEC-01/06)."""
    assert False, "unskip in plan 07-12"


@_SKIP
@pytest.mark.asyncio
async def test_commercial_e2e_dogfood_trace_stub():
    """Dogfood MR / Initiative / Approval ids traceable (SPEC-18 stub until 07-11)."""
    assert False, "unskip in plan 07-11 / 07-12"
