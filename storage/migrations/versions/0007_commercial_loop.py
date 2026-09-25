"""Commercial loop SoT: payment invoices/ledger, proposals, project payment_status.

Revision ID: 0007_commercial_loop
Revises: 0006_channels_m5
Create Date: 2026-09-25
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0007_commercial_loop"
down_revision: Union[str, None] = "0006_channels_m5"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # D-10: payment status on linked Project (order SoT alongside ledger rows).
    op.add_column(
        "projects",
        sa.Column(
            "payment_status",
            sa.Text(),
            nullable=False,
            server_default=sa.text("'unpaid'"),
        ),
        schema="core",
    )
    op.create_check_constraint(
        "ck_projects_payment_status",
        "projects",
        "payment_status IN ('unpaid','pending','paid','refunded','partial_refund')",
        schema="core",
    )

    op.create_table(
        "payment_invoices",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "project_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("core.projects.id"),
            nullable=False,
        ),
        sa.Column(
            "initiative_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("core.initiatives.id"),
            nullable=True,
        ),
        sa.Column("amount_minor", sa.BigInteger(), nullable=False),
        sa.Column(
            "currency",
            sa.Text(),
            nullable=False,
            server_default=sa.text("'RUB'"),
        ),
        sa.Column(
            "status",
            sa.Text(),
            nullable=False,
            server_default=sa.text("'pending'"),
        ),
        sa.Column("psp", sa.Text(), nullable=False),
        sa.Column("psp_payment_id", sa.Text(), nullable=True),
        sa.Column("payment_url", sa.Text(), nullable=True),
        sa.Column("idempotency_key", sa.Text(), nullable=False),
        sa.Column(
            "metadata",
            postgresql.JSONB(),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "amount_minor >= 0",
            name="ck_payment_invoices_amount_minor",
        ),
        sa.CheckConstraint(
            "currency = 'RUB'",
            name="ck_payment_invoices_currency",
        ),
        sa.CheckConstraint(
            "status IN ('pending','confirmed','cancelled','failed','refunded')",
            name="ck_payment_invoices_status",
        ),
        sa.CheckConstraint(
            "psp IN ('tbank')",
            name="ck_payment_invoices_psp",
        ),
        sa.UniqueConstraint(
            "idempotency_key",
            name="uq_payment_invoices_idempotency_key",
        ),
        sa.UniqueConstraint(
            "psp",
            "psp_payment_id",
            name="uq_payment_invoices_psp_payment_id",
        ),
        schema="core",
    )
    op.create_index(
        "ix_core_payment_invoices_project_id",
        "payment_invoices",
        ["project_id"],
        schema="core",
    )
    op.create_index(
        "ix_core_payment_invoices_status",
        "payment_invoices",
        ["status"],
        schema="core",
    )

    op.create_table(
        "payment_ledger_entries",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "invoice_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("core.payment_invoices.id"),
            nullable=False,
        ),
        sa.Column(
            "project_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("core.projects.id"),
            nullable=False,
        ),
        sa.Column("entry_type", sa.Text(), nullable=False),
        sa.Column("amount_minor", sa.BigInteger(), nullable=False),
        sa.Column(
            "currency",
            sa.Text(),
            nullable=False,
            server_default=sa.text("'RUB'"),
        ),
        sa.Column("psp", sa.Text(), nullable=False),
        sa.Column("psp_payment_id", sa.Text(), nullable=True),
        sa.Column("idempotency_key", sa.Text(), nullable=False),
        sa.Column(
            "metadata",
            postgresql.JSONB(),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "amount_minor >= 0",
            name="ck_payment_ledger_entries_amount_minor",
        ),
        sa.CheckConstraint(
            "currency = 'RUB'",
            name="ck_payment_ledger_entries_currency",
        ),
        sa.CheckConstraint(
            "entry_type IN ('confirm','refund')",
            name="ck_payment_ledger_entries_entry_type",
        ),
        sa.CheckConstraint(
            "psp IN ('tbank')",
            name="ck_payment_ledger_entries_psp",
        ),
        sa.UniqueConstraint(
            "idempotency_key",
            name="uq_payment_ledger_entries_idempotency_key",
        ),
        schema="core",
    )
    op.create_index(
        "ix_core_payment_ledger_entries_invoice_id",
        "payment_ledger_entries",
        ["invoice_id"],
        schema="core",
    )
    op.create_index(
        "ix_core_payment_ledger_entries_project_id",
        "payment_ledger_entries",
        ["project_id"],
        schema="core",
    )
    op.create_index(
        "ix_core_payment_ledger_entries_psp_payment_id",
        "payment_ledger_entries",
        ["psp", "psp_payment_id"],
        schema="core",
    )

    op.create_table(
        "proposals",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "initiative_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("core.initiatives.id"),
            nullable=False,
        ),
        sa.Column("proposal_type", sa.Text(), nullable=False),
        sa.Column(
            "status",
            sa.Text(),
            nullable=False,
            server_default=sa.text("'draft'"),
        ),
        sa.Column(
            "payload",
            postgresql.JSONB(),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
        sa.Column("payload_hash", sa.Text(), nullable=True),
        sa.Column(
            "approval_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("core.approvals.id"),
            nullable=True,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "proposal_type IN ('scale','pivot','close','pause')",
            name="ck_proposals_proposal_type",
        ),
        sa.CheckConstraint(
            "status IN ("
            "'draft','pending_approval','approved','rejected','executed','cancelled')",
            name="ck_proposals_status",
        ),
        schema="core",
    )
    op.create_index(
        "ix_core_proposals_initiative_id",
        "proposals",
        ["initiative_id"],
        schema="core",
    )
    op.create_index(
        "ix_core_proposals_status",
        "proposals",
        ["status"],
        schema="core",
    )


def downgrade() -> None:
    op.drop_index(
        "ix_core_proposals_status",
        table_name="proposals",
        schema="core",
    )
    op.drop_index(
        "ix_core_proposals_initiative_id",
        table_name="proposals",
        schema="core",
    )
    op.drop_table("proposals", schema="core")

    op.drop_index(
        "ix_core_payment_ledger_entries_psp_payment_id",
        table_name="payment_ledger_entries",
        schema="core",
    )
    op.drop_index(
        "ix_core_payment_ledger_entries_project_id",
        table_name="payment_ledger_entries",
        schema="core",
    )
    op.drop_index(
        "ix_core_payment_ledger_entries_invoice_id",
        table_name="payment_ledger_entries",
        schema="core",
    )
    op.drop_table("payment_ledger_entries", schema="core")

    op.drop_index(
        "ix_core_payment_invoices_status",
        table_name="payment_invoices",
        schema="core",
    )
    op.drop_index(
        "ix_core_payment_invoices_project_id",
        table_name="payment_invoices",
        schema="core",
    )
    op.drop_table("payment_invoices", schema="core")

    op.drop_constraint(
        "ck_projects_payment_status",
        "projects",
        schema="core",
        type_="check",
    )
    op.drop_column("projects", "payment_status", schema="core")
