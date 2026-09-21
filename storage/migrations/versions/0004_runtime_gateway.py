"""Runtime gateway schema (expand-only).

Revision ID: 0004_runtime_gateway
Revises: 0003_initiative_domain
Create Date: 2026-09-21
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0004_runtime_gateway"
down_revision: Union[str, None] = "0003_initiative_domain"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "gateway_idempotency",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("idempotency_key", sa.Text(), nullable=False),
        sa.Column("request_hash", sa.Text(), nullable=False),
        sa.Column("status", sa.Text(), nullable=False),
        sa.Column("result", postgresql.JSONB(), nullable=True),
        sa.Column("subject_type", sa.Text(), nullable=True),
        sa.Column("subject_id", sa.Text(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.UniqueConstraint("idempotency_key", name="uq_gateway_idempotency_key"),
        sa.CheckConstraint(
            "status IN ('in_progress','completed','failed')",
            name="ck_gateway_idempotency_status",
        ),
        schema="core",
    )
    op.create_index(
        "ix_core_gateway_idempotency_created_at",
        "gateway_idempotency",
        ["created_at"],
        schema="core",
    )

    op.create_table(
        "agent_credentials",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "agent_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("core.agents.id"),
            nullable=False,
        ),
        sa.Column("token_hash", sa.Text(), nullable=False),
        sa.Column("status", sa.Text(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint("token_hash", name="uq_agent_credentials_token_hash"),
        sa.CheckConstraint(
            "status IN ('active','revoked')",
            name="ck_agent_credentials_status",
        ),
        schema="core",
    )
    op.create_index(
        "ix_core_agent_credentials_created_at",
        "agent_credentials",
        ["created_at"],
        schema="core",
    )
    op.create_index(
        "ix_core_agent_credentials_agent_id",
        "agent_credentials",
        ["agent_id"],
        schema="core",
    )


def downgrade() -> None:
    op.drop_index(
        "ix_core_agent_credentials_agent_id",
        table_name="agent_credentials",
        schema="core",
    )
    op.drop_index(
        "ix_core_agent_credentials_created_at",
        table_name="agent_credentials",
        schema="core",
    )
    op.drop_table("agent_credentials", schema="core")
    op.drop_index(
        "ix_core_gateway_idempotency_created_at",
        table_name="gateway_idempotency",
        schema="core",
    )
    op.drop_table("gateway_idempotency", schema="core")
