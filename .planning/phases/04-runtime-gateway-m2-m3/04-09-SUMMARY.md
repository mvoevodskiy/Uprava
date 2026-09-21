---
phase: 04-runtime-gateway-m2-m3
plan: 09
subsystem: gateway
tags: [section22, approval, interrupt, resume, nyquist, D-04, D-35, D-37]

requires:
  - phase: 04-runtime-gateway-m2-m3/07
    provides: AgentRuntime + OWNER_DIRECTED interrupt hooks + gateway_as_task_agent
  - phase: 04-runtime-gateway-m2-m3/08
    provides: Owner UI Gateway path (D-35 context)
provides:
  - All §22 ACTION_TYPES as live Gateway tools with auditable side effect
  - approval_required → D-04 / no mutate; post-approve via approved_approval_id
  - Agent §22 interrupt → WAITING_APPROVAL → Owner approve → runtime.resume → effect
  - Phase 4 Nyquist gate green (nyquist_compliant: true)
affects: [verify-work human UAT, Phase 5+]

tech-stack:
  added: []
  patterns:
    - "§22 tool_id == ACTION_TYPES string; side effect = section22.executed audit"
    - "approved_approval_id skips re-creating Approval after Owner approve (D-37)"
    - "section22_request → gate(interrupt) → apply (Pitfall 6)"
    - "AsyncPostgresSaver recreated when asyncio event loop identity changes"

key-files:
  created:
    - domain/tools/executors/section22.py
    - .planning/phases/04-runtime-gateway-m2-m3/04-09-SUMMARY.md
  modified:
    - domain/tools/registry.py
    - domain/tools/pipeline.py
    - orchestration/langgraph/owner_directed.py
    - orchestration/runtime/service.py
    - orchestration/langgraph/checkpointer.py
    - tests/integration/test_gateway_m3.py
    - tests/integration/test_runtime_m2.py
    - tests/integration/test_governance_audit.py
    - .planning/phases/04-runtime-gateway-m2-m3/04-VALIDATION.md

key-decisions:
  - "§22 allow-path side effect is auditable section22.executed (parity with M1 PEP allow)"
  - "Post-approve execute uses approved_approval_id so OPA may still report approval_required"
  - "OWNER_DIRECTED §22 uses three nodes so Approval id is checkpointed before interrupt"

patterns-established:
  - "Pitfall 6: mutate only in section22_apply after interrupt returns"
  - "Checkpointer bound to event loop id for pytest-asyncio isolation"

requirements-completed: [PLT-03, COST-01]

duration: 16min
completed: 2026-09-21
---

# Phase 4 Plan 09: §22 Gateway + Nyquist Summary

**All sixteen §22 ACTION_TYPES are live Gateway tools with D-04/D-37 approval gates, Agent interrupt/resume, and Phase 4 automated Nyquist signed off (87 tests green).**

## Performance

- **Duration:** ~16 min
- **Started:** 2026-09-21T15:18:04Z
- **Completed:** 2026-09-21T15:34:19Z
- **Tasks:** 2/2
- **Files modified:** 11

## Accomplishments

- Registered live `section22` executors for every `ACTION_TYPES` id; POST `/actions/request` remains 410.
- `approval_required` creates Approval SoT with no `section22.executed`; after Owner approve, effect proceeds via `approved_approval_id`.
- Agent OWNER_DIRECTED path: interrupt → TaskRun `WAITING_APPROVAL` → `approval.approve` → `runtime.resume` → effect + Task SUCCEEDED.
- Full suite green; `04-VALIDATION.md` `nyquist_compliant: true`.

## Task Commits

Each task was committed atomically:

1. **Task 1: §22 executors + interrupt/resume path** - `aa2e353` (feat)
2. **Task 2: Full Nyquist unskip + VALIDATION sign-off** - `bfda4b4` (test)

**Plan metadata:** `d5a8be4` (docs: complete plan)

