---
phase: 02-governance-kernel-m1
plan: 04
subsystem: governance
tags: [opa, httpx, fail-closed, hard-kill, policy-service, capabilities, pep]

requires:
  - phase: 02-governance-kernel-m1
    provides: 02-03 OPA Rego kill_flags + Settings.opa_url + Wave 0 stubs
provides:
  - fail-closed OpaClient Decision/Data API (D-03)
  - PolicyService Core hard-kill + kill_flags OPA wiring (D-04)
  - §22 ACTION_TYPES registry + D-09 non-protected path allowlist
  - Owner §44 capabilities_for_actor (D-08)
affects:
  - 02-05 Approvals / action request PEP wiring
  - 02-06 /actions/request surface
  - PLT-02

tech-stack:
  added: []
  patterns:
    - "decide() always returns Decision deny on transport/undefined — never raise-open"
    - "Hard-kill short-circuit before OPA; kill_flags mirrored into every OPA input"
    - "Non-protected paths classified in Core code allowlist (D-09), not Rego"

key-files:
  created:
    - governance/policy_client/types.py
    - governance/policy_client/client.py
    - governance/policy_client/__init__.py
    - governance/policy_service.py
    - governance/protected_actions/registry.py
    - governance/protected_actions/__init__.py
    - governance/permissions/capabilities.py
    - governance/permissions/__init__.py
  modified:
    - tests/unit/test_policy_client.py
    - tests/unit/test_policy_fail_closed.py
    - tests/unit/test_hard_kill.py

key-decisions:
  - "Decision.error uses opa_unavailable|opa_undefined|hard_kill (plan interfaces); not _error"
  - "Core hard-kill tool classes mirror authz.rego EXTERNAL_WRITE/FINANCIAL/WORKER/SELF_MOD sets"
  - "capabilities_for_actor maps owner|manager|cfo → full §44 Owner stub list (D-07/D-08)"

patterns-established:
  - "OpaClient(settings=…|opa_url=…, http_client=…) for MockTransport unit tests"
  - "PolicyService.evaluate order: non-protected path → hard_kill → OPA decide"

requirements-completed: []  # PLT-02 on PLAN for traceability; not complete until PEP + Approvals wired green (02-05/02-06)

duration: 23min
completed: 2026-09-18
---

# Phase 2 Plan 04: Fail-closed PolicyClient + Hard-kill PolicyService Summary

**httpx OpaClient fail-closed (D-03) plus PolicyService Core hard-kill and kill_flags OPA wiring (D-04) with §22 registry and Owner capabilities**

## Performance

- **Duration:** 23 min
- **Started:** 2026-09-18T22:21:02Z
- **Completed:** 2026-09-18T22:44:23Z
- **Tasks:** 2/2
- **Files modified:** 11

## Accomplishments

- Fail-closed `OpaClient.decide`: allow parse, `opa_undefined` on missing/empty result, `opa_unavailable` on timeout/5xx/HTTPError; `sync_matrix` raises on failure
- `PolicyService.evaluate`: D-09 path bypass → D-04 Core hard-kill (zero OPA calls) → OPA input with `actor.capabilities` + full `kill_flags`
- Unskipped Wave 0 unit tests: `test_policy_client`, `test_policy_fail_closed`, `test_hard_kill` — 14 passed

## Task Commits

Each task was committed atomically:

1. **Task 1 RED: fail-closed OpaClient tests** - `e32e526` (test)
2. **Task 1 GREEN: OpaClient Decision API** - `1b4e2db` (feat)
3. **Task 2 RED: hard-kill PolicyService tests** - `8f1d28e` (test)
4. **Task 2 GREEN: PolicyService + registry + capabilities** - `1a0ad60` (feat)

**Plan metadata:** `59b33b0` (docs: complete plan)

## Files Created/Modified

- `governance/policy_client/types.py` — `Decision` dataclass + `deny()` helper
- `governance/policy_client/client.py` — httpx Decision/Data API client
- `governance/policy_service.py` — hard-kill orchestration + kill_flags input
- `governance/protected_actions/registry.py` — §22 `ACTION_TYPES` + `is_non_protected_path`
- `governance/permissions/capabilities.py` — Owner §44 capability stub
- `tests/unit/test_policy_client.py` / `test_policy_fail_closed.py` / `test_hard_kill.py` — unskipped green

## Decisions Made

- Used plan `Decision.error` field (`opa_unavailable` | `opa_undefined` | `hard_kill`) instead of RESEARCH sketch `_error`
- Hard-kill class sets duplicated from Rego in Python (defense-in-depth alignment with 02-03)
- Manager/CFO actor_ids get Owner capability list in M1 (D-07 mapping at capability derivation)

## Deviations from Plan

None - plan executed exactly as written.

## Issues Encountered

None

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- Importable `PolicyService` ready for `/actions/request` PEP (02-05/02-06)
- Audit/outbox on deny still deferred to later plans (D-03 caller side)

## Verification

```text
.venv/bin/pytest tests/unit/test_hard_kill.py tests/unit/test_policy_client.py tests/unit/test_policy_fail_closed.py -q
..............  14 passed
```

## Self-Check: PASSED

- Key files present on disk
- Commits e32e526, 1b4e2db, 8f1d28e, 1a0ad60 present in git log
- Plan verification command green (14 passed)

---
*Phase: 02-governance-kernel-m1*
*Completed: 2026-09-18*
