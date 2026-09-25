---
phase: 07-autonomous-commercial-loop
plan: 11
subsystem: orchestration
tags: [dogfood, gitlab, merge-request, approval, SPEC-18, commercial]

requires:
  - phase: 07-07
    provides: commercial orchestrator + sponsored skip_opportunity path
  - phase: 07-08
    provides: delivery_gate + OWNER_SPONSORED unpaid allow
  - phase: 05
    provides: coding.execute MR ensure + coding.merge.request/execute Approval gates
provides:
  - Runnable dogfood path (mocked GitLab) to MR + Owner Approval
  - docs/ops/dogfood-m7.md Owner UAT checklist with MR/Initiative/Task/Approval fields
  - Backlog 999.2 absorbed/closed by Phase 7
affects:
  - 07-12
  - Owner live dogfood UAT

tech-stack:
  added: []
  patterns:
    - "run_dogfood_coding_mr — coding.execute mr=true + coding.merge.request ACCEPTANCE; never auto-merge"
    - "dogfood_gitlab_project_id on commercial orchestrator prefers dogfood path over child CLIENT_DELIVERY"
    - "dogfood_artifact_complete gate for SPEC-18 linkage"

key-files:
  created:
    - orchestration/langgraph/commercial/dogfood.py
    - tests/integration/test_commercial_dogfood.py
    - docs/ops/dogfood-m7.md
  modified:
    - orchestration/langgraph/commercial/orchestrator.py
    - orchestration/langgraph/commercial/__init__.py
    - tests/integration/test_commercial_e2e.py
    - .planning/ROADMAP.md

key-decisions:
  - "Dogfood uses OWNER_SPONSORED + dogfood_gitlab_project_id — not INTERNAL_CAPABILITY (D-28)"
  - "Omit task_run_id on dogfood coding.execute when commercial MemorySaver has no TaskRun row"
  - "ACCEPTANCE merge blocked without Approval; CI asserts GitLab merge not called"

patterns-established:
  - "assemble_dogfood_artifact + dogfood_artifact_complete as SPEC-18 acceptance automation"
  - "Ops checklist records MR/Initiative/Task/Approval ids for live Owner UAT"

requirements-completed: [SPEC-18]

duration: 6min
completed: 2026-09-25
---

# Phase 07 Plan 11: Dogfood Path Summary

**Runnable OWNER_SPONSORED dogfood path through commercial orchestrator → shared coding kernel → mocked GitLab MR → Owner merge Approval (no auto-merge); backlog 999.2 absorbed.**

## Performance

- **Duration:** 6 min
- **Started:** 2026-09-25T19:05:08Z
- **Completed:** 2026-09-25T19:10:47Z
- **Tasks:** 2/2
- **Files modified:** 7

## Accomplishments

- `run_dogfood_coding_mr` + orchestrator wire: self-mod coding creates MR artifact and PENDING ACCEPTANCE Approval
- Integration test proves MR/Initiative/Task/Approval linkage and blocks merge without Approval
- Ops checklist `docs/ops/dogfood-m7.md` + ROADMAP **999.2** closed/absorbed by Phase 7

## Task Commits

Each task was committed atomically:

1. **Task 1: Runnable dogfood integration path (mocked GitLab)** - `93dd31e` (feat)
2. **Task 2: Ops checklist + ROADMAP 999.2 absorb + Owner MR acceptance criteria** - `bcaf1f1` (docs)

**Plan metadata:** (this SUMMARY commit)

## Files Created/Modified

- `orchestration/langgraph/commercial/dogfood.py` — dogfood helpers + `run_dogfood_coding_mr`
- `orchestration/langgraph/commercial/orchestrator.py` — `dogfood_gitlab_project_id` DELIVERY path
- `tests/integration/test_commercial_dogfood.py` — SPEC-18 integration (MR + Approval gate)
- `tests/integration/test_commercial_e2e.py` — dogfood stub unskipped → pointer to module
- `docs/ops/dogfood-m7.md` — Owner UAT steps + acceptance table
- `.planning/ROADMAP.md` — 07-11 done; 999.2 absorbed

## Decisions Made

- Prefer dogfood coding/MR path when `dogfood_gitlab_project_id` + `enable_coding` over child CLIENT_DELIVERY spawn
- Do not invent INTERNAL_CAPABILITY gate for DoD (D-28)
- Live Owner MR accept remains UAT; CI proves runnable mocked path

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Job FK on synthetic task_run_id**
- **Found during:** Task 1
- **Issue:** `coding.execute` with commercial MemorySaver `task_run_id` (no `task_runs` row) → FK violation on `jobs`
- **Fix:** Omit `task_run_id` from dogfood `coding.execute` payload (column nullable)
- **Files modified:** `orchestration/langgraph/commercial/dogfood.py`
- **Verification:** `pytest tests/integration/test_commercial_dogfood.py -q` green
- **Committed in:** `93dd31e`

---

**Total deviations:** 1 auto-fixed (Rule 1)
**Impact on plan:** Correctness fix only; no scope creep.

## Issues Encountered

None beyond the FK auto-fix above.

## User Setup Required

None for CI. Live dogfood UAT needs GitLab bot PAT + Управа `gitlab_project_id` (see `docs/ops/dogfood-m7.md`).

## Known Stubs

None that block SPEC-18 runnable path. Live Owner-accepted MR values in the ops table remain blank until human UAT (intentional).

## Threat Flags

None beyond plan threat model (Owner Approval; no auto-merge — covered).

## Next Phase Readiness

- Ready for 07-12 Nyquist unskip / VALIDATION sign-off / dual smoke finalize
- Owner can run live dogfood per `docs/ops/dogfood-m7.md` after secrets/GitLab wiring

## Self-Check: PASSED

- FOUND: `orchestration/langgraph/commercial/dogfood.py`
- FOUND: `tests/integration/test_commercial_dogfood.py`
- FOUND: `docs/ops/dogfood-m7.md`
- FOUND: `93dd31e`
- FOUND: `bcaf1f1`
