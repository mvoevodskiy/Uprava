"""Assert M1 governance SoT tables exist after alembic upgrade head."""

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
                        WHERE (schemaname = 'governance' AND tablename = 'approval_matrix')
                           OR (schemaname = 'core' AND tablename = 'approvals')
                        ORDER BY schemaname, tablename
                        """
                    )
                )
            ).all()
            found = {(r.schemaname, r.tablename) for r in rows}
            required = {("governance", "approval_matrix"), ("core", "approvals")}
            missing = required - found
            if missing:
                print(f"MISSING tables: {sorted(missing)}", file=sys.stderr)
                return 1
            print("OK: core.approvals and governance.approval_matrix present")
            return 0
    finally:
        await dispose_engine()


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
