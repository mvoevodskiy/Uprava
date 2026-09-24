"""Assert channels SoT tables exist after alembic 0006 (CHAT-01/03 / D-08/D-15/D-17)."""

from __future__ import annotations

import asyncio
import sys
from pathlib import Path

# scripts/ is not a package root — ensure project root is importable
_ROOT = Path(__file__).resolve().parents[1]
if str(_ROOT) not in sys.path:
    sys.path.insert(0, str(_ROOT))

from sqlalchemy import text

from storage.db.session import SessionLocal, dispose_engine

REQUIRED_TABLES = {
    ("core", "channel_peers"),
    ("core", "channel_dialog_sessions"),
    ("core", "channel_callback_tokens"),
    ("core", "channel_settings"),
    ("core", "ceo_chat_messages"),
}

# channel_settings stores URI refs only — never plaintext bot tokens (T-06-08 / SPEC-10).
FORBIDDEN_SETTINGS_COLUMNS = {
    "token",
    "bot_token",
    "telegram_bot_token",
    "vk_bot_token",
    "password",
    "secret",
    "access_token",
    "hmac_key",
}


async def main() -> int:
    try:
        async with SessionLocal() as session:
            rows = (
                await session.execute(
                    text(
                        """
                        SELECT schemaname, tablename
                        FROM pg_tables
                        WHERE schemaname = 'core'
                          AND tablename IN (
                            'channel_peers',
                            'channel_dialog_sessions',
                            'channel_callback_tokens',
                            'channel_settings',
                            'ceo_chat_messages'
                          )
                        ORDER BY tablename
                        """
                    )
                )
            ).all()
            found = {(r.schemaname, r.tablename) for r in rows}
            missing = REQUIRED_TABLES - found
            if missing:
                print(f"MISSING tables: {sorted(missing)}", file=sys.stderr)
                return 1

            peer_cols = (
                await session.execute(
                    text(
                        """
                        SELECT column_name
                        FROM information_schema.columns
                        WHERE table_schema = 'core' AND table_name = 'channel_peers'
                        """
                    )
                )
            ).all()
            peer_names = {r.column_name for r in peer_cols}
            for required in ("id", "channel", "peer_id", "created_at", "revoked_at"):
                if required not in peer_names:
                    print(f"MISSING channel_peers column: {required}", file=sys.stderr)
                    return 1

            uq = (
                await session.execute(
                    text(
                        """
                        SELECT c.conname
                        FROM pg_constraint c
                        JOIN pg_class t ON c.conrelid = t.oid
                        JOIN pg_namespace n ON t.relnamespace = n.oid
                        WHERE n.nspname = 'core'
                          AND t.relname = 'channel_peers'
                          AND c.contype = 'u'
                          AND c.conname = 'uq_channel_peers_channel_peer_id'
                        """
                    )
                )
            ).one_or_none()
            if uq is None:
                print("MISSING uq_channel_peers_channel_peer_id", file=sys.stderr)
                return 1

            channel_ck = (
                await session.execute(
                    text(
                        """
                        SELECT pg_get_constraintdef(c.oid) AS ck_def
                        FROM pg_constraint c
                        JOIN pg_class t ON c.conrelid = t.oid
                        JOIN pg_namespace n ON t.relnamespace = n.oid
                        WHERE n.nspname = 'core'
                          AND t.relname = 'channel_peers'
                          AND c.contype = 'c'
                          AND c.conname = 'ck_channel_peers_channel'
                        """
                    )
                )
            ).one_or_none()
            if channel_ck is None:
                print("MISSING ck_channel_peers_channel", file=sys.stderr)
                return 1
            ck_def = str(channel_ck.ck_def)
            for ch in ("telegram", "vk"):
                if ch not in ck_def:
                    print(f"ck_channel_peers_channel missing {ch}: {ck_def}", file=sys.stderr)
                    return 1

            session_cols = (
                await session.execute(
                    text(
                        """
                        SELECT column_name
                        FROM information_schema.columns
                        WHERE table_schema = 'core'
                          AND table_name = 'channel_dialog_sessions'
                        """
                    )
                )
            ).all()
            session_names = {r.column_name for r in session_cols}
            for required in (
                "id",
                "channel",
                "peer_id",
                "step",
                "draft",
                "expires_at",
                "updated_at",
            ):
                if required not in session_names:
                    print(
                        f"MISSING channel_dialog_sessions column: {required}",
                        file=sys.stderr,
                    )
                    return 1

            token_cols = (
                await session.execute(
                    text(
                        """
                        SELECT column_name
                        FROM information_schema.columns
                        WHERE table_schema = 'core'
                          AND table_name = 'channel_callback_tokens'
                        """
                    )
                )
            ).all()
            token_names = {r.column_name for r in token_cols}
            for required in (
                "id",
                "token_hash",
                "approval_id",
                "version",
                "action",
                "exp",
                "hmac_digest",
                "consumed_at",
            ):
                if required not in token_names:
                    print(
                        f"MISSING channel_callback_tokens column: {required}",
                        file=sys.stderr,
                    )
                    return 1

            settings_cols = (
                await session.execute(
                    text(
                        """
                        SELECT column_name
                        FROM information_schema.columns
                        WHERE table_schema = 'core' AND table_name = 'channel_settings'
                        """
                    )
                )
            ).all()
            settings_names = {r.column_name for r in settings_cols}
            for required in (
                "id",
                "key",
                "brief_schedule",
                "secret_uri_telegram",
                "secret_uri_vk",
            ):
                if required not in settings_names:
                    print(f"MISSING channel_settings column: {required}", file=sys.stderr)
                    return 1
            bad = settings_names & FORBIDDEN_SETTINGS_COLUMNS
            if bad:
                print(
                    f"FORBIDDEN plaintext secret columns: {sorted(bad)}",
                    file=sys.stderr,
                )
                return 1

            # Seeded default URI refs (audit/status) — not plaintext tokens.
            uri_row = (
                await session.execute(
                    text(
                        """
                        SELECT secret_uri_telegram, secret_uri_vk, brief_schedule
                        FROM core.channel_settings
                        WHERE key = 'default'
                        """
                    )
                )
            ).one_or_none()
            if uri_row is None:
                print("MISSING channel_settings default row", file=sys.stderr)
                return 1
            if uri_row.secret_uri_telegram != "secret_store://telegram/prod/bot_token":
                print(
                    f"UNEXPECTED secret_uri_telegram: {uri_row.secret_uri_telegram}",
                    file=sys.stderr,
                )
                return 1
            if uri_row.secret_uri_vk != "secret_store://vk/prod/bot_token":
                print(
                    f"UNEXPECTED secret_uri_vk: {uri_row.secret_uri_vk}",
                    file=sys.stderr,
                )
                return 1

            ceo_cols = (
                await session.execute(
                    text(
                        """
                        SELECT column_name
                        FROM information_schema.columns
                        WHERE table_schema = 'core' AND table_name = 'ceo_chat_messages'
                        """
                    )
                )
            ).all()
            ceo_names = {r.column_name for r in ceo_cols}
            for required in ("id", "role", "body", "task_run_id", "created_at"):
                if required not in ceo_names:
                    print(f"MISSING ceo_chat_messages column: {required}", file=sys.stderr)
                    return 1

            print(
                "OK: core.channel_peers, channel_dialog_sessions, "
                "channel_callback_tokens, channel_settings, ceo_chat_messages present"
            )
            return 0
    finally:
        await dispose_engine()


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
