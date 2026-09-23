---
phase: 05-shared-coding-kernel-m4
plan: 01
subsystem: testing
tags: [pytest, nyquist, coding-kernel, wave0, pathguard, worker-controller]

requires:
  - phase: 04-runtime-gateway-m2-m3
    provides: gateway_execute harness + ASGI test patterns
provides:
  - Wave 0 skipped stubs for CODE-01..05, PLT-04, COST worker rates, kill switch
  - 05-VALIDATION.md wave_0_complete=true with Plan/Wave map 05-01..05-15
affects:
  - 05-02 through 05-15 (unskip targets)
  - Nyquist compliance (remains false until 05-15)

tech-stack:
  added: []
  patterns:
    - "pytest.mark.skip reason locked: M4 Wave 0 stub — unskip in later plan"
    - "Named -k tokens: two_types, stub_adapter, no_direct_task_status, isolation, coding_disabled, fail_closed, distinct_principals"

key-files:
  created:
    - tests/unit/test_path_guard.py
    - tests/unit/test_preview_allocator.py
    - tests/unit/test_worker_pricing.py
    - tests/integration/test_coding_kernel.py
    - tests/integration/test_worker_controller.py
    - tests/integration/test_coding_merge.py
    - tests/integration/test_gitlab_tokens.py
    - tests/integration/test_gateway_coding.py
  modified:
    - .planning/phases/05-shared-coding-kernel-m4/05-VALIDATION.md

key-decisions:
  - "Wave 0 stubs only — no production coding/WC/orch modules"
  - "nyquist_compliant stays false until plan 05-15 unskips and suite is green"
  - "CODE-01..05 / PLT-04 stay open — stubs do not close requirements"

patterns-established:
  - "Phase 5 -k filter names mirror VALIDATION map (two_types, stub_adapter, isolation, coding_disabled, …)"
  - "Unskip targets mapped by plan: 07 WC, 08 gateway, 09 orch, 10 tokens, 12 merge+cost"

requirements-completed: []  # Wave 0 stubs only; CODE-01..05 / PLT-04 stay open until impl plans green

duration: 4min
completed: 2026-09-24
---

# Phase 5 Plan 01: Wave 0 Nyquist Stubs Summary

**Eight skipped pytest modules covering CODE-01..05, PLT-04 isolation/sandbox, worker pricing, and coding kill switch — plus VALIDATION Plan/Wave map — so later Phase 5 plans have red→green unskip targets.**

## Performance

- **Duration:** ~4 min
- **Started:** 2026-09-23T22:05:48Z
- **Completed:** 2026-09-23T22:09:33Z
- **Tasks:** 2/2
- **Files modified:** 9

## Accomplishments

- Eight Wave 0 stub modules collect cleanly; every named case uses locked skip reason `M4 Wave 0 stub — unskip in later plan`
- Named -k tokens present for VALIDATION filters (two_types, stub_adapter, no_direct_task_status, isolation, coding_disabled, fail_closed, distinct_principals, ttl/quota, worker_cost, …)
- `05-VALIDATION.md`: `wave_0_complete: true`, stub File Exists ✅, Plan columns 05-01..05-15, `nyquist_compliant: false`
- `pytest tests/unit -q` green (55 passed, 5 skipped) with compose.dev Postgres/Redis

## Task Commits

1. **Task 1: Unit + integration Nyquist stubs** - `7f69b08` (test)
2. **Task 2: VALIDATION map Plan columns** - `fcf66f8` (docs)

**Plan metadata:** see final docs commit after this SUMMARY

## Files Created/Modified

- `tests/unit/test_path_guard.py` — path escape deny stub (CODE-03)
- `tests/unit/test_preview_allocator.py` — TTL free + quota deny stubs
- `tests/unit/test_worker_pricing.py` — YAML classes → amount_minor + missing-rate skip
- `tests/integration/test_coding_kernel.py` — two_types / stub_adapter / no_direct_task_status
- `tests/integration/test_worker_controller.py` — lease/orphan/cancel/no_sock/isolation
- `tests/integration/test_coding_merge.py` — IMPLEMENTATION auto + ACCEPTANCE Approval gates
- `tests/integration/test_gitlab_tokens.py` — fail_closed / distinct_principals / bot absent
- `tests/integration/test_gateway_coding.py` — coding live tools + coding_disabled kill
- `.planning/phases/05-shared-coding-kernel-m4/05-VALIDATION.md` — Wave 0 marked complete

## Decisions Made

- No production coding/WC/orch/GitLab modules in this plan (Wave 0 only)
- Requirements CODE-01..05 / PLT-04 tracked as stub coverage only; green unskip deferred to later plans (same pattern as Phase 4 04-01)

## Deviations from Plan

None - plan executed exactly as written.

---

**Total deviations:** 0
**Impact on plan:** N/A

## Issues Encountered

- Local Postgres `:5434` was down at verify time — started `compose.dev.yml` postgres+redis so `pytest tests/unit -q` could pass (pre-existing env; not a plan deviation)

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- Ready for plan 05-02 (disks/wipe Wave 0 infra) in parallel with remaining Wave 0 work
- Stub modules ready for unskip in 05-07..05-12; Nyquist remains non-compliant until 05-15

## Self-Check: PASSED

- All eight stub files + VALIDATION.md present on disk
- Commits `7f69b08` (test) and `fcf66f8` (docs) in git log for 05-01

---
*Phase: 05-shared-coding-kernel-m4*
*Completed: 2026-09-24*
