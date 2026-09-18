---
phase: 02-governance-kernel-m1
plan: 01
subsystem: testing
tags: [pytest, opa, nyquist, fail-closed, approvals, mocktransport]

requires:
  - phase: 01-foundation-m0
    provides: pytest layout, conftest DB fixtures, M0 ASGI patterns
provides:
  - Wave 0 Nyquist skipped stubs for PLT-02 governance behaviors
  - opa_mock_transport httpx.MockTransport factory
  - wave_0_complete validation map
affects:
  - 02-governance-kernel-m1 (plans 02–08 unskip/green)
  - PLT-02 OPA PolicyService / Approvals / audit

tech-stack:
  added: []
  patterns:
    - "@pytest.mark.skip Wave 0 stubs with decision/threat docstrings"
    - "httpx.MockTransport factory for OPA Decision + Data API paths"

key-files:
  created:
    - tests/unit/test_policy_client.py
    - tests/unit/test_policy_fail_closed.py
    - tests/unit/test_hard_kill.py
    - tests/unit/test_matrix_seed.py
    - tests/integration/test_approvals_m1.py
    - tests/integration/test_governance_audit.py
  modified:
    - tests/conftest.py
    - .planning/phases/02-governance-kernel-m1/02-VALIDATION.md

key-decisions:
  - "Wave 0 stubs stay skipped until later plans implement PolicyService/Approvals"
  - "opa_mock_transport modes: allow / approval_required / deny / http_500 / no_result"
  - "nyquist_compliant remains false until stubs are unskipped and green"

patterns-established:
  - "Skip reason string: M1 Wave 0 stub — unskip in later plan"
  - "OPA paths constants: POST /v1/data/uprava/authz/decision, PUT /v1/data/uprava/approval_matrix"

requirements-completed: []  # PLT-02 listed on PLAN for traceability; not marked complete until OPA is wired green

duration: 2min
completed: 2026-09-18
---

# Phase 2 Plan 01: Nyquist Wave 0 Governance Stubs Summary

**Skipped pytest stubs + httpx MockTransport fixtures for fail-closed OPA, §22 seed, approvals race, and governance audit (PLT-02 Wave 0)**

## Performance

- **Duration:** 2 min
- **Started:** 2026-09-18T22:00:18Z
- **Completed:** 2026-09-18T22:02:43Z
- **Tasks:** 2/2
- **Files modified:** 8

## Accomplishments

- Six Wave 0 stub modules documenting D-03–D-07 / D-10–D-13 and threat refs (T-fail-open, T-default-deny, T-02-02, T-audit)
- Shared `opa_mock_transport` / `build_opa_mock_handler` for Decision + matrix Data API paths
- `02-VALIDATION.md` marked `wave_0_complete: true` with File Exists ✅; `nyquist_compliant` stays false

## Task Commits

Each task was committed atomically:

1. **Task 1: Create unit/integration Nyquist stubs** - `3b75053` (test)
2. **Task 2: Mock OPA fixtures + VALIDATION map** - `b216b72` (feat)

**Plan metadata:** `0124d12` (docs: complete plan)

## Files Created/Modified

- `tests/unit/test_policy_client.py` — parse allow / undefined deny / empty body never allow
- `tests/unit/test_policy_fail_closed.py` — timeout / 5xx / HTTPError → opa_unavailable
- `tests/unit/test_hard_kill.py` — Settings.disable_* short-circuit before OPA
- `tests/unit/test_matrix_seed.py` — full §22 action set + manager/CFO→Owner (D-07)
- `tests/integration/test_approvals_m1.py` — PENDING/approve/reject/409/EXPIRED
- `tests/integration/test_governance_audit.py` — opa.* / approval.* / policy.* audit types
- `tests/conftest.py` — MockTransport helpers + path constants
- `.planning/phases/02-governance-kernel-m1/02-VALIDATION.md` — Wave 0 map complete

## Decisions Made

- Kept stubs skipped (suite stays green) rather than xfail — matches plan skip reason string
- Documented §22 action slug list in `test_matrix_seed.py` for later seed loader asserts
- Left `nyquist_compliant: false` until later waves unskip and green the suite

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Did not mark PLT-02 complete in REQUIREMENTS.md**
- **Found during:** Close-out (`requirements.mark-complete`)
- **Issue:** Plan frontmatter lists `PLT-02`, but Wave 0 only adds skipped stubs — marking “OPA default-deny wired” would be false
- **Fix:** Reverted REQUIREMENTS checkbox; left `requirements-completed: []` in SUMMARY
- **Files modified:** `.planning/REQUIREMENTS.md`, `02-01-SUMMARY.md`
- **Verification:** PLT-02 remains `[ ]` in REQUIREMENTS.md
- **Committed in:** docs close-out commit

---

**Total deviations:** 1 auto-fixed (honesty of requirement tracking)
**Impact on plan:** No code change; stubs/fixtures match plan. PLT-02 stays open for later plans.

## Known Stubs

Intentional Wave 0 skips (not production stubs):

| File | Pattern | Reason |
|------|---------|--------|
| `tests/unit/test_policy_*.py`, `test_hard_kill.py`, `test_matrix_seed.py` | `@pytest.mark.skip` + `NotImplementedError` | Unskip when PolicyService / seed land |
| `tests/integration/test_approvals_m1.py`, `test_governance_audit.py` | `@pytest.mark.skip` + `NotImplementedError` | Unskip when Approvals API / audit emitters land |

## Issues Encountered

None — `.venv/bin/pytest` shebang still points at old `uklad` path; used `.venv/bin/python -m pytest` (pre-existing, out of scope).

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

Ready for plan **02-02** (and later waves) to implement against these named behaviors and unskip tests. Wave 0 Nyquist gate satisfied for stub existence; compliance flag remains false until green.

## Verification

```
.venv/bin/python -m pytest tests/unit -q
# 4 passed, 10 skipped
```

## Self-Check: PASSED

- All eight key files present on disk
- Commits `3b75053` and `b216b72` present in git log for `02-01`
- `pytest tests/unit -q` exits 0 with skips

---
*Phase: 02-governance-kernel-m1*
*Completed: 2026-09-18*
