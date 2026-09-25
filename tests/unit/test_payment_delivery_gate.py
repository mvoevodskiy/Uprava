"""Payment delivery gate Wave 0 stubs (SPEC-07).

AUTONOMOUS commercial must not deliver paid work before payment confirmed.
Unskip when delivery_gate lands (plan 07-08).
Skip reason locked: `M7 Wave 0 stub — unskip in later plan`
"""

from __future__ import annotations

import pytest

_SKIP = pytest.mark.skip(reason="M7 Wave 0 stub — unskip in later plan")


@_SKIP
def test_payment_delivery_gate_autonomous_denies_before_paid():
    """AUTONOMOUS path denies child delivery before Project paid (SPEC-07)."""
    assert False, "unskip in plan 07-08"


@_SKIP
def test_payment_delivery_gate_allows_after_confirm():
    """After payment.confirm, delivery gate allows CLIENT_DELIVERY child (SPEC-07)."""
    assert False, "unskip in plan 07-08"
