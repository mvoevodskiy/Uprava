---
phase: 05-shared-coding-kernel-m4
plan: 13
subsystem: langgraph-coding
tags: [langgraph, coding-execute, owner-directed, client-delivery, code-01, code-02, d-24, gateway]

requires:
  - phase: 05-shared-coding-kernel-m4
    provides: Gateway coding.execute + stub WC path (05-08+)
  - phase: 05-shared-coding-kernel-m4
    provides: Merge Approvals + worker COST-01 (05-12)
  - phase: 04-runtime-gateway-m2-m3
    provides: OWNER_DIRECTED AgentRuntime + task.transition via Gateway
provides:
  - OWNER_DIRECTED IMPLEMENTATION coding.execute node (D-24 / CODE-01)
  - CLIENT_DELIVERY graph parity sharing coding kernel
  - two_types integration green; unsupported types remain explicit deny
affects:
  - 05-14 Owner UI coding Approvals deep-link
  - 05-15 Nyquist / VALIDATION sign-off

tech-stack:
  added: []
  patterns:
    - "enable_coding opt-in (metadata or settings.enable_coding_workers); skip node when off"
    - "CLIENT_DELIVERY reuses OWNER_DIRECTED compiled path (A6 minimal delta)"
    - "Runtime dispatch by initiative_type; Task SoT only via task.transition"

key-files:
  created:
    - orchestration/langgraph/client_delivery.py
  modified:
    - orchestration/langgraph/owner_directed.py
    - orchestration/runtime/service.py
    - tests/integration/test_coding_kernel.py
    - tests/integration/test_runtime_m2.py

key-decisions:
  - "Coding node gated by enable_coding so Phase 4 happy paths stay green without WC mock"
  - "CLIENT_DELIVERY thin wrapper over shared OWNER_DIRECTED graph (CODE-01 same path)"
  - "Unsupported graph start uses AUTONOMOUS_COMMERCIAL (CLIENT_DELIVERY now supported)"

patterns-established:
  - "Pattern: LangGraph coding_implementation → gateway_as_task_agent(coding.execute) → inspect.coding_job_id"
  - "Pattern: AgentRuntime _SUPPORTED_INITIATIVE_TYPES frozenset for explicit unsupported deny"

requirements-completed: [CODE-01, CODE-02]

duration: 13min
completed: 2026-09-24
---

# Phase 5 Plan 13: LangGraph OWNER_DIRECTED + CLIENT_DELIVERY coding Summary

**OWNER_DIRECTED and CLIENT_DELIVERY TaskRuns call Gateway coding.execute on the shared IMPLEMENTATION path; Task.status mutates only via task.transition.**

## Performance

- **Duration:** 13 min
- **Started:** 2026-09-24T09:22:44Z
- **Completed:** 2026-09-24T09:35:42Z
- **Tasks:** 2/2
- **Files modified:** 5

## Accomplishments

- OWNER_DIRECTED graph gains `coding_implementation` node → in-process Gateway `coding.execute` (stub) → `coding_job_id` on inspect.
- CLIENT_DELIVERY registered in AgentRuntime; `two_types` proves both initiative types share the coding kernel.
- Runtime/langgraph static scan extended: no direct Task SoT status writes (CODE-02 / T-05-SOT).

## Task Commits

Each task was committed atomically:

1. **Task 1 RED: OWNER_DIRECTED coding path test** - `f887eb8` (test)
2. **Task 1 GREEN: coding.execute node + runtime wiring** - `31cdd9a` (feat)
3. **Task 2 RED: two_types + CLIENT_DELIVERY / unsupported tests** - `a17ba03` (test)
4. **Task 2 GREEN: CLIENT_DELIVERY parity + dispatch** - `b930d60` (feat)

**Plan metadata:** `5e6bc5d` (docs: complete plan)

## Files Created/Modified

- `orchestration/langgraph/owner_directed.py` — `coding_implementation` node + `enable_coding` state
- `orchestration/langgraph/client_delivery.py` — CLIENT_DELIVERY entrypoint (shared kernel)
- `orchestration/runtime/service.py` — support OWNER_DIRECTED|CLIENT_DELIVERY; inspect `coding_job_id`
- `tests/integration/test_coding_kernel.py` — owner_directed + two_types E2E; SoT scan includes orchestration
- `tests/integration/test_runtime_m2.py` — client_delivery supported; unsupported → AUTONOMOUS_COMMERCIAL

## Decisions Made

- Skip coding when `enable_coding` is false (default) so existing runtime tests need no WC mock.
- CLIENT_DELIVERY reuses `run_owner_directed` compiled graph (CODE-01 / RESEARCH A6) rather than forking node graph.
- AUTONOMOUS_COMMERCIAL coding graph stays out of scope (Phase 7); start returns `unsupported`.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] no_direct_task_status false positive on docstring**
- **Found during:** Task 1 RED
- **Issue:** Expanding SoT scan to langgraph matched prose `tasks.status` in module docstring
- **Fix:** Strip string/docstring literals before `tasks.status` pattern match
- **Files modified:** `tests/integration/test_coding_kernel.py`
- **Verification:** `test_coding_kernel_no_direct_task_status` green
- **Committed in:** `f887eb8`

**2. [Rule 3 - Blocking] In-process get_settings vs FastAPI overrides**
- **Found during:** Task 1 GREEN
- **Issue:** Runtime calls `get_settings()` directly; ASGI `dependency_overrides` alone left `enable_coding_workers=False` → coding.disabled
- **Fix:** Coding integration tests set env (`ENABLE_CODING_WORKERS`, kill-switches) + `get_settings.cache_clear()`
- **Files modified:** `tests/integration/test_coding_kernel.py`
- **Verification:** owner_directed + two_types green
- **Committed in:** `31cdd9a` / `a17ba03`

---

**Total deviations:** 2 auto-fixed (Rule 1 ×1, Rule 3 ×1)
**Impact on plan:** Correctness for CODE-02 scan and in-process settings; no scope creep.

## Issues Encountered

None beyond deviations above.

## User Setup Required

None.

## Next Phase Ready

Ready for **05-14** (Owner UI Approvals deep-link) or **05-15** (Nyquist / VALIDATION).

## TDD Gate Compliance

- RED commits: `f887eb8` (OWNER_DIRECTED), `a17ba03` (CLIENT_DELIVERY / two_types)
- GREEN commits: `31cdd9a` (OWNER_DIRECTED), `b930d60` (CLIENT_DELIVERY)

## Self-Check: PASSED

- SUMMARY.md present
- Commits: `f887eb8`, `31cdd9a`, `a17ba03`, `b930d60`
- Files: `client_delivery.py`, `owner_directed.py`, `service.py` present
- pytest `-k 'two_types or stub_adapter or no_direct_task_status or owner_directed'` green
- pytest `-k 'unsupported or client_delivery'` green
