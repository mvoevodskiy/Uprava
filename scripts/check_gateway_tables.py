"""Assert gateway runtime tables exist after migrate (0004)."""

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
                            'gateway_idempotency',
                            'agent_credentials'
                          )
                        ORDER BY tablename
                        """
                    )
                )
            ).all()
            found = {(r.schemaname, r.tablename) for r in rows}
            required = {
                ("core", "gateway_idempotency"),
                ("core", "agent_credentials"),
            }
            missing = required - found
            if missing:
                print(f"MISSING tables: {sorted(missing)}", file=sys.stderr)
                return 1

            # Sanity: UNIQUE / FK objects exist
            constraints = (
                await session.execute(
                    text(
                        """
                        SELECT c.conname
                        FROM pg_constraint c
                        JOIN pg_namespace n ON n.oid = c.connamespace
                        WHERE n.nspname = 'core'
                          AND c.conname IN (
                            'uq_gateway_idempotency_key',
                            'ck_gateway_idempotency_status',
                            'uq_agent_credentials_token_hash',
                            'ck_agent_credentials_status'
                          )
                        """
                    )
                )
            ).all()
            found_c = {r.conname for r in constraints}
            expected_c = {
                "uq_gateway_idempotency_key",
                "ck_gateway_idempotency_status",
                "uq_agent_credentials_token_hash",
                "ck_agent_credentials_status",
            }
            missing_c = expected_c - found_c
            if missing_c:
                print(f"MISSING constraints: {sorted(missing_c)}", file=sys.stderr)
                return 1

            print("OK: gateway_idempotency and agent_credentials present")
            return 0
    finally:
        await dispose_engine()


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
