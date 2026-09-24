"""Channels M5 SoT: peers, dialog sessions, callback tokens, settings, CEO messages.

Revision ID: 0006_channels_m5
Revises: 0005_coding_jobs
Create Date: 2026-09-24
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0006_channels_m5"
down_revision: Union[str, None] = "0005_coding_jobs"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_BRIEF_DEFAULT = (
    '\'{"timezone": "Europe/Moscow", "slots": ["09:00", "18:00"]}\'::jsonb'
)


def upgrade() -> None:
    op.create_table(
        "channel_peers",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("channel", sa.Text(), nullable=False),
        sa.Column("peer_id", sa.Text(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(
            "channel IN ('telegram', 'vk')",
            name="ck_channel_peers_channel",
        ),
        sa.UniqueConstraint(
            "channel",
            "peer_id",
            name="uq_channel_peers_channel_peer_id",
        ),
        schema="core",
    )
    op.create_index(
        "ix_core_channel_peers_channel",
        "channel_peers",
        ["channel"],
        schema="core",
    )

    op.create_table(
        "channel_dialog_sessions",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("channel", sa.Text(), nullable=False),
        sa.Column("peer_id", sa.Text(), nullable=False),
        sa.Column("step", sa.Text(), nullable=False),
        sa.Column(
            "draft",
            postgresql.JSONB(),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "channel IN ('telegram', 'vk')",
            name="ck_channel_dialog_sessions_channel",
        ),
        schema="core",
    )
    op.create_index(
        "ix_core_channel_dialog_sessions_peer",
        "channel_dialog_sessions",
        ["channel", "peer_id"],
        schema="core",
    )
    op.create_index(
        "ix_core_channel_dialog_sessions_expires_at",
        "channel_dialog_sessions",
        ["expires_at"],
        schema="core",
    )

    op.create_table(
        "channel_callback_tokens",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("token_hash", sa.Text(), nullable=False),
        sa.Column(
            "approval_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("core.approvals.id"),
            nullable=False,
        ),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("action", sa.Text(), nullable=False),
        sa.Column("exp", sa.DateTime(timezone=True), nullable=False),
        sa.Column("hmac_digest", sa.Text(), nullable=False),
        sa.Column("consumed_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(
            "action IN ('approve', 'reject')",
            name="ck_channel_callback_tokens_action",
        ),
        sa.UniqueConstraint(
            "token_hash",
            name="uq_channel_callback_tokens_token_hash",
        ),
        schema="core",
    )
    op.create_index(
        "ix_core_channel_callback_tokens_approval_id",
        "channel_callback_tokens",
        ["approval_id"],
        schema="core",
    )
    op.create_index(
        "ix_core_channel_callback_tokens_exp",
        "channel_callback_tokens",
        ["exp"],
        schema="core",
    )

    op.create_table(
        "channel_settings",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("key", sa.Text(), nullable=False),
        sa.Column(
            "brief_schedule",
            postgresql.JSONB(),
            server_default=sa.text(_BRIEF_DEFAULT),
            nullable=False,
        ),
        sa.Column(
            "secret_uri_telegram",
            sa.Text(),
            nullable=False,
            server_default=sa.text(
                "'secret_store://telegram/prod/bot_token'"
            ),
        ),
        sa.Column(
            "secret_uri_vk",
            sa.Text(),
            nullable=False,
            server_default=sa.text("'secret_store://vk/prod/bot_token'"),
        ),
        sa.UniqueConstraint("key", name="uq_channel_settings_key"),
        schema="core",
    )

    # Seed singleton default row (URI refs only — no plaintext tokens).
    op.execute(
        sa.text(
            """
            INSERT INTO core.channel_settings (
                id, key, brief_schedule, secret_uri_telegram, secret_uri_vk
            ) VALUES (
                gen_random_uuid(),
                'default',
                '{"timezone": "Europe/Moscow", "slots": ["09:00", "18:00"]}'::jsonb,
                'secret_store://telegram/prod/bot_token',
                'secret_store://vk/prod/bot_token'
            )
            """
        )
    )

    op.create_table(
        "ceo_chat_messages",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("role", sa.Text(), nullable=False),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column(
            "task_run_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("core.task_runs.id"),
            nullable=True,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "role IN ('owner', 'agent')",
            name="ck_ceo_chat_messages_role",
        ),
        schema="core",
    )
    op.create_index(
        "ix_core_ceo_chat_messages_task_run_id",
        "ceo_chat_messages",
        ["task_run_id"],
        schema="core",
    )
    op.create_index(
        "ix_core_ceo_chat_messages_created_at",
        "ceo_chat_messages",
        ["created_at"],
        schema="core",
    )


def downgrade() -> None:
    op.drop_index(
        "ix_core_ceo_chat_messages_created_at",
        table_name="ceo_chat_messages",
        schema="core",
    )
    op.drop_index(
        "ix_core_ceo_chat_messages_task_run_id",
        table_name="ceo_chat_messages",
        schema="core",
    )
    op.drop_table("ceo_chat_messages", schema="core")
    op.drop_table("channel_settings", schema="core")
    op.drop_index(
        "ix_core_channel_callback_tokens_exp",
        table_name="channel_callback_tokens",
        schema="core",
    )
    op.drop_index(
        "ix_core_channel_callback_tokens_approval_id",
        table_name="channel_callback_tokens",
        schema="core",
    )
    op.drop_table("channel_callback_tokens", schema="core")
    op.drop_index(
        "ix_core_channel_dialog_sessions_expires_at",
        table_name="channel_dialog_sessions",
        schema="core",
    )
    op.drop_index(
        "ix_core_channel_dialog_sessions_peer",
        table_name="channel_dialog_sessions",
        schema="core",
    )
    op.drop_table("channel_dialog_sessions", schema="core")
    op.drop_index(
        "ix_core_channel_peers_channel",
        table_name="channel_peers",
        schema="core",
    )
    op.drop_table("channel_peers", schema="core")
