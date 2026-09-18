---
phase: 02-governance-kernel-m1
plan: 06
subsystem: api
tags: [pep, approvals, policies, fastapi, opa, integration-tests, owner-bearer]

requires:
  - phase: 02-governance-kernel-m1
    provides: 02-04 PolicyService + OpaClient fail-closed
  - phase: 02-governance-kernel-m1
    provides: 02-05 Approval SoT + matrix promote/revoke + ConflictError
provides:
  - POST /actions/request PEP (PLT-02) with allow/202/403
  - Owner Bearer Approvals list/get/approve/reject (D-10–D-13)
  - Policies matrix list/promote/revoke (D-16, D-17)
  - Integration tests green for approvals + governance audit
affects:
  - 02-07 Owner Web UI
  - 02-08 startup seed + OPA sync
  - PLT-02

tech-stack:
  added: []
  patterns:
    - "FastAPI deps get_policy_service / get_opa_client overridable via dependency_overrides"
    - "ConflictError / ApprovalExpiredError → HTTP 409"
    - "ASGITransport + MockTransport OPA for deterministic M1 integration tests"

key-files:
  created:
    - apps/api/deps.py
    - apps/api/routes/actions.py
    - apps/api/routes/approvals.py
    - apps/api/routes/policies.py
  modified:
    - apps/api/schemas.py
    - apps/api/main.py
    - tests/integration/test_approvals_m1.py
    - tests/integration/test_governance_audit.py
    - tests/conftest.py

key-decisions:
  - "M1 PEP = POST /actions/request only; M0 CRUD stays without OPA (Open Q1 RESOLVED)"
  - "opa_unavailable → HTTP 403 + opa.unavailable audit/outbox (deny-closed)"
  - "approval_required MockTransport aligned to Rego allow=true mapping"

patterns-established:
  - "require_owner on all approve/reject/promote/revoke + /actions/request"
  - "ensure_expiry on list/get before returning PENDING rows"
  - "reject_global_wildcard_scope enforced server-side on promote (T-02-04)"

requirements-completed: [PLT-02]

duration: 5min
completed: 2026-09-18
---

# Phase 2 Plan 06: PEP + Approvals/Policies APIs Summary

**Owner Bearer HTTP APIs for governed action requests, approval resolve with §46 version lock, and matrix promote/revoke — proven by green ASGI integration tests**

## Performance

- **Duration:** 5 min
- **Started:** 2026-09-18T22:51:14Z
- **Completed:** 2026-09-18T22:55:47Z
- **Tasks:** 2/2
- **Files modified:** 9

## Accomplishments

- `POST /actions/request` evaluates PolicyService before mutate; 200 allow / 202 approval_required / 403 deny|opa_unavailable
- Approvals list/detail/approve/reject with `ensure_expiry`, version → 409 on conflict/expired
- Matrix GET + promote (scoped, no wildcard) + revoke; routers mounted in `create_app`
- Unskipped integration suites: 9 passed (approvals + governance audit + health OPA bypass)

## Task Commits

Each task was committed atomically:

1. **Task 1: Schemas + actions/approvals/policies routers** - `6c0f6f9` (feat)
2. **Task 2: Integration tests approvals + governance audit** - `05e885d` (test)

**Plan metadata:** see docs commit after this SUMMARY

## Files Created/Modified

- `apps/api/deps.py` — injectable PolicyService / OpaClient
- `apps/api/routes/actions.py` — PEP entry with audit/outbox on deny/unavailable
- `apps/api/routes/approvals.py` — list/get/approve/reject + 409 mapping
- `apps/api/routes/policies.py` — matrix list/promote/revoke
- `apps/api/schemas.py` — ActionRequest/Approval/Promote Pydantic models
- `apps/api/main.py` — include governance routers
- `tests/integration/test_approvals_m1.py` — PENDING/approve/reject/409/EXPIRED
- `tests/integration/test_governance_audit.py` — opa.*/approval.*/policy.* + health bypass
- `tests/conftest.py` — approval_required mock uses allow=true (Rego parity)

## Decisions Made

- M1 PEP surface documented as `/actions/request` only; M0 CRUD remains control-plane without OPA
- Prefer HTTP 403 with `code=opa_unavailable` over 503 for fail-closed OPA down
- Integration tests force kill switches off via Settings override so OPA mock decisions are reachable

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Align approval_required OPA mock with Rego §43 mapping**
- **Found during:** Task 2
- **Issue:** Wave 0 mock returned `allow=false` + `approval_required=true`; Rego returns `allow=true`
- **Fix:** Updated `build_opa_mock_handler` approval_required mode to `allow=true`
- **Files modified:** `tests/conftest.py`
- **Verification:** 9 integration tests green
- **Committed in:** `05e885d`

**2. [Rule 2 - Missing critical] Server-side kill-switch override for PEP integration env**
- **Found during:** Task 2
- **Issue:** Default Settings disable_* = True hard-kills §22 mutating actions before OPA
- **Fix:** Test Settings + env force kill switches false; production defaults unchanged
- **Files modified:** integration test modules
- **Verification:** approval_required and allow paths reach MockTransport
- **Committed in:** `05e885d`

---

**Total deviations:** 2 auto-fixed (1 Rule 1, 1 Rule 2)
**Impact on plan:** Necessary for correct Rego/mock parity and reachable PEP paths in tests; no API scope change.

## Issues Encountered

None

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- Ready for `02-07-PLAN.md` (Owner static UI consuming these APIs)
- Startup seed + OPA sync still owned by `02-08`

## Verification

```text
.venv/bin/pytest tests/integration/test_approvals_m1.py tests/integration/test_governance_audit.py -q
.........  9 passed
OpenAPI includes /actions/request, /approvals, /policies/matrix*
```

## Known Stubs

None — integration stubs unskipped and wired to real routes.

## Self-Check: PASSED

- FOUND: apps/api/routes/actions.py, approvals.py, policies.py, deps.py
- FOUND: commits 6c0f6f9, 05e885d
- FOUND: 9 integration tests passing
