---
phase: 03-initiative-domain
plan: 03
subsystem: domain
tags: [initiatives, cost-attributions, commercial-aggregate, pipeline-profile, margin]

requires:
  - phase: 03-initiative-domain
    provides: "Alembic 0003 schema, enums, PipelineProfile seed (03-02)"
provides:
  - "create_initiative with CLIENT_DELIVERY auto-Project (D-15)"
  - "assign_pipeline_profile stage replace (D-06)"
  - "create_cost_attribution with task_id gate (D-09)"
  - "commercial_ai_cost_aggregate via COMMERCIAL_TYPES (D-11–D-13)"
  - "compute_margin pure read (D-02)"
affects:
  - 03-04
  - 03-05
  - 03-06

tech-stack:
  added: []
  patterns:
    - "Domain ValidationError/NotFoundError/ConflictError mapped later by routes"
    - "Repository flush-only; service owns commit + audit/outbox"
    - "Commercial membership solely via COMMERCIAL_TYPES frozenset join"

key-files:
  created:
    - domain/initiatives/service.py
    - storage/repositories/initiatives.py
  modified:
    - domain/initiatives/__init__.py
    - tests/unit/test_initiative_enums.py
    - tests/unit/test_commercial_aggregate.py
    - tests/unit/test_profile_materialize.py

key-decisions:
  - "spent_minor never incremented on cost create — attributions SoT"
  - "materialize_profile_stages is pure stages_from_profile_config; assign does DELETE+INSERT"
  - "Unit commercial isolation hits compose Postgres; Wave 0 stubs import domain.initiatives.service"

patterns-established:
  - "create_initiative mirrors commands.create_project audit/outbox; CLIENT_DELIVERY adds Project same txn"
  - "link_project_to_initiative for non-auto types (D-16)"
  - "Parent isolation: aggregates group by attribution.initiative_id only"

requirements-completed: [INIT-01, INIT-02, INIT-03, INIT-04, COST-01, COST-02, COST-03]

duration: 3min
completed: 2026-09-19
---

# Phase 3 Plan 03: Initiative domain services Summary

**Domain services for initiative create/profile/link, cost write with task_id gate, commercial aggregate (COMMERCIAL_TYPES + ratio=None), and pure compute_margin — unit tests green.**

## Performance

- **Duration:** 3 min
- **Started:** 2026-09-19T07:21:37Z
- **Completed:** 2026-09-19T07:24:23Z
- **Tasks:** 2/2
- **Files modified:** 6

## Accomplishments

- `create_initiative` validates type/client_source; CLIENT_DELIVERY auto-creates Project; OWNER_DIRECTED does not
- `assign_pipeline_profile` replaces stages from profile.config `stages[]`; `link_project_to_initiative` for D-16
- `create_cost_attribution` requires task linked to initiative; no `spent_minor` dual-write
- `commercial_ai_cost_aggregate` excludes OWNER_DIRECTED / INTERNAL_CAPABILITY; `compute_margin` never persisted
- Unskipped unit tests: enums, profile materialize, commercial isolation (13 passed)

## Task Commits

Each task was committed atomically:

1. **Task 1: Create / profile / stage domain services** - `dc1877a` (feat)
2. **Task 2: Cost write + commercial aggregate + margin** - `1a2a1b3` (feat)

**Plan metadata:** `c104e67` (docs: complete plan)

## Files Created/Modified

- `domain/initiatives/service.py` — create, assign, toggle, link, cost, aggregate, margin
- `storage/repositories/initiatives.py` — get/list/create/replace_stages/cost helpers
- `domain/initiatives/__init__.py` — public re-exports
- `tests/unit/test_initiative_enums.py` — unskipped against `enums` validators
- `tests/unit/test_profile_materialize.py` — unskipped against `stages_from_profile_config`
- `tests/unit/test_commercial_aggregate.py` — unskipped; DB isolation + task_id + margin

## Decisions Made

- Attributions remain SoT: cost create does not bump `spent_minor`
- Profile materialize exposed as pure `materialize_profile_stages` alias for unit tests; service assign owns DB replace
- Commercial tests use compose Postgres (no in-memory session fixture yet)

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing Critical] Wave 0 stub imports pointed at non-existent modules**
- **Found during:** Task 2 (unskip unit tests)
- **Issue:** Stubs imported `domain.initiatives.validators`, `.commercial`, `.profile` — plan colocates logic in `service.py` / `enums.py`
- **Fix:** Pointed tests at real exports (`enums` validators, `service.commercial_ai_cost_aggregate`, `service.materialize_profile_stages`)
- **Files modified:** `tests/unit/test_*.py`
- **Verification:** `pytest … -q` → 13 passed
- **Committed in:** `1a2a1b3`

---

**Total deviations:** 1 auto-fixed (Rule 2)
**Impact on plan:** Necessary to green Nyquist stubs against single domain SoT; no scope creep.

## Issues Encountered

None

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- Domain layer ready for Wave 3 HTTP routes (`03-04`) and Owner UI (`03-05`)
- Integration `test_initiatives_m2.py` remains skipped until routes exist
- No stubs blocking plan goal

## Self-Check: PASSED

- FOUND: `domain/initiatives/service.py`
- FOUND: `storage/repositories/initiatives.py`
- FOUND: `dc1877a`, `1a2a1b3`

---
*Phase: 03-initiative-domain*
*Completed: 2026-09-19*