## Files Created/Modified

- `domain/tools/executors/section22.py` — §22 executors + `SECTION22_EXECUTORS` map
- `domain/tools/registry.py` — wire live §22 executors
- `domain/tools/pipeline.py` — `approved_approval_id` gate; audit `opa.unavailable`
- `orchestration/langgraph/owner_directed.py` — §22 request/gate/apply + `__interrupt__` handling
- `orchestration/runtime/service.py` — section22 metadata; WAITING_APPROVAL / resume
- `orchestration/langgraph/checkpointer.py` — recreate saver per event loop
- `tests/integration/test_gateway_m3.py` — unskipped `test_section22`
- `tests/integration/test_runtime_m2.py` — `test_section22_agent_interrupt_resume`
- `tests/integration/test_governance_audit.py` — Gateway/410 migration
- `04-VALIDATION.md` — nyquist_compliant true + map ✅

## Decisions Made

- Measurable §22 side effect = `section22.executed` audit (no external mutate in Phase 4).
- After Owner approve, re-invoke with `approved_approval_id` so human gate is honored without OPA matrix mutation.
- Three-node §22 subgraph so Approval id is checkpointed before `interrupt()` (Pitfall 6).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical functionality] approved_approval_id skip**
- **Found during:** Task 1 (D-37 post-approve effect)
- **Issue:** Re-calling §22 after approve still got `approval_required` from OPA/matrix.
- **Fix:** Pipeline skips new Approval when payload carries APPROVED `approved_approval_id` for same tool_id.
- **Files modified:** `domain/tools/pipeline.py`
- **Verification:** `test_section22`, interrupt/resume test
- **Committed in:** `aa2e353`

**2. [Rule 1 - Bug] Event-loop-bound AsyncPostgresSaver lock**
- **Found during:** Task 2 (full suite flake)
- **Issue:** Process-global checkpointer Lock bound to prior pytest event loop → `RuntimeError` on resume.
- **Fix:** Recreate checkpointer when `asyncio` loop identity changes; reset in runtime fixtures.
- **Files modified:** `orchestration/langgraph/checkpointer.py`, `tests/integration/test_runtime_m2.py`
- **Verification:** `pytest tests -q` → 87 passed
- **Committed in:** `bfda4b4`

**3. [Rule 3 - Blocking] Governance audit still hit retired REST**
- **Found during:** Task 2 (full suite)
- **Issue:** `test_governance_audit.py` called `/actions/request` and `/policies/matrix*` → 410.
- **Fix:** Migrated to `gateway_execute`; assert `gateway.execute.post` + `opa.unavailable` audit.
- **Files modified:** `tests/integration/test_governance_audit.py`, `domain/tools/pipeline.py`
- **Verification:** governance audit + full suite green
- **Committed in:** `bfda4b4`

**Total deviations:** 3 auto-fixed (Rule 1 ×1, Rule 2 ×1, Rule 3 ×1)
**Impact on plan:** Required for D-37 correctness and Nyquist green; no scope creep.

## Issues Encountered

None beyond deviations above. No Wave 0 stubs remain for Phase 4 gateway/runtime/pricing/idempotency files.

## User Setup Required

None — in-process Gateway/Runtime; browser UAT remains manual (VALIDATION Manual-Only table).

## Next Phase Readiness

- Phase 4 automated gate complete; ready for `/gsd-verify-work` / human UAT on Owner UI.
- Manual: initiatives via `gateway.js`, Agents credential reveal.

## Self-Check: PASSED

- FOUND: `domain/tools/executors/section22.py`
- FOUND: `.planning/phases/04-runtime-gateway-m2-m3/04-VALIDATION.md` (`nyquist_compliant: true`)
- FOUND: `aa2e353`
- FOUND: `bfda4b4`
- TESTS: `pytest tests -q` → 87 passed
- SKIP: no `M3 Wave 0 stub` in Phase 4 stub files
