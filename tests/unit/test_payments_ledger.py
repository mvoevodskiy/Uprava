"""Payments ledger Wave 0 stubs (SPEC-06 / SPEC-16).

Invoice / confirm / refund idempotency against Project payment SoT.
Unskip when domain/payments ledger lands (plan 07-03).
Skip reason locked: `M7 Wave 0 stub — unskip in later plan`

T-Bank Notification Token verify uses stdlib hashlib (SHA-256), not PyJWT.
"""

from __future__ import annotations

import pytest

_SKIP = pytest.mark.skip(reason="M7 Wave 0 stub — unskip in later plan")


@_SKIP
def test_payments_ledger_invoice_idempotent():
    """Duplicate payment.create_invoice with same key does not double-charge (SPEC-06)."""
    assert False, "unskip in plan 07-03"


@_SKIP
def test_payments_ledger_confirm_idempotent():
    """Duplicate payment.confirm for same PaymentId is a no-op (SPEC-06)."""
    assert False, "unskip in plan 07-03"


@_SKIP
def test_payments_ledger_refund_idempotent():
    """Duplicate refund for same PaymentId is a no-op (SPEC-16)."""
    assert False, "unskip in plan 07-03"
