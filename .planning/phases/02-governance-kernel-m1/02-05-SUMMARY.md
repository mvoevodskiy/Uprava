---
phase: 02-governance-kernel-m1
plan: 05
subsystem: governance
tags: [approvals, matrix-seed, optimistic-lock, opa-sync, policy-versions]

requires:
  - phase: 02-governance-kernel-m1
    provides: 02-02 governance schema + core.approvals version/expires_at
  - phase: 02-governance-kernel-m1
    provides: 02-04 OpaClient.sync_matrix + ACTION_TYPES registry
provides:
  - §22 DB seed + policy_versions trail (D-05, D-06, D-14)
  - can_owner_resolve manager/cfo→Owner (D-07)
  - Approval SoT create/approve/reject/expire with §46 version lock (D-11–D-13)
  - promote_scoped / revoke_matrix_row + OPA Data API sync (D-16, D-17)
affects:
  - 02-06 HTTP routes for approvals + matrix + /actions/request
  - PLT-02

tech-stack:
  added: []
  patterns:
    - "conditional UPDATE … WHERE version=? AND status='PENDING' → ConflictError"
    - "DB matrix SoT; PUT /v1/data/uprava/approval_matrix after promote/revoke/seed sync"
    - "Task FSM mirror inside Approval transaction (no nested transition_task commit)"

key-files:
  created:
    - domain/policies/seed.py
    - domain/policies/matrix.py
    - domain/approvals/states.py
    - domain/approvals/service.py
    - storage/repositories/policies.py
    - storage/repositories/approvals.py
    - tests/unit/test_approval_optimistic_lock.py
  modified:
    - domain/policies/__init__.py
    - domain/approvals/__init__.py
    - tests/unit/test_matrix_seed.py

key-decisions:
  - "Seed upsert is insert-missing only — existing matrix rows left unchanged on re-seed"
  - "ConflictError domain exception for stale version / already-decided (routes → 409)"
  - "Task transitions applied inline in Approval txn; commands.transition_task left for M0 CRUD"

patterns-established:
  - "reject_global_wildcard_scope before any promote write (T-02-01)"
  - "opa.sync_failed audit + outbox when sync_matrix raises after promote/revoke"

requirements-completed: [PLT-02]

duration: 3min
completed: 2026-09-18
---

# Phase 2 Plan 05: §22 DB Seed + Approval Engine Summary

**Full §22 matrix seed into DB SoT, Approval create/resolve/expire with §46 optimistic lock, and scoped promote/revoke with OPA Data API sync**

## Performance

- **Duration:** 3 min
- **Started:** 2026-09-18T22:45:52Z
- **Completed:** 2026-09-18T22:49:10Z
- **Tasks:** 2/2
- **Files modified:** 10

## Accomplishments

- Idempotent `seed_approval_matrix` from `approval_matrix.seed.json` + `policy_versions` source=`seed`; `build_opa_matrix_document` / `sync_enabled_matrix_to_opa`
- `can_owner_resolve` maps manager/CFO → Owner (D-07); promote rejects global wildcard scopes (D-16)
- Approval SoT: PENDING + expires_at + version lock; approve → Task RUNNING; reject → FAILED + reason; stale version → `ConflictError`
- Unskipped Wave 0 `test_matrix_seed` + new `test_approval_optimistic_lock` — 9 passed

## Task Commits

Each task was committed atomically:

1. **Task 1 RED: §22 matrix seed tests** - `a335f7c` (test)
2. **Task 1 GREEN: seed + OPA matrix builder + promote/revoke helpers** - `0c7c53f` (feat)
3. **Task 2 RED: approval optimistic-lock tests** - `d80704c` (test)
4. **Task 2 GREEN: Approval engine + repositories** - `2ac417e` (feat)

**Plan metadata:** `f1991d2` (docs: complete plan)

## Files Created/Modified

- `domain/policies/seed.py` — §22 seed loader + `seed_approval_matrix`
- `domain/policies/matrix.py` — OPA doc builder, promote/revoke, wildcard reject, Owner mapping
- `storage/repositories/policies.py` — matrix upsert + policy_versions append
- `domain/approvals/states.py` — ApprovalStatus enum (§45)
- `domain/approvals/service.py` — create / ensure_expiry / resolve_approve / resolve_reject
- `storage/repositories/approvals.py` — conditional UPDATE version lock (§46)
- `tests/unit/test_matrix_seed.py` / `test_approval_optimistic_lock.py` — unskipped/green

## Decisions Made

- Re-seed inserts missing action_types only (does not overwrite Owner-promoted scopes)
- Domain `ConflictError` / `ApprovalExpiredError` for route-layer 409 mapping (02-06)
- Inline Task FSM updates inside Approval transaction to avoid nested `transition_task` commits

## Deviations from Plan

None - plan executed exactly as written.

## Issues Encountered

None

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- Domain Approval + matrix services ready for HTTP exposure in 02-06
- Callers must handle `ConflictError` → 409 and `opa.sync_failed` audit/outbox on sync errors

## Verification

```text
pytest tests/unit/test_matrix_seed.py tests/unit/test_approval_optimistic_lock.py -q
9 passed
```

## Self-Check: PASSED

- FOUND: domain/policies/seed.py, domain/policies/matrix.py, domain/approvals/service.py, storage/repositories/approvals.py, storage/repositories/policies.py
- FOUND: commits a335f7c, 0c7c53f, d80704c, 2ac417e

---
*Phase: 02-governance-kernel-m1*
*Completed: 2026-09-18*
