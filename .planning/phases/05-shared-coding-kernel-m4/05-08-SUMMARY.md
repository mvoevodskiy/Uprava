---
phase: 05-shared-coding-kernel-m4
plan: 08
subsystem: gateway
tags: [coding-execute, opa, kill-switch, stub-adapter, idempotency, wc-client]

requires:
  - phase: 05-shared-coding-kernel-m4
    provides: WC FastAPI + StubCodingRuntime + Core WcClient (05-07)
  - phase: 05-shared-coding-kernel-m4
    provides: Alembic 0005 jobs schema (05-06)
provides:
  - Live CODING_EXECUTORS (coding.execute / job.get|list|cancel / browser.execute)
  - Kill switch coding.disabled (enable_coding_workers / disable_workers)
  - OPA gateway_domain_tools + seed for coding/browser/preview/merge placeholders
  - Stub Gateway→job FSM → SUCCEEDED without LLM (CODE-02)
affects:
  - 05-09 preview.* executors
  - 05-11 browser profile / OpenHands
  - 05-12 coding.merge.* + Approvals
  - Core deploy must --force-recreate opa after seed/Rego change

tech-stack:
  added: []
  patterns:
    - "Job SoT insert then WcClient.create_job; wc_job_id in Job.meta"
    - "adapter=stub completes via StubCodingRuntime in executor (CI D-40)"
    - "coding.disabled deny before WC create (SPEC kill / D-25)"

key-files:
  created:
    - domain/tools/executors/coding.py
  modified:
    - domain/tools/registry.py
    - policies/opa/uprava/authz.rego
    - policies/opa/data/gateway_tools.seed.json
    - governance/permissions/capabilities.py
    - tests/integration/test_gateway_coding.py
    - tests/integration/test_coding_kernel.py

key-decisions:
  - "Stub adapter completes Core Job to SUCCEEDED in-process after WC create (mock WC stays RUNNING)"
  - "Core job_id is SoT; WC id stored as meta.wc_job_id for cancel"
  - "OPA placeholders for preview.* / coding.merge.* ahead of 05-09/05-12 registration"
  - "Deploy note: Ansible --force-recreate opa required on next core deploy (04-12 pattern)"

patterns-established:
  - "CODING_EXECUTORS + set_wc_client_override for MockTransport WC in tests"
  - "Kill switches checked in executor (code coding.disabled), not WORKER_TOOLS hard_kill"

requirements-completed: [CODE-01, CODE-02]

duration: 6min
completed: 2026-09-24
---

# Phase 5 Plan 08: Gateway Coding Tools + OPA Summary

**Live CODING_EXECUTORS with Job SoT → WcClient stub path, coding.disabled kill switches, and OPA gateway_domain_tools seed for coding/browser tools.**

## Performance

- **Duration:** 6 min
- **Started:** 2026-09-24T08:20:13Z
- **Completed:** 2026-09-24T08:25:55Z
- **Tasks:** 2/2
- **Files modified:** 8

## Accomplishments

- `coding.execute` / `coding.job.*` / `browser.execute` removed from `_NOT_IMPLEMENTED_IDS` and wired through Gateway
- Kill switches: `enable_coding_workers=false` or `disable_workers=true` → `deny` code `coding.disabled`, no Job/WC create
- Stub path: create Job QUEUED → WC POST → RUNNING → StubCodingRuntime → SUCCEEDED (branch `job/<id>`)
- OPA Rego + seed JSON include coding tools; Owner/Agent capability lists updated; `gateway_allow_deny` still green

## Task Commits

Each task was committed atomically (TDD RED→GREEN for Task 1):

1. **Task 1 RED: Gateway coding tests** - `c322df9` (test)
2. **Task 1 GREEN: CODING_EXECUTORS + registry** - `5d976f5` (feat)
3. **Task 2: OPA gateway_domain_tools** - `16a373c` (feat)

**Plan metadata:** (this commit)

## Files Created/Modified

- `domain/tools/executors/coding.py` — CODING_EXECUTORS + WC override hook
- `domain/tools/registry.py` — live reads/writes; coding.execute off NOT_IMPLEMENTED
- `policies/opa/uprava/authz.rego` — gateway_domain_tools extended
- `policies/opa/data/gateway_tools.seed.json` — coding/browser/preview/merge risk metadata
- `governance/permissions/capabilities.py` — Owner/Agent caps for coding tools
- `tests/integration/test_gateway_coding.py` — live tools, kill switch, idempotency
- `tests/integration/test_coding_kernel.py` — stub_adapter Gateway→job FSM unskipped

## Decisions Made

- Stub completion runs in Core executor after WC create so CI reaches SUCCEEDED without LLM/Podman (D-40); WC mock remains RUNNING with separate `wc_job_id`
- Preview/merge stay OPA placeholders only until 05-09/05-12 — not registered as Python executors yet
- `pipeline.py` unchanged — Phase 4 idempotency already covers coding writes (D-26)

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing Critical] Synced Owner/Agent capabilities with new OPA tools**
- **Found during:** Task 2
- **Issue:** Plan listed only Rego/seed; without capability list updates, real OPA agent allow path would deny coding tools (D-22)
- **Fix:** Extended `_OWNER_GATEWAY_CAPABILITIES` and `_AGENT_GATEWAY_CAPABILITIES`
- **Files modified:** `governance/permissions/capabilities.py`
- **Commit:** `16a373c`

---

**Total deviations:** 1 auto-fixed (Rule 2)
**Impact on plan:** Required for production OPA subject caps; no scope creep.

## Issues Encountered

- `commands.create_task` requires `assigned_agent_id=` (fixed in tests during GREEN)

## Known Stubs

| Stub | File | Reason |
|------|------|--------|
| `browser.execute` with adapter=browser leaves Job RUNNING (no stub SUCCEEDED) | `domain/tools/executors/coding.py` | Full browser profile / adapter in 05-11 |
| `preview.*` / `coding.merge.*` OPA-only placeholders | seed + Rego | Executors in 05-09 / 05-12 |
| `test_coding_kernel_two_types_same_path` still skipped | `test_coding_kernel.py` | Unskip in 05-13 LangGraph wiring |

## Deploy note (OPA)

Next core deploy **must** `docker compose … up -d --force-recreate opa` after policies rsync (04-12 / Pitfall 7). Stale in-memory Rego would omit new `gateway_domain_tools` entries even when seed JSON is on disk.

## Threat Flags

None — kill switch + OPA default-deny + no Task.status writes match plan threat model (T-05-08-01, T-05-SOT).

## Self-Check: PASSED

- FOUND: `domain/tools/executors/coding.py`
- FOUND: `policies/opa/data/gateway_tools.seed.json` contains `coding.execute` / `coding.job.get`
- FOUND commits: `c322df9`, `5d976f5`, `16a373c`
- VERIFY: `pytest … -k 'stub_adapter or coding_disabled or gateway'` → 5 passed
- VERIFY: `pytest … -k gateway_allow_deny` → 1 passed

## Next Phase Readiness

- Ready for **05-09** preview.* executors (OPA ids already reserved)
- Ready for **05-11** browser profile completion
- `two_types` Kernel test remains for **05-13**

---
*Phase: 05-shared-coding-kernel-m4*
*Completed: 2026-09-24*
