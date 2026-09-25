"""Payment refund Wave 0 stubs (SPEC-16).

Refund authority / amount caps via Gateway payment.refund.
Unskip when refund path lands (plan 07-03).
Skip reason locked: `M7 Wave 0 stub — unskip in later plan`
"""

from __future__ import annotations

import pytest

_SKIP = pytest.mark.skip(reason="M7 Wave 0 stub — unskip in later plan")


@_SKIP
def test_payment_refund_within_authority():
    """Refund within payment_refund_authority_minor succeeds (SPEC-16)."""
    assert False, "unskip in plan 07-03"


@_SKIP
def test_payment_refund_above_authority_requires_approval():
    """Refund above authority requires Approval (SPEC-16)."""
    assert False, "unskip in plan 07-03"
