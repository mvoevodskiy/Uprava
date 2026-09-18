---
phase: 02-governance-kernel-m1
plan: 02
subsystem: database
tags: [alembic, sqlalchemy, postgres, governance, approvals, expand-contract]

requires:
  - phase: 01-foundation-m0
    provides: Alembic 0001 M0 schemas, SQLAlchemy Base/models pattern, compose.dev Postgres
  - phase: 02-governance-kernel-m1
    provides: 02-01 Wave 0 stubs (schema consumed by later unskip)
provides:
  - governance schema + policy_versions / approval_matrix / action_requests
  - core.approvals with expires_at + optimistic version
  - Alembic revision 0002_m1_governance at head
  - scripts/check_governance_tables.py live-DB assert
affects:
  - 02-03 matrix seed
  - 02-04+ PolicyService / Approvals API
  - PLT-02 governance SoT tables

tech-stack:
  added: []
  patterns:
    - "Hand-written expand-only Alembic CREATE SCHEMA + op.create_table (ADR-020)"
    - "governance.* SoT + core.approvals FK to action_requests"
    - "Async SessionLocal check script for post-migrate gate"

key-files:
  created:
    - storage/migrations/versions/0002_m1_governance.py
    - scripts/check_governance_tables.py
  modified:
    - storage/db/models.py
    - storage/migrations/env.py

key-decisions:
  - "Follow RESEARCH recommended DDL exactly (policy_versions, approval_matrix UNIQUE action_type, action_requests, core.approvals)"
  - "scope JSONB NOT NULL DEFAULT '{}' — empty ≠ wildcard (T-02-04)"
  - "version INT NOT NULL DEFAULT 1 for §46 optimistic lock (T-02-02)"
  - "task_id nullable FK to core.tasks for FSM mirror"

patterns-established:
  - "M1 migrations: expand-first; downgrade drops only new objects"
  - "env.py CREATE SCHEMA IF NOT EXISTS includes governance"
  - "scripts/check_*.py async entrypoint with project-root sys.path bootstrap"

requirements-completed: []  # PLT-02 on PLAN for traceability; not complete until OPA/Approvals wired green

duration: 3min
completed: 2026-09-18
---

# Phase 2 Plan 02: Governance Schema + Alembic Migrate Summary

**Expand-only Alembic 0002 creates governance SoT tables + core.approvals (expires_at, version) applied to live Postgres**

## Performance

- **Duration:** 3 min
- **Started:** 2026-09-18T22:05:49Z
- **Completed:** 2026-09-18T22:09:15Z
- **Tasks:** 3/3
- **Files modified:** 4

## Accomplishments

- ORM models: `PolicyVersion`, `ApprovalMatrix`, `ActionRequest`, `Approval` matching RESEARCH DDL (D-05/D-06/D-11–D-14)
- Hand-written `0002_m1_governance` migration: `CREATE SCHEMA governance`, four tables, pending/enabled indexes, FK `core.approvals.action_request_id → governance.action_requests.id`
- Live `make migrate` to head; `scripts/check_governance_tables.py` confirms `core.approvals` + `governance.approval_matrix`

## Task Commits

Each task was committed atomically:

1. **Task 1: ORM models for governance + approvals** - `4e6df49` (feat)
2. **Task 2: Alembic 0002 expand migration** - `689cf7f` (feat)
3. **Task 3: [BLOCKING] Run alembic upgrade head** - `eb0ff56` (feat)

**Plan metadata:** `adc94b4` (docs: complete plan)

## Files Created/Modified

- `storage/db/models.py` — four M1 governance/approval mapped classes + indexes
- `storage/migrations/versions/0002_m1_governance.py` — expand migration (down_revision `0001_m0_initial`)
- `storage/migrations/env.py` — ensure `governance` schema exists online
- `scripts/check_governance_tables.py` — async pg_tables assert for migrate gate

## Decisions Made

- Matched RESEARCH recommended schema verbatim (no alternate table names)
- Added nullable `task_id` FK to `core.tasks` for FSM mirror (RESEARCH nullable link)
- Indexes: `ix_core_approvals_status_expires_at`, `ix_governance_approval_matrix_enabled` for pending list / enabled matrix scans

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Stale venv shebangs after uklad→uprava rename**
- **Found during:** Task 3 (`make migrate`)
- **Issue:** `.venv/bin/alembic` shebang pointed at `/Projects/uklad/.venv/bin/python3` → exit 127
- **Fix:** Rewrote shebangs in `.venv/bin/*` to uprava path (local/.gitignored only)
- **Files modified:** `.venv/bin/*` (not committed)
- **Verification:** `make migrate` exits 0; alembic current = `0002_m1_governance`
- **Committed in:** N/A (venv)

**2. [Rule 3 - Blocking] Check script ModuleNotFoundError for storage**
- **Found during:** Task 3 (check script)
- **Issue:** Running `scripts/*.py` puts `scripts/` on `sys.path[0]`, not project root
- **Fix:** Insert project root into `sys.path` before importing `storage`
- **Files modified:** `scripts/check_governance_tables.py`
- **Verification:** script exits 0 with OK message
- **Committed in:** `eb0ff56`

---

**Total deviations:** 2 auto-fixed (2× Rule 3 blocking)
**Impact on plan:** Unblocked live migrate gate only; no schema scope change.

## Issues Encountered

- Fresh compose Postgres required start (`docker compose -f compose.dev.yml up -d postgres`) before migrate — expected for empty local env
- Editable install metadata still references uklad path; imports work from project cwd / path bootstrap

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- DB SoT ready for matrix seed (02-03) and Approval/PolicyService plans
- No blockers for subsequent phase-2 plans that need these tables
- PLT-02 remains open until OPA client + approvals API green

## Self-Check: PASSED

- FOUND: `storage/db/models.py`, `storage/migrations/versions/0002_m1_governance.py`, `scripts/check_governance_tables.py`
- FOUND commits: `4e6df49`, `689cf7f`, `eb0ff56`
- Verification: `make migrate` + check script OK; alembic head `0002_m1_governance`

---
*Phase: 02-governance-kernel-m1*
*Completed: 2026-09-18*
