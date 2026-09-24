---
phase: 05-shared-coding-kernel-m4
plan: 06
subsystem: database
tags: [alembic, postgres, jobs, secret-references, worker-pricing, cost]

requires:
  - phase: 05-shared-coding-kernel-m4
    provides: Wave 0 Nyquist stubs (05-01) including skipped worker pricing tests
  - phase: 04-runtime-gateway-m2-m3
    provides: Alembic 0004 + Task/TaskRun ORM + model_prices loader pattern
provides:
  - core.jobs / job_leases / previews / secret_references via Alembic 0005
  - ORM Job, JobLease, Preview, SecretReference
  - provisional worker_prices.yaml + load_worker_prices / rate_for_class
  - scripts/check_coding_tables.py live-DB assert
affects:
  - 05-07 Worker Controller (writes jobs)
  - 05-08 Gateway coding tools
  - 05-09 orch previews
  - 05-10 GitLab token mint → SecretReference
  - 05-12 COST writer kind=worker/infra

tech-stack:
  added: []
  patterns:
    - "Expand-only Alembic 0005; mint-receipt secret_references (no PAT columns)"
    - "WorkerPriceTable parallel to PriceTable; missing class → None skip path"

key-files:
  created:
    - storage/migrations/versions/0005_coding_jobs.py
    - llm/pricing/worker_prices.yaml
    - scripts/check_coding_tables.py
  modified:
    - storage/db/models.py
    - llm/pricing/loader.py
    - apps/api/settings.py
    - tests/unit/test_worker_pricing.py

key-decisions:
  - "Job status enum QUEUED|RUNNING|SUCCEEDED|FAILED|CANCELLED|ORPHANED via CHECK"
  - "secret_references stores provider/uri/scope/expires/meta mint receipt only (D-19)"
  - "worker_prices provisional:true; coding 50/min, browser 80/min, preview 20/hour"
  - "env.py unchanged — CREATE SCHEMA core already present"

patterns-established:
  - "One job_leases row per job (uq_job_leases_job_id); heartbeat_at for orphan (D-37)"
  - "Settings.worker_prices_path default llm/pricing/worker_prices.yaml"

requirements-completed: []  # Plan frontmatter listed CODE-02/CODE-05 as drivers; SoT+prices only — behavioral closure in 05-07..05-12

duration: 4min
completed: 2026-09-24
---

# Phase 5 Plan 06: Coding Schema + Worker Prices Summary

**Alembic 0005 SoT for jobs/leases/previews/secret_references (mint-receipt only) plus provisional OWNER-PREP §8.1 worker_prices.yaml with loader skip-on-missing.**

## Performance

- **Duration:** 4 min
- **Started:** 2026-09-24T05:12:16Z
- **Completed:** 2026-09-24T05:15:59Z
- **Tasks:** 2/2
- **Files modified:** 7

## Accomplishments

- Blocking `alembic upgrade head` → `0005_coding_jobs`; `scripts/check_coding_tables.py` exits 0
- ORM imports `Job`, `JobLease`, `Preview`, `SecretReference`; FK `task_id` required, `task_run_id` optional
- Provisional worker rates loadable; `tests/unit/test_worker_pricing.py` 2 passed

## Task Commits

Each task was committed atomically (TDD RED→GREEN):

1. **Task 1 RED: check_coding_tables** - `7a56dcb` (test)
2. **Task 1 GREEN: Alembic 0005 + ORM** - `ba6ce15` (feat)
3. **Task 2 RED: unskip worker pricing tests** - `79fe88a` (test)
4. **Task 2 GREEN: worker_prices + loader** - `38e3d12` (feat)

**Plan metadata:** (docs commit after this SUMMARY)

## Files Created/Modified

- `storage/migrations/versions/0005_coding_jobs.py` — expand-only coding SoT tables
- `storage/db/models.py` — Job / JobLease / Preview / SecretReference
- `scripts/check_coding_tables.py` — live DB assert + forbid token columns
- `llm/pricing/worker_prices.yaml` — locked provisional rates
- `llm/pricing/loader.py` — `load_worker_prices` / `rate_for_class`
- `apps/api/settings.py` — `worker_prices_path`
- `tests/unit/test_worker_pricing.py` — unskipped rate + missing-class tests

## Decisions Made

- Preview status CHECK: `allocating|active|expired|released|failed` (allocator lifecycle)
- Adapter CHECK: `stub|openhands|browser` per plan
- No `env.py` edit — core schema already ensured online

## Deviations from Plan

None - plan executed exactly as written.

Minor note: `storage/migrations/env.py` listed in plan files but needed no change (CREATE SCHEMA IF NOT EXISTS core already present).

## Issues Encountered

None

## User Setup Required

None - no external service configuration required. Apply `alembic upgrade head` on any other environments that share this schema.

## Next Phase Readiness

- Schema ready for WC/Gateway job writers (05-07/05-08)
- SecretReference ready for token mint (05-10); COST writer can consume rates in 05-12
- CODE-02/CODE-05 remain open in REQUIREMENTS.md until WC/Gateway/token/COST plans green; this plan delivers SoT + pricing foundation only

## TDD Gate Compliance

- RED then GREEN commits present for both tasks (`test(05-06)` → `feat(05-06)`)

## Self-Check: PASSED

- FOUND: `storage/migrations/versions/0005_coding_jobs.py`
- FOUND: `llm/pricing/worker_prices.yaml`
- FOUND: `scripts/check_coding_tables.py`
- FOUND commits: `7a56dcb`, `ba6ce15`, `79fe88a`, `38e3d12`
- `alembic current` = `0005_coding_jobs`; check script exit 0; pricing tests 2 passed

---
*Phase: 05-shared-coding-kernel-m4*
*Completed: 2026-09-24*
