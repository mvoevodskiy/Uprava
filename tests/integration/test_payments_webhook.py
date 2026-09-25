"""T-Bank payments webhook Wave 0 stubs (SPEC-06 / SPEC-12).

EDGE `/v1/webhooks/payments/tbank` — Notification Token verify via hashlib
(SHA-256 of sorted params + Password). PyJWT is NOT required for Acquiring Token.
Unskip when webhook + dedupe land (plan 07-05).
Skip reason locked: `M7 Wave 0 stub — unskip in later plan`
"""

from __future__ import annotations

import pytest

_SKIP = pytest.mark.skip(reason="M7 Wave 0 stub — unskip in later plan")


@_SKIP
@pytest.mark.asyncio
async def test_payments_webhook_token_verify_accepts_valid():
    """Valid T-Bank Notification Token accepted; payment.confirm (SPEC-06)."""
    assert False, "unskip in plan 07-05"


@_SKIP
@pytest.mark.asyncio
async def test_payments_webhook_token_verify_rejects_invalid():
    """Invalid Notification Token → 4xx; no confirm (SPEC-06 / T-07-05-FAKE)."""
    assert False, "unskip in plan 07-05"


@_SKIP
@pytest.mark.asyncio
async def test_payments_webhook_dedupe_payment_id():
    """Duplicate PaymentId notification is idempotent (SPEC-06)."""
    assert False, "unskip in plan 07-05"
