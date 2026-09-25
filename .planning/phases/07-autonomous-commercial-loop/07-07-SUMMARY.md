---
phase: 07-autonomous-commercial-loop
plan: 07
subsystem: orchestration
tags: [langgraph, commercial, research, debate, sales, skip_opportunity, approval]

requires:
  - phase: 07-autonomous-commercial-loop
    provides: "PipelineProfile commercial seeds; payments Gateway; §16 sales tools"
  - phase: 04-runtime-gateway-m2-m3
    provides: "owner_directed interrupt/resume + runtime.start pattern"
provides:
  - "Full §29 commercial LangGraph orchestrator (opportunity→economics)"
  - "research 3 TaskRuns + synthesis (D-05); debate Advocate/Critic/CFO/CTO (D-06)"
  - "CEO proposal structured JSON + hash + Approval interrupt before investment (D-07)"
  - "sales.py Gateway-only channel tools; skip_opportunity for OWNER_SPONSORED"
  - "runtime unlock AUTONOMOUS_COMMERCIAL + OWNER_SPONSORED_COMMERCIAL"
affects:
  - 07-08 delivery gate / child CLIENT_DELIVERY wiring
  - 07-12 full §29 E2E + payment path
  - 07-13 proposals scale/pivot/close Gateway

tech-stack:
  added: []
  patterns:
    - "Commercial StateGraph + stage modules; Shared MemorySaver for resume when PG checkpointer absent"
    - "skip_opportunity entry edge for OWNER_SPONSORED (same compiled graph)"
    - "CEO proposal interrupt before investment; deny without Approval"

key-files:
  created:
    - orchestration/langgraph/commercial/__init__.py
    - orchestration/langgraph/commercial/orchestrator.py
    - orchestration/langgraph/commercial/opportunity.py
    - orchestration/langgraph/commercial/research.py
    - orchestration/langgraph/commercial/debate.py
    - orchestration/langgraph/commercial/investment.py
    - orchestration/langgraph/commercial/sales.py
    - orchestration/langgraph/commercial/payment_wait.py
    - orchestration/langgraph/commercial/economics.py
  modified:
    - orchestration/runtime/service.py
    - tests/integration/test_commercial_research_debate.py
    - tests/integration/test_commercial_sponsored.py
    - tests/integration/test_commercial_e2e.py

key-decisions:
  - "D-01 full stage graph with handoff hooks; coding DELIVERY deferred to 07-08"
  - "D-02 same orchestrator + skip_opportunity for sponsored"
  - "D-05 three independent research TaskRun ids + separate synthesis"
  - "D-07 structured CEO proposal + SHA-256 hash + interrupt before investment"
  - "PSP remains T-Bank — no payment adapter changes in this plan"

patterns-established:
  - "run_commercial_orchestrator signature mirrors owner_directed for runtime parity"
  - "SALES_TOOL_BY_CHANNEL maps §16 channels to Gateway tool ids only"
  - "child_delivery_handoff node records autonomous_pipeline hook for 07-08"

requirements-completed: [SPEC-01, SPEC-02, SPEC-03]

duration: 5min
completed: 2026-09-25
---

# Phase 07 Plan 07: Commercial LangGraph Orchestrator Summary

**Full Bootstrap §29 commercial orchestrator with 3-TaskRun research, debate roles, CEO Approval gate, Gateway-only sales, and runtime unlock for AUTONOMOUS + SPONSORED (T-Bank PSP untouched)**

## Performance

- **Duration:** 5 min
- **Started:** 2026-09-25T18:31:33Z
- **Completed:** 2026-09-25T18:36:10Z
- **Tasks:** 2
- **Files modified:** 14

## Accomplishments

- Commercial package covers §29 stages: opportunity → cheap filter → research → debate → CEO proposal → Approval interrupt → investment → validation → build → sales → payment wait → delivery handoff → economics → scale review
- Research emits three distinct TaskRun ids + synthesis; debate runs Advocate/Critic/CFO/CTO; investment denied without Approval
- Runtime `_SUPPORTED_INITIATIVE_TYPES` + dispatch for `AUTONOMOUS_COMMERCIAL` / `OWNER_SPONSORED_COMMERCIAL` (`skip_opportunity` for sponsored)
- Green: research/debate + sponsored tests; mocked Approval→investment e2e path; full payment/dogfood still skipped until 07-11/07-12

## Task Commits

Each task was committed atomically:

1. **Task 1: Full §29 commercial orchestrator + stage modules** - `386e2e6` (feat)
2. **Task 2: Runtime unlock + unskip research/debate/sponsored** - `88d8f50` (feat)

**Plan metadata:** `efbad3e` (docs: complete plan)

## Files Created/Modified

- `orchestration/langgraph/commercial/orchestrator.py` — §29 StateGraph + `run_commercial_orchestrator`
- `orchestration/langgraph/commercial/research.py` — 3 TaskRuns + synthesis (D-05)
- `orchestration/langgraph/commercial/debate.py` — role nodes (D-06)
- `orchestration/langgraph/commercial/sales.py` — Gateway channel tools only
- `orchestration/langgraph/commercial/{opportunity,investment,payment_wait,economics}.py` — stage modules
- `orchestration/runtime/service.py` — commercial type unlock + dispatch
- `tests/integration/test_commercial_*.py` — unskipped / green mocked paths

## Decisions Made

- DELIVERY coding reuse is a handoff hook only (07-08 wires `run_client_delivery`)
- Empty `sales_messages` skips outbound side effects so Approval→investment path stays green without channel secrets
- Module-level MemorySaver singleton so interrupt/resume works when Postgres checkpointer unavailable

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Shared MemorySaver for resume across invoke calls**
- **Found during:** Task 2 (tests)
- **Issue:** Each `run_commercial_orchestrator` built a fresh MemorySaver, so `Command(resume=…)` lost checkpoint state (`KeyError: task_id` on restart)
- **Fix:** Module-level `_MEMORY_SAVER` reused when `get_checkpointer()` is None
- **Files modified:** `orchestration/langgraph/commercial/orchestrator.py`
- **Verification:** pytest research/debate/sponsored/e2e investment path green
- **Committed in:** `88d8f50`

---

**Total deviations:** 1 auto-fixed (Rule 1)
**Impact on plan:** Necessary for HITL interrupt/resume correctness; no scope creep.

## Issues Encountered

None beyond the MemorySaver resume bug above.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- Ready for 07-08: wire `child_delivery_handoff` to child `CLIENT_DELIVERY` + payment gate
- Full §29 payment/PSP e2e and dogfood remain skipped until 07-11/07-12
- T-Bank PSP path unchanged

## Self-Check: PASSED

- FOUND: orchestration/langgraph/commercial/orchestrator.py
- FOUND: orchestration/langgraph/commercial/sales.py
- FOUND: 386e2e6
- FOUND: 88d8f50

---
*Phase: 07-autonomous-commercial-loop*
*Completed: 2026-09-25*
