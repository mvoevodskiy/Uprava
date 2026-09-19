"""Initiative domain schema (expand-only).

Revision ID: 0003_initiative_domain
Revises: 0002_m1_governance
Create Date: 2026-09-19
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0003_initiative_domain"
down_revision: Union[str, None] = "0002_m1_governance"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "pipeline_profiles",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("code", sa.Text(), nullable=False, unique=True),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column(
            "config",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        schema="core",
    )

    op.create_table(
        "initiatives",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("initiative_type", sa.Text(), nullable=False),
        sa.Column(
            "pipeline_profile_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("core.pipeline_profiles.id"),
            nullable=True,
        ),
        sa.Column("client_source", sa.Text(), nullable=True),
        sa.Column(
            "parent_initiative_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("core.initiatives.id"),
            nullable=True,
        ),
        sa.Column("status", sa.Text(), nullable=False, server_default=sa.text("'active'")),
        sa.Column("approved_budget_minor", sa.BigInteger(), nullable=True),
        sa.Column(
            "spent_minor",
            sa.BigInteger(),
            nullable=False,
            server_default=sa.text("0"),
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
            "initiative_type IN ("
            "'OWNER_DIRECTED','OWNER_SPONSORED_COMMERCIAL','AUTONOMOUS_COMMERCIAL',"
            "'CLIENT_DELIVERY','INTERNAL_CAPABILITY')",
            name="ck_initiatives_initiative_type",
        ),
        sa.CheckConstraint(
            "client_source IS NULL OR client_source IN ("
            "'owner_provided','trusted_referral','inbound','autonomous_pipeline')",
            name="ck_initiatives_client_source",
        ),
        schema="core",
    )
    op.create_index(
        "ix_core_initiatives_initiative_type",
        "initiatives",
        ["initiative_type"],
        schema="core",
    )

    op.create_table(
        "initiative_stages",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "initiative_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("core.initiatives.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("stage_code", sa.Text(), nullable=False),
        sa.Column("sort_order", sa.Integer(), nullable=False),
        sa.Column(
            "enabled",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("true"),
        ),
        sa.UniqueConstraint(
            "initiative_id",
            "stage_code",
            name="uq_initiative_stages_initiative_stage",
        ),
        schema="core",
    )

    op.create_table(
        "cost_attributions",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "initiative_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("core.initiatives.id"),
            nullable=False,
        ),
        sa.Column(
            "task_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("core.tasks.id"),
            nullable=False,
        ),
        sa.Column(
            "project_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("core.projects.id"),
            nullable=True,
        ),
        sa.Column("kind", sa.Text(), nullable=False),
        sa.Column("amount_minor", sa.BigInteger(), nullable=False),
        sa.Column("currency", sa.Text(), nullable=False, server_default=sa.text("'RUB'")),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("actor_id", sa.Text(), nullable=True),
        sa.CheckConstraint(
            "kind IN ('model','worker','infra','tool')",
            name="ck_cost_attributions_kind",
        ),
        sa.CheckConstraint("amount_minor >= 0", name="ck_cost_attributions_amount_minor"),
        schema="core",
    )
    op.create_index(
        "ix_core_cost_attributions_initiative_id",
        "cost_attributions",
        ["initiative_id"],
        schema="core",
    )

    op.add_column(
        "projects",
        sa.Column(
            "initiative_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("core.initiatives.id"),
            nullable=True,
        ),
        schema="core",
    )
    op.add_column(
        "projects",
        sa.Column("order_value_minor", sa.BigInteger(), nullable=True),
        schema="core",
    )
    op.add_column(
        "projects",
        sa.Column(
            "acceptance_status",
            sa.Text(),
            nullable=False,
            server_default=sa.text("'none'"),
        ),
        schema="core",
    )
    op.add_column(
        "projects",
        sa.Column("acceptance_at", sa.DateTime(timezone=True), nullable=True),
        schema="core",
    )
    op.add_column(
        "projects",
        sa.Column("rework_cost_minor", sa.BigInteger(), nullable=True),
        schema="core",
    )
    op.create_check_constraint(
        "ck_projects_acceptance_status",
        "projects",
        "acceptance_status IN ('none','pending','accepted','rejected')",
        schema="core",
    )


def downgrade() -> None:
    op.drop_constraint(
        "ck_projects_acceptance_status",
        "projects",
        schema="core",
        type_="check",
    )
    op.drop_column("projects", "rework_cost_minor", schema="core")
    op.drop_column("projects", "acceptance_at", schema="core")
    op.drop_column("projects", "acceptance_status", schema="core")
    op.drop_column("projects", "order_value_minor", schema="core")
    op.drop_column("projects", "initiative_id", schema="core")

    op.drop_index(
        "ix_core_cost_attributions_initiative_id",
        table_name="cost_attributions",
        schema="core",
    )
    op.drop_table("cost_attributions", schema="core")
    op.drop_table("initiative_stages", schema="core")
    op.drop_index(
        "ix_core_initiatives_initiative_type",
        table_name="initiatives",
        schema="core",
    )
    op.drop_table("initiatives", schema="core")
    op.drop_table("pipeline_profiles", schema="core")
