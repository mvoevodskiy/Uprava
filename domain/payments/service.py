"""Payments domain ledger: create_invoice / confirm_payment / ledger_refund (D-09/D-10/D-31).

PSP money-path is Init only on create; refunds are ledger-only (no PSP Cancel/Refund).
Amount_minor → T-Bank Amount (kopecks) only at adapter boundary.
"""

from __future__ import annotations

import logging
import uuid
from dataclasses import dataclass
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from domain.approvals.service import create_action_request_with_approval
from domain.payments.models import (
    InvoiceStatus,
    LedgerEntryType,
    PaymentInvoice,
    PaymentLedgerEntry,
    ProjectPaymentStatus,
)
from integrations.payments.tbank import TBankClient
from observability.audit.writer import write_audit
from storage.db.models import Project

logger = logging.getLogger(__name__)

PSP_TBANK = "tbank"
REFUND_ACTION_TYPE = "payment.ledger.refund"


class ValidationError(ValueError):
    """Domain validation failure — routes map to HTTP 422."""


class NotFoundError(LookupError):
    """Missing entity — routes map to HTTP 404."""


class ConflictError(Exception):
    """Conflict — routes map to HTTP 409."""


@dataclass(frozen=True)
class RefundResult:
    """Outcome of ledger_refund — either ledger entry or pending Approval."""

    entry: PaymentLedgerEntry | None
    approval_id: uuid.UUID | None
    requires_approval: bool

    @property
    def idempotent(self) -> bool:
        return self.entry is not None and not self.requires_approval


async def _get_project(session: AsyncSession, project_id: uuid.UUID) -> Project:
    project = await session.get(Project, project_id)
    if project is None:
        raise NotFoundError(f"project not found: {project_id}")
    return project


async def _invoice_by_idempotency(
    session: AsyncSession, idempotency_key: str
) -> PaymentInvoice | None:
    result = await session.execute(
        select(PaymentInvoice).where(PaymentInvoice.idempotency_key == idempotency_key)
    )
    return result.scalar_one_or_none()


async def _ledger_by_idempotency(
    session: AsyncSession, idempotency_key: str
) -> PaymentLedgerEntry | None:
    result = await session.execute(
        select(PaymentLedgerEntry).where(
            PaymentLedgerEntry.idempotency_key == idempotency_key
        )
    )
    return result.scalar_one_or_none()


async def _confirm_entry_for_psp_payment(
    session: AsyncSession, *, psp: str, psp_payment_id: str
) -> PaymentLedgerEntry | None:
    result = await session.execute(
        select(PaymentLedgerEntry).where(
            PaymentLedgerEntry.psp == psp,
            PaymentLedgerEntry.psp_payment_id == psp_payment_id,
            PaymentLedgerEntry.entry_type == LedgerEntryType.CONFIRM.value,
        )
    )
    return result.scalar_one_or_none()


async def _invoice_by_psp_payment(
    session: AsyncSession, *, psp: str, psp_payment_id: str
) -> PaymentInvoice | None:
    result = await session.execute(
        select(PaymentInvoice).where(
            PaymentInvoice.psp == psp,
            PaymentInvoice.psp_payment_id == psp_payment_id,
        )
    )
    return result.scalar_one_or_none()


async def _sum_ledger(
    session: AsyncSession,
    *,
    invoice_id: uuid.UUID,
    entry_type: str,
) -> int:
    result = await session.execute(
        select(func.coalesce(func.sum(PaymentLedgerEntry.amount_minor), 0)).where(
            PaymentLedgerEntry.invoice_id == invoice_id,
            PaymentLedgerEntry.entry_type == entry_type,
        )
    )
    return int(result.scalar_one())


