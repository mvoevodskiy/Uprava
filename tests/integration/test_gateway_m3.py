"""Gateway M3 Wave 0 stubs (PLT-03, COST-01).

Unskip in later Phase 4 plans (04-03..04-10). Skip reason locked:
`M3 Wave 0 stub — unskip in later plan`
"""

from __future__ import annotations

import pytest

_SKIP = pytest.mark.skip(reason="M3 Wave 0 stub — unskip in later plan")


@_SKIP
@pytest.mark.asyncio
async def test_gateway_allow_deny():
    """PLT-03: domain mutate via Gateway+OPA allow changes SoT; deny → no SoT change."""
    assert False, "unskip in plan 04-10"


@_SKIP
@pytest.mark.asyncio
async def test_gone_410():
    """POST /initiatives and POST /actions/request → 410; same use-case via Gateway succeeds when allow."""
    assert False, "unskip in plan 04-10"


@_SKIP
@pytest.mark.asyncio
async def test_agent_deny():
    """Agent cannot Owner-only tools (credential issue / policy revoke); Owner allow."""
    assert False, "unskip in plan 04-05"


@_SKIP
@pytest.mark.asyncio
async def test_idempotency():
    """Write replay same key+payload; key+different payload → 409; read without key → 400; two reads same key return fresh data."""
    assert False, "unskip in plan 04-03"


@_SKIP
@pytest.mark.asyncio
async def test_section22():
    """§22 tool via Gateway; approval_required returns D-04 shape with no side effect."""
    assert False, "unskip in plan 04-09"


@_SKIP
@pytest.mark.asyncio
async def test_cost_live():
    """COST-01: N priced completions → N kind=model attributions."""
    assert False, "unskip in plan 04-06"


@_SKIP
@pytest.mark.asyncio
async def test_cost_skip():
    """COST-01: no price → completion OK + skip signal; writer fail ≠ model fail."""
    assert False, "unskip in plan 04-06"


@_SKIP
@pytest.mark.asyncio
async def test_external_read():
    """allow → result; deny → no outbound; simulated break → UNKNOWN (not silent SUCCESS)."""
    assert False, "unskip in plan 04-07"
