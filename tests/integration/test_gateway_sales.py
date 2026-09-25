"""Gateway sales outbound Wave 0 stubs (SPEC-09 / SPEC-10 / SPEC-11 / SPEC-12).

§16 adapters via Gateway only; outbound kill must block commercial sends.
Unskip when sales executors land (plan 07-06).
Skip reason locked: `M7 Wave 0 stub — unskip in later plan`
"""

from __future__ import annotations

import pytest

_SKIP = pytest.mark.skip(reason="M7 Wave 0 stub — unskip in later plan")


@_SKIP
@pytest.mark.asyncio
async def test_gateway_sales_outbound_send_not_not_implemented():
    """Commercial outbound send tools leave NOT_IMPLEMENTED when enabled (SPEC-10)."""
    assert False, "unskip in plan 07-06"


@_SKIP
@pytest.mark.asyncio
async def test_gateway_sales_outbound_kill_disable_outbound_network():
    """disable_outbound_network denies commercial outbound (SPEC-11)."""
    assert False, "unskip in plan 07-06"