async def create_invoice(
    session: AsyncSession,
    *,
    project_id: uuid.UUID | str,
    amount_minor: int,
    idempotency_key: str,
    settings: Any,
    client: TBankClient | None = None,
    initiative_id: uuid.UUID | str | None = None,
    description: str | None = None,
    actor_id: str = "system",
) -> PaymentInvoice:
    """Create pending invoice + T-Bank Init; idempotent on external/idempotency key (D-32)."""
    if not idempotency_key or not str(idempotency_key).strip():
        raise ValidationError("idempotency_key is required")
    key = str(idempotency_key).strip()
    existing = await _invoice_by_idempotency(session, key)
    if existing is not None:
        return existing

    if amount_minor < 0:
        raise ValidationError("amount_minor must be >= 0")

    pid = uuid.UUID(str(project_id))
    project = await _get_project(session, pid)
    iid: uuid.UUID | None = None
    if initiative_id is not None:
        iid = uuid.UUID(str(initiative_id))
    elif project.initiative_id is not None:
        iid = project.initiative_id

    tbank = client or TBankClient.from_settings(settings)
    # OrderId maps Gateway idempotency → PSP external ref (≤64 chars).
    order_id = key[:64]
    init = await tbank.init_payment(
        amount_minor=int(amount_minor),
        order_id=order_id,
        description=description,
    )

    # Race: another txn may have inserted same key — re-read.
    raced = await _invoice_by_idempotency(session, key)
    if raced is not None:
        return raced

    invoice = PaymentInvoice(
        project_id=pid,
        initiative_id=iid,
        amount_minor=int(amount_minor),
        currency="RUB",
        status=InvoiceStatus.PENDING.value,
        psp=PSP_TBANK,
        psp_payment_id=str(init.payment_id),
        payment_url=str(init.payment_url),
        idempotency_key=key,
        metadata_json={"order_id": order_id, "init_status": init.status},
    )
    session.add(invoice)
    project.payment_status = ProjectPaymentStatus.PENDING.value
    await session.flush()
    await write_audit(
        session,
        event_type="payment.invoice.created",
        actor_type="system",
        actor_id=actor_id,
        resource_type="payment_invoice",
        resource_id=str(invoice.id),
        payload={
            "project_id": str(pid),
            "psp_payment_id": invoice.psp_payment_id,
            "amount_minor": invoice.amount_minor,
            "idempotency_key": key,
        },
    )
    return invoice


async def confirm_payment(
    session: AsyncSession,
    *,
    psp_payment_id: str,
    idempotency_key: str,
    amount_minor: int | None = None,
    actor_id: str = "system",
) -> PaymentLedgerEntry:
    """Idempotent confirm ledger write + Project paid (D-10 / T-07-03-REPLAY)."""
    if not psp_payment_id or not str(psp_payment_id).strip():
        raise ValidationError("psp_payment_id is required")
    if not idempotency_key or not str(idempotency_key).strip():
        raise ValidationError("idempotency_key is required")
    key = str(idempotency_key).strip()
    pid = str(psp_payment_id).strip()

    existing_key = await _ledger_by_idempotency(session, key)
    if existing_key is not None:
        return existing_key

    existing_psp = await _confirm_entry_for_psp_payment(
        session, psp=PSP_TBANK, psp_payment_id=pid
    )
    if existing_psp is not None:
        return existing_psp

    invoice = await _invoice_by_psp_payment(session, psp=PSP_TBANK, psp_payment_id=pid)
    if invoice is None:
        raise NotFoundError(f"invoice not found for psp_payment_id={pid}")

    confirm_amount = int(amount_minor) if amount_minor is not None else int(invoice.amount_minor)
    if confirm_amount < 0:
        raise ValidationError("amount_minor must be >= 0")
    # Reject under/over-paid Notification amounts — no silent PAID at wrong sum (WR-01)
    if amount_minor is not None and confirm_amount != int(invoice.amount_minor):
        raise ValidationError(
            f"confirm amount_minor {confirm_amount} does not match invoice "
            f"{invoice.amount_minor}"
        )

    entry = PaymentLedgerEntry(
        invoice_id=invoice.id,
        project_id=invoice.project_id,
        entry_type=LedgerEntryType.CONFIRM.value,
        amount_minor=confirm_amount,
        currency="RUB",
        psp=PSP_TBANK,
        psp_payment_id=pid,
        idempotency_key=key,
        metadata_json={},
    )
    session.add(entry)
    invoice.status = InvoiceStatus.CONFIRMED.value
    project = await _get_project(session, invoice.project_id)
    project.payment_status = ProjectPaymentStatus.PAID.value
    await session.flush()
    await write_audit(
        session,
        event_type="payment.confirm",
        actor_type="system",
        actor_id=actor_id,
        resource_type="payment_ledger_entry",
        resource_id=str(entry.id),
        payload={
            "invoice_id": str(invoice.id),
            "psp_payment_id": pid,
            "amount_minor": confirm_amount,
        },
    )
    # D-20: evaluate stop-loss after payment confirm write (soft-fail, never silent)
    try:
        from domain.economics.stop_loss import evaluate_commercial_stop_loss

        await evaluate_commercial_stop_loss(session)
    except Exception:
        logger.warning(
            "stop-loss evaluate after payment confirm soft-fail",
            exc_info=True,
            extra={"psp_payment_id": pid, "invoice_id": str(invoice.id)},
        )
    return entry


