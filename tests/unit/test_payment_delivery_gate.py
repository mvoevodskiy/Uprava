"""Payment delivery gate (SPEC-07 / D-10).

AUTONOMOUS commercial and autonomous_pipeline children must not deliver before
Project paid; OWNER_SPONSORED may start unpaid.
"""

from __future__ import annotations

from domain.initiatives.enums import ClientSource, InitiativeType
from domain.payments.models import ProjectPaymentStatus
from orchestration.langgraph.commercial.delivery_gate import evaluate_delivery_gate


def test_payment_delivery_gate_autonomous_denies_before_paid():
    """AUTONOMOUS path denies child delivery before Project paid (SPEC-07)."""
    decision = evaluate_delivery_gate(
        initiative_type=InitiativeType.AUTONOMOUS_COMMERCIAL.value,
        payment_status=ProjectPaymentStatus.UNPAID.value,
    )
    assert decision.allowed is False
    assert decision.code == "payment_required"

    child = evaluate_delivery_gate(
        initiative_type=InitiativeType.CLIENT_DELIVERY.value,
        client_source=ClientSource.AUTONOMOUS_PIPELINE.value,
        payment_status=ProjectPaymentStatus.PENDING.value,
    )
    assert child.allowed is False
    assert child.code == "payment_required"


def test_payment_delivery_gate_allows_after_confirm():
    """After payment.confirm, delivery gate allows CLIENT_DELIVERY child (SPEC-07)."""
    decision = evaluate_delivery_gate(
        initiative_type=InitiativeType.AUTONOMOUS_COMMERCIAL.value,
        payment_status=ProjectPaymentStatus.PAID.value,
    )
    assert decision.allowed is True

    child = evaluate_delivery_gate(
        initiative_type=InitiativeType.CLIENT_DELIVERY.value,
        client_source=ClientSource.AUTONOMOUS_PIPELINE.value,
        payment_status=ProjectPaymentStatus.PAID.value,
    )
    assert child.allowed is True

    # OWNER_SPONSORED may start unpaid
    sponsored = evaluate_delivery_gate(
        initiative_type=InitiativeType.OWNER_SPONSORED_COMMERCIAL.value,
        payment_status=ProjectPaymentStatus.UNPAID.value,
    )
    assert sponsored.allowed is True

    # Ordinary CLIENT_DELIVERY (non-autonomous_pipeline) is not gated here
    ordinary = evaluate_delivery_gate(
        initiative_type=InitiativeType.CLIENT_DELIVERY.value,
        client_source=ClientSource.OWNER_PROVIDED.value,
        payment_status=ProjectPaymentStatus.UNPAID.value,
    )
    assert ordinary.allowed is True
