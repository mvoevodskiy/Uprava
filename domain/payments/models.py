"""Payment ledger domain models (ORM) — D-10 SoT.

Tables created in Alembic 0007_commercial_loop; mapped here for domain services.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from enum import StrEnum
from typing import Any

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from storage.db.models import Base, _uuid


class InvoiceStatus(StrEnum):
    PENDING = "pending"
    CONFIRMED = "confirmed"
    CANCELLED = "cancelled"
    FAILED = "failed"
    REFUNDED = "refunded"


class LedgerEntryType(StrEnum):
    CONFIRM = "confirm"
    REFUND = "refund"


class ProjectPaymentStatus(StrEnum):
    UNPAID = "unpaid"
    PENDING = "pending"
    PAID = "paid"
    REFUNDED = "refunded"
    PARTIAL_REFUND = "partial_refund"


class PaymentInvoice(Base):
    """PSP invoice row — pending until webhook confirm (D-10)."""

    __tablename__ = "payment_invoices"
    __table_args__ = (
        CheckConstraint("amount_minor >= 0", name="ck_payment_invoices_amount_minor"),
        CheckConstraint("currency = 'RUB'", name="ck_payment_invoices_currency"),
        CheckConstraint(
            "status IN ('pending','confirmed','cancelled','failed','refunded')",
            name="ck_payment_invoices_status",
        ),
        CheckConstraint("psp IN ('tbank')", name="ck_payment_invoices_psp"),
        UniqueConstraint("idempotency_key", name="uq_payment_invoices_idempotency_key"),
        UniqueConstraint(
            "psp",
            "psp_payment_id",
            name="uq_payment_invoices_psp_payment_id",
        ),
        Index("ix_core_payment_invoices_project_id", "project_id"),
        Index("ix_core_payment_invoices_status", "status"),
        {"schema": "core"},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    project_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("core.projects.id"), nullable=False
    )
    initiative_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("core.initiatives.id"), nullable=True
    )
    amount_minor: Mapped[int] = mapped_column(BigInteger, nullable=False)
    currency: Mapped[str] = mapped_column(
        Text, nullable=False, server_default=text("'RUB'"), default="RUB"
    )
    status: Mapped[str] = mapped_column(
        Text, nullable=False, server_default=text("'pending'"), default="pending"
    )
    psp: Mapped[str] = mapped_column(Text, nullable=False, default="tbank")
    psp_payment_id: Mapped[str | None] = mapped_column(Text, nullable=True)
    payment_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    idempotency_key: Mapped[str] = mapped_column(Text, nullable=False)
    metadata_json: Mapped[dict[str, Any]] = mapped_column(
        "metadata", JSONB, nullable=False, server_default=text("'{}'::jsonb")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class PaymentLedgerEntry(Base):
    """Confirmed payment / ledger-only refund SoT (D-10 / D-31)."""

    __tablename__ = "payment_ledger_entries"
    __table_args__ = (
        CheckConstraint(
            "amount_minor >= 0",
            name="ck_payment_ledger_entries_amount_minor",
        ),
        CheckConstraint("currency = 'RUB'", name="ck_payment_ledger_entries_currency"),
        CheckConstraint(
            "entry_type IN ('confirm','refund')",
            name="ck_payment_ledger_entries_entry_type",
        ),
        CheckConstraint("psp IN ('tbank')", name="ck_payment_ledger_entries_psp"),
        UniqueConstraint(
            "idempotency_key",
            name="uq_payment_ledger_entries_idempotency_key",
        ),
        Index("ix_core_payment_ledger_entries_invoice_id", "invoice_id"),
        Index("ix_core_payment_ledger_entries_project_id", "project_id"),
        Index(
            "ix_core_payment_ledger_entries_psp_payment_id",
            "psp",
            "psp_payment_id",
        ),
        {"schema": "core"},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    invoice_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("core.payment_invoices.id"), nullable=False
    )
    project_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("core.projects.id"), nullable=False
    )
    entry_type: Mapped[str] = mapped_column(Text, nullable=False)
    amount_minor: Mapped[int] = mapped_column(BigInteger, nullable=False)
    currency: Mapped[str] = mapped_column(
        Text, nullable=False, server_default=text("'RUB'"), default="RUB"
    )
    psp: Mapped[str] = mapped_column(Text, nullable=False, default="tbank")
    psp_payment_id: Mapped[str | None] = mapped_column(Text, nullable=True)
    idempotency_key: Mapped[str] = mapped_column(Text, nullable=False)
    metadata_json: Mapped[dict[str, Any]] = mapped_column(
        "metadata", JSONB, nullable=False, server_default=text("'{}'::jsonb")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