async def _verify_refund_approval(
    session: AsyncSession,
    *,
    approval_id: uuid.UUID | str,
    psp_payment_id: str,
    amount_minor: int,
) -> uuid.UUID:
    """Require APPROVED approval bound to this refund (action_type + resource match)."""
    from domain.approvals.states import ApprovalStatus
    from storage.repositories import approvals as approvals_repo

    aid = uuid.UUID(str(approval_id))
    approval = await approvals_repo.get_approval(session, aid)
    if approval is None:
        raise NotFoundError(f"approval not found: {aid}")
    if approval.status != ApprovalStatus.APPROVED.value:
        raise ConflictError("refund over authority requires APPROVED approval")
    ar = await approvals_repo.get_action_request(session, approval.action_request_id)
    if ar is None or ar.action_type != REFUND_ACTION_TYPE:
        raise ConflictError("approval action_type does not match payment.ledger.refund")
    resource = ar.resource or {}
    if str(resource.get("psp_payment_id") or "").strip() != psp_payment_id:
        raise ConflictError("approval psp_payment_id does not match refund")
    try:
        approved_amount = int(resource.get("amount_minor"))
    except (TypeError, ValueError):
        raise ConflictError("approval amount_minor missing or invalid") from None
    if approved_amount != int(amount_minor):
        raise ConflictError("approval amount_minor does not match refund")
    return approval.id


async def ledger_refund(
    session: AsyncSession,
    *,
    psp_payment_id: str,
    amount_minor: int,
    idempotency_key: str,
    settings: Any,
    actor_id: str = "system",
    approval_id: uuid.UUID | str | None = None,
) -> RefundResult:
    """Ledger-only refund; ≤ payment_refund_authority_minor without Approval (D-31).

    No PSP money-back call. Over-authority → create Approval unless a verified
    APPROVED approval_id is provided (status + action_type + resource match).
    """
    if not psp_payment_id or not str(psp_payment_id).strip():
        raise ValidationError("psp_payment_id is required")
    if not idempotency_key or not str(idempotency_key).strip():
        raise ValidationError("idempotency_key is required")
    if amount_minor < 0:
        raise ValidationError("amount_minor must be >= 0")

    key = str(idempotency_key).strip()
    pid = str(psp_payment_id).strip()

    existing = await _ledger_by_idempotency(session, key)
    if existing is not None:
        return RefundResult(entry=existing, approval_id=None, requires_approval=False)

    confirm = await _confirm_entry_for_psp_payment(
        session, psp=PSP_TBANK, psp_payment_id=pid
    )
    if confirm is None:
        raise NotFoundError(f"confirmed payment not found for psp_payment_id={pid}")

    invoice = await session.get(PaymentInvoice, confirm.invoice_id)
    if invoice is None:
        raise NotFoundError(f"invoice not found: {confirm.invoice_id}")

    confirmed_total = await _sum_ledger(
        session, invoice_id=invoice.id, entry_type=LedgerEntryType.CONFIRM.value
    )
    refunded_total = await _sum_ledger(
        session, invoice_id=invoice.id, entry_type=LedgerEntryType.REFUND.value
    )
    remaining = confirmed_total - refunded_total
    if amount_minor > remaining:
        raise ValidationError(
            f"refund amount_minor {amount_minor} exceeds remaining {remaining}"
        )

    authority = int(getattr(settings, "payment_refund_authority_minor", 100_000))
    verified_approval_id: uuid.UUID | None = None
    if amount_minor > authority:
        if approval_id is None:
            _ar, approval = await create_action_request_with_approval(
                session,
                action_type=REFUND_ACTION_TYPE,
                actor_id=actor_id,
                resource={
                    "psp_payment_id": pid,
                    "amount_minor": amount_minor,
                    "idempotency_key": key,
                    "invoice_id": str(invoice.id),
                },
                constraints={"authority_minor": authority},
                transition_task=False,
                settings=settings,
            )
            await session.flush()
            return RefundResult(
                entry=None,
                approval_id=approval.id,
                requires_approval=True,
            )
        verified_approval_id = await _verify_refund_approval(
            session,
            approval_id=approval_id,
            psp_payment_id=pid,
            amount_minor=amount_minor,
        )

    entry = PaymentLedgerEntry(
        invoice_id=invoice.id,
        project_id=invoice.project_id,
        entry_type=LedgerEntryType.REFUND.value,
        amount_minor=int(amount_minor),
        currency="RUB",
        psp=PSP_TBANK,
        psp_payment_id=pid,
        idempotency_key=key,
        metadata_json={
            "approval_id": str(verified_approval_id) if verified_approval_id else None,
            "ledger_only": True,
        },
    )
    session.add(entry)

    new_refunded = refunded_total + amount_minor
    project = await _get_project(session, invoice.project_id)
    if new_refunded >= confirmed_total:
        invoice.status = InvoiceStatus.REFUNDED.value
        project.payment_status = ProjectPaymentStatus.REFUNDED.value
    else:
        project.payment_status = ProjectPaymentStatus.PARTIAL_REFUND.value

    await session.flush()
    await write_audit(
        session,
        event_type="payment.ledger.refund",
        actor_type="system",
        actor_id=actor_id,
        resource_type="payment_ledger_entry",
        resource_id=str(entry.id),
        payload={
            "psp_payment_id": pid,
            "amount_minor": amount_minor,
            "approval_id": str(verified_approval_id) if verified_approval_id else None,
        },
    )
    return RefundResult(entry=entry, approval_id=None, requires_approval=False)
