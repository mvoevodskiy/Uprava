"""Assert coding-kernel SoT tables exist after alembic 0005 (CODE-02 / D-12..D-14/D-19)."""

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
    ("core", "jobs"),
    ("core", "job_leases"),
    ("core", "previews"),
    ("core", "secret_references"),
}

# Mint-receipt schema only — never plaintext/ciphertext PAT columns (T-05-06-01 / D-19).
FORBIDDEN_SECRET_COLUMNS = {
    "token",
    "token_ciphertext",
    "pat",
    "password",
    "secret",
    "access_token",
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
                            'jobs',
                            'job_leases',
                            'previews',
                            'secret_references'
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

            job_cols = (
                await session.execute(
                    text(
                        """
                        SELECT column_name, is_nullable
                        FROM information_schema.columns
                        WHERE table_schema = 'core' AND table_name = 'jobs'
                        """
                    )
                )
            ).all()
            job_by_name = {r.column_name: r.is_nullable for r in job_cols}
            for required in ("id", "task_id", "task_run_id", "status", "profile", "adapter", "meta"):
                if required not in job_by_name:
                    print(f"MISSING jobs column: {required}", file=sys.stderr)
                    return 1
            if job_by_name["task_id"] != "NO":
                print("EXPECTED jobs.task_id NOT NULL", file=sys.stderr)
                return 1
            if job_by_name["task_run_id"] != "YES":
                print("EXPECTED jobs.task_run_id nullable", file=sys.stderr)
                return 1

            status_ck = (
                await session.execute(
                    text(
                        """
                        SELECT pg_get_constraintdef(c.oid) AS ck_def
                        FROM pg_constraint c
                        JOIN pg_class t ON c.conrelid = t.oid
                        JOIN pg_namespace n ON t.relnamespace = n.oid
                        WHERE n.nspname = 'core'
                          AND t.relname = 'jobs'
                          AND c.contype = 'c'
                          AND c.conname = 'ck_jobs_status'
                        """
                    )
                )
            ).one_or_none()
            if status_ck is None:
                print("MISSING ck_jobs_status check constraint", file=sys.stderr)
                return 1
            ck_def = str(status_ck.ck_def)
            for status in (
                "QUEUED",
                "RUNNING",
                "SUCCEEDED",
                "FAILED",
                "CANCELLED",
                "ORPHANED",
            ):
                if status not in ck_def:
                    print(f"ck_jobs_status missing {status}: {ck_def}", file=sys.stderr)
                    return 1

            secret_cols = (
                await session.execute(
                    text(
                        """
                        SELECT column_name
                        FROM information_schema.columns
                        WHERE table_schema = 'core' AND table_name = 'secret_references'
                        """
                    )
                )
            ).all()
            secret_names = {r.column_name for r in secret_cols}
            for required in ("id", "provider", "uri", "scope", "expires_at", "job_id", "meta"):
                if required not in secret_names:
                    print(f"MISSING secret_references column: {required}", file=sys.stderr)
                    return 1
            bad = secret_names & FORBIDDEN_SECRET_COLUMNS
            if bad:
                print(
                    f"FORBIDDEN plaintext secret columns: {sorted(bad)}",
                    file=sys.stderr,
                )
                return 1

            print(
                "OK: core.jobs, core.job_leases, core.previews, "
                "core.secret_references present (mint-receipt schema)"
            )
            return 0
    finally:
        await dispose_engine()


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
