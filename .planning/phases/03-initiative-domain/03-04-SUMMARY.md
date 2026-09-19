---
phase: 03-initiative-domain
plan: 04
subsystem: api
tags: [initiatives, fastapi, owner-bearer, costs, commercial-aggregate, economics]

requires:
  - phase: 03-initiative-domain
    provides: "Domain services create/assign/cost/aggregate/margin (03-03)"
provides:
  - "Owner Bearer CRUD /initiatives + profile/stages/costs/tasks"
  - "GET /economics/commercial-ai-cost via commercial_ai_cost_aggregate"
  - "PATCH /projects/{id}/link-initiative and /projects/{id}/economics"
  - "ProjectOut nullable initiative_id + economics + computed margin"
affects:
  - 03-05
  - 03-06

tech-stack:
  added: []
  patterns:
    - "initiatives router Depends(require_owner); domain ValidationError→422 NotFound→404"
    - "Commercial filter only via domain commercial_ai_cost_aggregate (no SQL in route)"
    - "ProjectEconomicsPatch extra=forbid — margin never accepted/stored"

key-files:
  created:
    - apps/api/routes/initiatives.py
  modified:
    - apps/api/schemas.py
    - apps/api/main.py
    - apps/api/routes/api.py
    - domain/initiatives/service.py
    - storage/repositories/initiatives.py
    - tests/integration/test_initiatives_m2.py

key-decisions:
  - "Link + economics PATCH live on initiatives router to keep api.py churn low"
  - "update_initiative takes exclude_unset fields dict from Pydantic"
  - "Non-CLIENT_DELIVERY economics PATCH → HTTP 400"

patterns-established:
  - "InitiativeOut includes stages + linked_projects + linked_project_id"
  - "ProjectOut additive nullable M2 fields safe for M0 clients"

requirements-completed: [INIT-01, INIT-02, INIT-03, INIT-04, COST-01, COST-02, COST-03]

duration: 5min
completed: 2026-09-19
---

# Phase 3 Plan 04: Owner Bearer HTTP APIs Summary

**Owner Bearer FastAPI surface for initiatives CRUD, costs, commercial AI cost aggregate, project link, and CLIENT_DELIVERY economics — 9 integration tests green.**

## Performance

- **Duration:** 5 min
- **Started:** 2026-09-19T07:26:23Z
- **Completed:** 2026-09-19T07:30:57Z
- **Tasks:** 2/2
- **Files modified:** 7

## Accomplishments

- Mounted `apps/api/routes/initiatives.py` with RESEARCH paths; unauthenticated POST → 401
- Domain helpers `update_initiative` / `update_project_economics`; margin computed on read only
- `ProjectOut` exposes nullable `initiative_id` + economics without breaking M0 serialization
- Unskipped `test_initiatives_m2.py` — 9 passed (five types, client_source, parent isolation, costs, commercial exclusion, economics, link)

## Task Commits

Each task was committed atomically:

1. **Task 1: Schemas + initiatives router** - `145a644` (feat)
2. **Task 2: Project link/economics + integration unskip API cases** - `43105ea` (feat)

**Plan metadata:** (docs commit after this SUMMARY)

## Files Created/Modified

- `apps/api/routes/initiatives.py` — initiatives/costs/economics/link routes + require_owner
- `apps/api/schemas.py` — Initiative/Cost/Economics/CommercialAiCost models; ProjectOut extended
- `apps/api/main.py` — include initiatives_router before StaticFiles
- `apps/api/routes/api.py` — Project create/list serialize M2 fields + margin
- `domain/initiatives/service.py` — update_initiative, update_project_economics
- `storage/repositories/initiatives.py` — list_projects/tasks for initiative
- `tests/integration/test_initiatives_m2.py` — API cases unskipped and implemented

## Decisions Made

- Prefer initiatives router for `/projects/{id}/link-initiative` and `/economics` PATCH (low api.py churn)
- CLIENT_DELIVERY gate on economics → 400; other ValidationError → 422
- Commercial GET always calls `commercial_ai_cost_aggregate` (T-03-03)

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing Critical] Domain lacked PATCH/economics helpers**
- **Found during:** Task 1
- **Issue:** Routes need update_initiative + update_project_economics; only create/assign/cost existed
- **Fix:** Added service functions + repo list_tasks/list_projects helpers
- **Files modified:** `domain/initiatives/service.py`, `storage/repositories/initiatives.py`
- **Verification:** Integration suite green
- **Committed in:** `145a644`

**2. [Rule 2 - Missing Critical] Link/economics routes shipped in Task 1**
- **Found during:** Task 1 (RESEARCH surface complete in one router)
- **Issue:** Plan split link/economics to Task 2; implementing in Task 1 avoids half-mounted API
- **Fix:** Included PATCH link-initiative + economics on initiatives router in Task 1; Task 2 focused ProjectOut + tests
- **Files modified:** `apps/api/routes/initiatives.py`
- **Verification:** OpenAPI lists both paths; tests cover them
- **Committed in:** `145a644` / `43105ea`

---

**Total deviations:** 2 auto-fixed (Rule 2)
**Impact on plan:** Completes API correctness without scope creep beyond RESEARCH surface.

## Issues Encountered

- M0 `test_project_task_run_outbox_audit` fails when Redis `:6381` is down — pre-existing; out of scope for 03-04. Initiatives suite does not require Redis.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- HTTP APIs ready for Owner static UI (`03-05`)
- No stubs blocking plan goal

## Self-Check: PASSED

- FOUND: `apps/api/routes/initiatives.py`
- FOUND: `apps/api/schemas.py`
- FOUND: `145a644`, `43105ea`
