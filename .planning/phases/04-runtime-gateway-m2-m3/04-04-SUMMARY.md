---
phase: 04-runtime-gateway-m2-m3
plan: 04
subsystem: gateway
tags: [gateway, executors, initiatives, approvals, policies, registry]

requires:
  - phase: 04-runtime-gateway-m2-m3/03
    provides: Tool registry + GatewayContext + pipeline executor hook
  - phase: 03-initiative-domain-m4
    provides: Initiative/cost/project economics domain services
  - phase: 02-governance-kernel-m1
    provides: Approval SoT + matrix promote/revoke
provides:
  - Live domain ToolSpecs (initiative/cost/project/task/pipeline_profile/economics)
  - Live approval.* and policy.* Gateway executors (D-35/D-36)
  - Error mapping validation/not_found/conflict → GatewayResult
affects:
  - 04-05 agent credentials identity
  - 04-09 §22 via Gateway
  - 04-10 410 Gone + OPA seed for domain tools

tech-stack:
  added: []
  patterns:
    - "Executors wrap Core services — no second SoT"
    - "Registry binds _LIVE_EXECUTORS; runtime/agent/§22 stay NOT_IMPLEMENTED"
    - "deny(code=validation|not_found) + conflict() for domain errors"

key-files:
  created:
    - domain/tools/executors/_errors.py
    - domain/tools/executors/domain_initiatives.py
    - domain/tools/executors/domain_projects_tasks.py
    - domain/tools/executors/approvals_policies.py
  modified:
    - domain/tools/registry.py

key-decisions:
  - "Domain reads R0 / mutations R2 unchanged from 04-03 catalog"
  - "policy.always_allow → promote_scoped; policy.revoke → revoke_matrix_row (D-36)"
  - "Validation/not_found use Gateway deny+code (unified body); ConflictError → conflict"
  - "PLT-03 still open until 04-10 OPA seed + 410"

patterns-established:
  - "Executor modules export *_EXECUTORS dict merged into registry _LIVE_EXECUTORS"
  - "Payload validated via existing apps.api.schemas Pydantic models"

requirements-completed: []  # PLT-03 partial — full boundary (410+OPA) in 04-10

duration: 4min
completed: 2026-09-21
---

# Phase 4 Plan 04: Domain executors + registry wiring Summary

**Domain/approvals/policies Core services are callable as Gateway tools via live ToolSpecs (R0/R2); OPA seed and 410 deferred to 04-10.**

## Performance

- **Duration:** 4 min
- **Started:** 2026-09-21T14:26:18Z
- **Completed:** 2026-09-21T14:30:28Z
- **Tasks:** 1/1
- **Files modified:** 5

## Accomplishments

- Implemented initiative/cost/pipeline_profile/economics executors wrapping `domain.initiatives.service`.
- Implemented project/task executors wrapping repositories + link/economics SoT.
- Wired approval.approve/reject with version-lock ConflictError → `conflict`; policy.always_allow/revoke → promote/revoke (D-36).
- Registry binds live executors (not NOT_IMPLEMENTED) for all Phase-4 domain/approval/policy tool ids.

## Task Commits

Each task was committed atomically:

1. **Task 1: Domain + approvals/policies executors** - `a6dc113` (feat)

**Plan metadata:** see final docs commit after this SUMMARY

## Files Created/Modified

- `domain/tools/executors/_errors.py` — validation/not_found/conflict mapping
- `domain/tools/executors/domain_initiatives.py` — initiative.* / cost.* / economics / pipeline_profile
- `domain/tools/executors/domain_projects_tasks.py` — project.* / task.*
- `domain/tools/executors/approvals_policies.py` — approval.* / policy.*
- `domain/tools/registry.py` — `_LIVE_EXECUTORS` merge into catalog

## Decisions Made

- Kept runtime.*, agent.credential.*, external read, and §22 as NOT_IMPLEMENTED stubs (later plans).
- Error codes `validation` / `not_found` via `deny(...)` so GatewayResult status set stays D-01-compatible without new Literal members; conflicts use `conflict`.
- OPA allow for domain tools still lands in 04-10 — executors verified via registry binding + callable smoke.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical functionality] Shared `_errors.py` helper**
- **Found during:** Task 1
- **Issue:** Plan listed only three executor modules; consistent validation/not_found/conflict mapping needed across all tools.
- **Fix:** Added `domain/tools/executors/_errors.py` used by all three executor modules.
- **Files modified:** `domain/tools/executors/_errors.py`
- **Verification:** Smoke asserts validation/conflict mapping
- **Committed in:** `a6dc113`

---

**Total deviations:** 1 auto-fixed (Rule 2)
**Impact on plan:** Necessary for consistent Gateway error semantics; no scope creep beyond domain wiring.

## Issues Encountered

None

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- Ready for 04-05 (agent credentials) and later waves; domain tools await OPA seed + 410 in 04-10 for E2E Owner allow through `evaluate_tool`.
- Runtime/§22/agent credential executors still stubs.

## Self-Check: PASSED

- FOUND: `domain/tools/executors/domain_initiatives.py`
- FOUND: `domain/tools/executors/domain_projects_tasks.py`
- FOUND: `domain/tools/executors/approvals_policies.py`
- FOUND: `domain/tools/registry.py`
- FOUND: commit `a6dc113`

---
*Phase: 04-runtime-gateway-m2-m3*
*Completed: 2026-09-21*
