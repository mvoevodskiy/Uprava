---
phase: 04-runtime-gateway-m2-m3
plan: 07
subsystem: runtime
tags: [langgraph, agent-runtime, checkpointer, litellm, external-read, gateway, D-14, D-19]

requires:
  - phase: 04-runtime-gateway-m2-m3/05
    provides: per-Agent credentials + Gateway subject.type=agent (D-14/D-16)
  - phase: 04-runtime-gateway-m2-m3/06
    provides: LiteLLM acompletion wrapper + best-effort COST-01
provides:
  - In-process AgentRuntime start/resume/cancel/inspect via Gateway tools
  - OWNER_DIRECTED LangGraph with AsyncPostgresSaver (MemorySaver fallback)
  - http.get_allowlisted fixture/allowlist external read (SPEC req 12)
  - Task.status transitions only via Gateway task.transition with Task agent credential
affects: [04-09 interrupt/resume Agent path, COST-01 live model feed]

tech-stack:
  added: []
  patterns:
    - "asyncio.create_task registry + immediate runtime.start return (D-17)"
    - "gateway_as_task_agent in-process PEP — no HTTP loopback (D-14)"
    - "AsyncPostgresSaver pool autocommit=True prepare_threshold=None (D-18)"

key-files:
  created:
    - orchestration/langgraph/checkpointer.py
    - orchestration/langgraph/owner_directed.py
    - orchestration/runtime/protocol.py
    - orchestration/runtime/service.py
    - domain/tools/executors/runtime.py
    - domain/tools/executors/external_read.py
  modified:
    - apps/api/main.py
    - apps/api/settings.py
    - domain/tools/registry.py
    - tests/integration/test_runtime_m2.py
    - tests/integration/test_gateway_m3.py

key-decisions:
  - "In-process GatewaySubject(agent) after verifying active credential row — no plaintext Bearer stored (D-13/D-14)"
  - "PolicyService override hook so Runtime→Gateway uses same OPA mock as ASGI tests"
  - "MemorySaver fallback when AsyncPostgresSaver setup soft-fails"

patterns-established:
  - "thread_id = str(task_run_id) for LangGraph checkpoints"
  - "external_read_mode=fixture default; deny host skips outbound; break → UNKNOWN"

requirements-completed: [PLT-03, COST-01]

duration: 10min
completed: 2026-09-21
---

# Phase 4 Plan 07: LangGraph AgentRuntime Summary

**In-process OWNER_DIRECTED AgentRuntime with AsyncPostgresSaver, Gateway runtime.* tools, LiteLLM model node, and Task.status only via Agent-credential Gateway transitions (D-17…D-20, D-14).**

## Performance

- **Duration:** ~10 min
- **Started:** 2026-09-21T15:06:12Z
- **Completed:** 2026-09-21T15:15:57Z
- **Tasks:** 2/2
- **Files modified:** 11

## Accomplishments

- AgentRuntime `start` creates TaskRun and returns immediately via `asyncio.create_task` (D-17/D-34); non-OWNER_DIRECTED → `deny/unsupported`.
- OWNER_DIRECTED graph: LiteLLM `mock_response` in CI → optional `http.get_allowlisted` → `task.transition` chain through Gateway with Task's agent subject (D-14/D-19/D-20).
- `http.get_allowlisted`: fixture mode (no outbound), host deny, simulated break → UNKNOWN.
- Integration suites green: `test_runtime_m2.py` (3) + `test_gateway_m3.py -k external_read` (1).

## Task Commits

Each task was committed atomically:

1. **Task 1: Checkpointer + AgentRuntime service + runtime executors** - `9816944` (feat)
2. **Task 2: OWNER_DIRECTED graph + external read + unskip tests** - `3108905` (feat)

**Plan metadata:** `8ce3615` (docs: complete plan)

## Files Created/Modified

- `orchestration/langgraph/checkpointer.py` — AsyncPostgresSaver pool lifespan
- `orchestration/langgraph/owner_directed.py` — OWNER_DIRECTED StateGraph
- `orchestration/runtime/protocol.py` — AgentRuntime Protocol + errors
- `orchestration/runtime/service.py` — start/resume/cancel/inspect + registry
- `domain/tools/executors/runtime.py` — runtime.* Gateway tools
- `domain/tools/executors/external_read.py` — http.get_allowlisted
- `domain/tools/registry.py` — wire runtime + external executors
- `apps/api/main.py` — checkpointer setup/teardown in lifespan
- `apps/api/settings.py` — `external_read_allowlist`
- `tests/integration/test_runtime_m2.py` — unskipped M2 suite
- `tests/integration/test_gateway_m3.py` — unskipped external_read

## Decisions Made

- Runtime presents Agent identity in-process after confirming an active `agent_credentials` row for `Task.assigned_agent_id` — plaintext token never persisted (D-13) while D-14 FK binding is enforced.
- `set_runtime_policy_override` lets tests share MockTransport PolicyService with background graph Gateway calls.
- Cancel updates TaskRun + inspect only — never writes `tasks.status` (not-SoT proven in test).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical functionality] Policy override for in-process Gateway**
- **Found during:** Task 1/2 (Runtime→Gateway under ASGI OPA mock)
- **Issue:** Background graph created a fresh `PolicyService` that bypassed FastAPI dependency overrides → fail-closed deny in tests.
- **Fix:** Module-level `set_runtime_policy_override` used by `gateway_as_task_agent`.
- **Files modified:** `orchestration/runtime/service.py`, `tests/integration/test_runtime_m2.py`
- **Verification:** happy-path + cancel tests green
- **Committed in:** `9816944` / `3108905`

**2. [Rule 3 - Blocking] Circular import registry ↔ runtime service**
- **Found during:** Task 1
- **Issue:** `registry` → `runtime` executors → `service` → `identity` → `registry`.
- **Fix:** Moved `AgentRuntimeError` to `protocol.py`; lazy-import `get_runtime_service` in executors.
- **Files modified:** `orchestration/runtime/protocol.py`, `domain/tools/executors/runtime.py`
- **Verification:** import smoke + registry load
- **Committed in:** `9816944`

**Total deviations:** 2 auto-fixed (Rule 2 ×1, Rule 3 ×1)
**Impact on plan:** Required for correctness/testability; no scope creep.

## Issues Encountered

None beyond deviations above.

## User Setup Required

None — in-process Runtime; no new compose service (D-08).

## Next Phase Readiness

- Plan **04-09** can deepen interrupt/resume Agent approval path.
- Phase 4 incomplete plans: **04-09** only (04-08/04-10 already done).

## Self-Check: PASSED

- FOUND: `orchestration/runtime/service.py`
- FOUND: `orchestration/langgraph/checkpointer.py`
- FOUND: `orchestration/langgraph/owner_directed.py`
- FOUND: `domain/tools/executors/runtime.py`
- FOUND: `domain/tools/executors/external_read.py`
- FOUND: `9816944`
- FOUND: `3108905`
- TESTS: `pytest tests/integration/test_runtime_m2.py -q` → 3 passed
- TESTS: `pytest tests/integration/test_gateway_m3.py -q -k external_read` → 1 passed
