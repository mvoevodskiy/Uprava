"""Coding kernel SoT: jobs, leases, previews, secret_references (expand-only).

Revision ID: 0005_coding_jobs
Revises: 0004_runtime_gateway
Create Date: 2026-09-24
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0005_coding_jobs"
down_revision: Union[str, None] = "0004_runtime_gateway"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "jobs",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "task_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("core.tasks.id"),
            nullable=False,
        ),
        sa.Column(
            "task_run_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("core.task_runs.id"),
            nullable=True,
        ),
        sa.Column("status", sa.Text(), nullable=False),
        sa.Column("profile", sa.Text(), nullable=False),
        sa.Column("adapter", sa.Text(), nullable=False),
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
        sa.Column("terminal_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "meta",
            postgresql.JSONB(),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "status IN ("
            "'QUEUED','RUNNING','SUCCEEDED','FAILED','CANCELLED','ORPHANED')",
            name="ck_jobs_status",
        ),
        sa.CheckConstraint(
            "adapter IN ('stub','openhands','browser')",
            name="ck_jobs_adapter",
        ),
        schema="core",
    )
    op.create_index(
        "ix_core_jobs_task_id",
        "jobs",
        ["task_id"],
        schema="core",
    )
    op.create_index(
        "ix_core_jobs_task_run_id",
        "jobs",
        ["task_run_id"],
        schema="core",
    )
    op.create_index(
        "ix_core_jobs_status",
        "jobs",
        ["status"],
        schema="core",
    )
    op.create_index(
        "ix_core_jobs_created_at",
        "jobs",
        ["created_at"],
        schema="core",
    )

    op.create_table(
        "job_leases",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "job_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("core.jobs.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "heartbeat_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("owner_worker_id", sa.Text(), nullable=False),
        sa.UniqueConstraint("job_id", name="uq_job_leases_job_id"),
        schema="core",
    )
    op.create_index(
        "ix_core_job_leases_heartbeat_at",
        "job_leases",
        ["heartbeat_at"],
        schema="core",
    )

    op.create_table(
        "previews",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "initiative_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("core.initiatives.id"),
            nullable=False,
        ),
        sa.Column(
            "job_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("core.jobs.id"),
            nullable=True,
        ),
        sa.Column("port", sa.Integer(), nullable=False),
        sa.Column("lan_url", sa.Text(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("status", sa.Text(), nullable=False),
        sa.CheckConstraint(
            "status IN ('allocating','active','expired','released','failed')",
            name="ck_previews_status",
        ),
        schema="core",
    )
    op.create_index(
        "ix_core_previews_initiative_id",
        "previews",
        ["initiative_id"],
        schema="core",
    )
    op.create_index(
        "ix_core_previews_expires_at",
        "previews",
        ["expires_at"],
        schema="core",
    )
    op.create_index(
        "ix_core_previews_job_id",
        "previews",
        ["job_id"],
        schema="core",
    )

    op.create_table(
        "secret_references",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("provider", sa.Text(), nullable=False),
        sa.Column("uri", sa.Text(), nullable=False),
        sa.Column("scope", sa.Text(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "job_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("core.jobs.id"),
            nullable=True,
        ),
        sa.Column(
            "meta",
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
            "provider IN ('gitlab_ce')",
            name="ck_secret_references_provider",
        ),
        schema="core",
    )
    op.create_index(
        "ix_core_secret_references_job_id",
        "secret_references",
        ["job_id"],
        schema="core",
    )
    op.create_index(
        "ix_core_secret_references_expires_at",
        "secret_references",
        ["expires_at"],
        schema="core",
    )


def downgrade() -> None:
    op.drop_index(
        "ix_core_secret_references_expires_at",
        table_name="secret_references",
        schema="core",
    )
    op.drop_index(
        "ix_core_secret_references_job_id",
        table_name="secret_references",
        schema="core",
    )
    op.drop_table("secret_references", schema="core")
    op.drop_index(
        "ix_core_previews_job_id",
        table_name="previews",
        schema="core",
    )
    op.drop_index(
        "ix_core_previews_expires_at",
        table_name="previews",
        schema="core",
    )
    op.drop_index(
        "ix_core_previews_initiative_id",
        table_name="previews",
        schema="core",
    )
    op.drop_table("previews", schema="core")
    op.drop_index(
        "ix_core_job_leases_heartbeat_at",
        table_name="job_leases",
        schema="core",
    )
    op.drop_table("job_leases", schema="core")
    op.drop_index("ix_core_jobs_created_at", table_name="jobs", schema="core")
    op.drop_index("ix_core_jobs_status", table_name="jobs", schema="core")
    op.drop_index("ix_core_jobs_task_run_id", table_name="jobs", schema="core")
    op.drop_index("ix_core_jobs_task_id", table_name="jobs", schema="core")
    op.drop_table("jobs", schema="core")
