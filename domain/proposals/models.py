"""Proposal ORM models — scale|pivot|close|pause (D-22).

Table created in Alembic 0007_commercial_loop; mapped here for domain services.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from enum import StrEnum
from typing import Any

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, Text, func, text
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from storage.db.models import Base, _uuid


class ProposalType(StrEnum):
    SCALE = "scale"
    PIVOT = "pivot"
    CLOSE = "close"
    PAUSE = "pause"


class ProposalStatus(StrEnum):
    DRAFT = "draft"
    PENDING_APPROVAL = "pending_approval"
    APPROVED = "approved"
    REJECTED = "rejected"
    EXECUTED = "executed"
    CANCELLED = "cancelled"


class Proposal(Base):
    """CEO / stop-loss Proposal entity — execute always Approval-gated (D-22)."""

    __tablename__ = "proposals"
    __table_args__ = (
        CheckConstraint(
            "proposal_type IN ('scale','pivot','close','pause')",
            name="ck_proposals_proposal_type",
        ),
        CheckConstraint(
            "status IN ("
            "'draft','pending_approval','approved','rejected','executed','cancelled')",
            name="ck_proposals_status",
        ),
        Index("ix_core_proposals_initiative_id", "initiative_id"),
        Index("ix_core_proposals_status", "status"),
        {"schema": "core"},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    initiative_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("core.initiatives.id"), nullable=False
    )
    proposal_type: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(
        Text, nullable=False, server_default=text("'draft'"), default="draft"
    )
    payload: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, server_default=text("'{}'::jsonb")
    )
    payload_hash: Mapped[str | None] = mapped_column(Text, nullable=True)
    approval_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("core.approvals.id"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )
