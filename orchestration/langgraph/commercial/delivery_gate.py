"""Payment → DELIVERY / coding gate (SPEC-07 / D-10 / D-23).

AUTONOMOUS_COMMERCIAL and CLIENT_DELIVERY(client_source=autonomous_pipeline)
must not start coding until the linked Project is paid. OWNER_SPONSORED_COMMERCIAL
may start unpaid. Analog: coding kill switch in domain/tools/executors/coding.py.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any
from uuid import UUID

from domain.initiatives.enums import ClientSource, InitiativeType
from domain.payments.models import ProjectPaymentStatus


@dataclass(frozen=True)
class DeliveryGateDecision:
    """Outcome of payment→DELIVERY evaluation."""

    allowed: bool
    code: str | None = None
    message: str | None = None


def evaluate_delivery_gate(
    *,
    initiative_type: str,
    client_source: str | None = None,
    payment_status: str | None = None,
) -> DeliveryGateDecision:
    """Deny coding/DELIVERY for unpaid AUTONOMOUS / autonomous_pipeline children.

    OWNER_SPONSORED_COMMERCIAL is always allowed (may start unpaid).
    Other types (OWNER_DIRECTED, ordinary CLIENT_DELIVERY) are not gated here.
    """
    itype = str(initiative_type or "")
    source = client_source
    paid = (payment_status or "") in {
        ProjectPaymentStatus.PAID.value,
        "confirmed",  # payment_wait alias before Project SoT sync
    }

    if itype == InitiativeType.OWNER_SPONSORED_COMMERCIAL.value:
        return DeliveryGateDecision(allowed=True)

    requires_payment = itype == InitiativeType.AUTONOMOUS_COMMERCIAL.value or (
        itype == InitiativeType.CLIENT_DELIVERY.value
        and source == ClientSource.AUTONOMOUS_PIPELINE.value
    )
    if requires_payment and not paid:
        return DeliveryGateDecision(
            allowed=False,
            code="payment_required",
            message="DELIVERY/coding denied until Project paid",
        )
    return DeliveryGateDecision(allowed=True)


async def evaluate_delivery_gate_for_task(
    session: Any,
    *,
    task_id: UUID,
) -> DeliveryGateDecision:
    """Resolve Task → Project → Initiative and evaluate the payment gate."""
    from storage.db.models import Initiative, Project, Task

    task = await session.get(Task, task_id)
    if task is None:
        return DeliveryGateDecision(
            allowed=False,
            code="not_found",
            message=f"task {task_id} not found",
        )
    project = await session.get(Project, task.project_id)
    if project is None:
        return DeliveryGateDecision(
            allowed=False,
            code="not_found",
            message=f"project {task.project_id} not found",
        )
    if project.initiative_id is None:
        # Non-initiative tasks are not commercial-gated.
        return DeliveryGateDecision(allowed=True)
    initiative = await session.get(Initiative, project.initiative_id)
    if initiative is None:
        return DeliveryGateDecision(
            allowed=False,
            code="not_found",
            message=f"initiative {project.initiative_id} not found",
        )
    return evaluate_delivery_gate(
        initiative_type=initiative.initiative_type,
        client_source=initiative.client_source,
        payment_status=project.payment_status,
    )
