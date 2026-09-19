"""Assert initiative domain tables exist and seed PipelineProfiles after migrate."""

from __future__ import annotations

import asyncio
import sys
from pathlib import Path

# scripts/ is not a package root — ensure project root is importable
_ROOT = Path(__file__).resolve().parents[1]
if str(_ROOT) not in sys.path:
    sys.path.insert(0, str(_ROOT))

from sqlalchemy import text

from domain.initiatives.seed_profiles import seed_profiles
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
                            'initiatives',
                            'pipeline_profiles',
                            'initiative_stages',
                            'cost_attributions'
                          )
                        ORDER BY tablename
                        """
                    )
                )
            ).all()
            found = {(r.schemaname, r.tablename) for r in rows}
            required = {
                ("core", "initiatives"),
                ("core", "pipeline_profiles"),
                ("core", "initiative_stages"),
                ("core", "cost_attributions"),
            }
            missing = required - found
            if missing:
                print(f"MISSING tables: {sorted(missing)}", file=sys.stderr)
                return 1

            profiles = await seed_profiles(session)
            await session.commit()

            count_row = (
                await session.execute(
                    text("SELECT COUNT(*) AS n FROM core.pipeline_profiles")
                )
            ).one()
            if int(count_row.n) < 2:
                print(
                    f"EXPECTED >=2 pipeline_profiles, got {count_row.n}",
                    file=sys.stderr,
                )
                return 1

            staged = (
                await session.execute(
                    text(
                        """
                        SELECT code, config -> 'stages' AS stages
                        FROM core.pipeline_profiles
                        WHERE code IN ('OWNER_DIRECTED', 'CLIENT_DELIVERY')
                        """
                    )
                )
            ).all()
            if len(staged) < 2:
                print("EXPECTED OWNER_DIRECTED and CLIENT_DELIVERY profiles", file=sys.stderr)
                return 1
            for row in staged:
                stages = row.stages
                if not isinstance(stages, list) or len(stages) < 1:
                    print(f"Profile {row.code} missing stages[]", file=sys.stderr)
                    return 1

            # Legacy projects remain queryable with initiative_id NULL
            await session.execute(
                text("SELECT id FROM core.projects WHERE initiative_id IS NULL LIMIT 1")
            )

            print(
                f"OK: initiative tables present; "
                f"{len(profiles)} seed profile row(s); "
                f"{count_row.n} pipeline_profiles total"
            )
            return 0
    finally:
        await dispose_engine()


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
