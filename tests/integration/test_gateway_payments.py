"""Gateway payment.* tools Wave 0 stubs (SPEC-06 / SPEC-08 / SPEC-12).

CI: httpx.MockTransport for T-Bank. Optional live smoke:
UPRAVA_PAYMENTS_SMOKE=1 + @pytest.mark.lan (dual AUTONOMOUS + child CLIENT_DELIVERY).
Unskip when payment executors + disable_payments kill land (plans 07-04 / 07-05 / 07-12).
Skip reason locked: `M7 Wave 0 stub — unskip in later plan`
"""

from __future__ import annotations

import os

import pytest

_SKIP = pytest.mark.skip(reason="M7 Wave 0 stub — unskip in later plan")


@_SKIP
@pytest.mark.asyncio
async def test_gateway_payments_create_invoice_not_not_implemented():
    """payment.create_invoice leaves NOT_IMPLEMENTED when enabled (SPEC-06)."""
    assert False, "unskip in plan 07-04"


@_SKIP
@pytest.mark.asyncio
async def test_gateway_payments_kill_disable_payments():
    """disable_payments kill flag denies payment tools (SPEC-08)."""
    assert False, "unskip in plan 07-04"


@_SKIP
@pytest.mark.lan
@pytest.mark.asyncio
async def test_gateway_payments_smoke_autonomous_lan():
    """Opt-in live T-Bank charge on AUTONOMOUS path when UPRAVA_PAYMENTS_SMOKE=1."""
    if os.environ.get("UPRAVA_PAYMENTS_SMOKE") != "1":
        pytest.skip("set UPRAVA_PAYMENTS_SMOKE=1 for live payment UAT")
    assert False, "unskip in plan 07-12 with live tbank_* secrets"


@_SKIP
@pytest.mark.lan
@pytest.mark.asyncio
async def test_gateway_payments_smoke_child_client_delivery_lan():
    """Opt-in live T-Bank charge on child CLIENT_DELIVERY when UPRAVA_PAYMENTS_SMOKE=1."""
    if os.environ.get("UPRAVA_PAYMENTS_SMOKE") != "1":
        pytest.skip("set UPRAVA_PAYMENTS_SMOKE=1 for live payment UAT")
    assert False, "unskip in plan 07-12 with live tbank_* secrets"
