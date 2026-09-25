---
phase: 07-autonomous-commercial-loop
plan: 08
subsystem: orchestration
tags: [delivery-gate, autonomous-pipeline, client-delivery, payment, tbank, smoke]

requires:
  - phase: 07-05
    provides: T-Bank webhook + dual smoke stubs + Project payment_status SoT
  - phase: 07-07
    provides: commercial orchestrator delivery_handoff hook + runtime unlock
provides:
  - Payment→DELIVERY gate (AUTONOMOUS + autonomous_pipeline child deny until paid)
  - System-path create_autonomous_pipeline_child (D-23/D-24)
  - Orchestrator handoff → run_client_delivery shared kernel
  - Child CLIENT_DELIVERY lan smoke scaffolding behind UPRAVA_PAYMENTS_SMOKE=1
affects:
  - 07-11
  - 07-12
  - coding.execute commercial paths

tech-stack:
  added: []
  patterns:
    - "evaluate_delivery_gate pure decision + coding.execute enforcement"
    - "allow_autonomous_pipeline flag — Owner/wizard cannot spoof client_source"
    - "create_autonomous_pipeline_child system path; parent_initiative_id best-effort"
    - "Dual lan smoke: AUTONOMOUS + child CLIENT_DELIVERY; CI -m 'not lan'"

key-files:
  created:
    - orchestration/langgraph/commercial/delivery_gate.py
  modified:
    - orchestration/langgraph/commercial/orchestrator.py
    - orchestration/langgraph/commercial/payment_wait.py
    - domain/initiatives/service.py
    - domain/initiatives/__init__.py
    - domain/tools/executors/coding.py
    - tests/unit/test_payment_delivery_gate.py
    - tests/integration/test_autonomous_child_delivery.py
    - tests/integration/test_commercial_e2e.py
    - tests/integration/test_gateway_payments.py
    - docs/ops/payments-m7.md

key-decisions:
  - "OWNER_SPONSORED may start unpaid; AUTONOMOUS / autonomous_pipeline require Project paid"
  - "autonomous_pipeline create only via allow_autonomous_pipeline / create_autonomous_pipeline_child"
  - "Unpaid AUTONOMOUS handoff sets denied=True without failing economics stage"
  - "PSP remains T-Bank — child smoke uses same webhook path"

patterns-established:
  - "delivery_gate.py as coding-kill analog for payment SoT"
  - "mark_project_paid on child spawn after parent commercial confirm"
  - "Lan smoke creates system-path child before live charge skip (07-12)"

requirements-completed: [SPEC-04, SPEC-05, SPEC-07]

duration: 6min
completed: 2026-09-25
---

# Phase 07 Plan 08: Payment Delivery Gate + Child CLIENT_DELIVERY Summary

**Payment→DELIVERY gate denies AUTONOMOUS/autonomous_pipeline coding until Project paid; system-path child CLIENT_DELIVERY reuses `run_client_delivery`; dual T-Bank smoke names both paths behind `UPRAVA_PAYMENTS_SMOKE=1`.**

## Performance

- **Duration:** 6 min
- **Started:** 2026-09-25T18:36:59Z
- **Completed:** 2026-09-25T18:42:49Z
- **Tasks:** 2/2
- **Files modified:** 12

## Accomplishments

- `delivery_gate` + `coding.execute` enforcement: unpaid AUTONOMOUS / autonomous_pipeline denied; OWNER_SPONSORED unpaid allowed
- System-only `create_autonomous_pipeline_child` (wizard reject preserved); parent_id optional (D-24)
- Orchestrator DELIVERY handoff wires gate → child create → optional `run_client_delivery`
- Child CLIENT_DELIVERY lan smoke scaffolds system create; CI `-m "not lan"` green

## Task Commits

Each task was committed atomically:

1. **Task 1: delivery_gate + child CLIENT_DELIVERY system path** - `200ce89` (feat)
2. **Task 2: Dual live payment smoke — child CLIENT_DELIVERY** - `ca14468` (feat)

**Plan metadata:** (this commit)

## Files Created/Modified

- `orchestration/langgraph/commercial/delivery_gate.py` — `evaluate_delivery_gate` / `evaluate_delivery_gate_for_task`
- `orchestration/langgraph/commercial/orchestrator.py` — DELIVERY handoff + shared kernel
- `orchestration/langgraph/commercial/payment_wait.py` — confirmed → `paid` status
- `domain/initiatives/service.py` — `allow_autonomous_pipeline` + `create_autonomous_pipeline_child`
- `domain/tools/executors/coding.py` — payment gate before job dispatch
- `tests/unit/test_payment_delivery_gate.py` — unskipped SPEC-07 unit tests
- `tests/integration/test_autonomous_child_delivery.py` — unskipped child spawn / deny / spoof reject
- `tests/integration/test_gateway_payments.py` — child lan smoke system-path create
- `docs/ops/payments-m7.md` — dual smoke + delivery gate notes

## Decisions Made

- Gate treats `paid` and payment_wait `confirmed` alias as paid
- Unpaid AUTONOMOUS handoff records `denied` without failing economics (e2e still SUCCEEDED)
- Child Project can be `mark_project_paid` when spawned after parent confirm
- PSP remains **T-Bank** (no Tochka)

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] E2E expected ready handoff without payment**
- **Found during:** Task 1
- **Issue:** `test_commercial_e2e_approval_investment_mocked` asserted `child_delivery_handoff.ready` after unpaid AUTONOMOUS path (stub-era behavior)
- **Fix:** Assert `denied=True` / `ready=False` for unpaid AUTONOMOUS; economics still completes
- **Files modified:** `tests/integration/test_commercial_e2e.py`
- **Committed in:** `200ce89`

**2. [Rule 2 - Security] Reject autonomous_pipeline on initiative.update**
- **Found during:** Task 1 (T-07-08-TAMPER)
- **Issue:** Update path could spoof `client_source=autonomous_pipeline` without system flag
- **Fix:** Raise ValidationError on update when source is autonomous_pipeline
- **Files modified:** `domain/initiatives/service.py`
- **Committed in:** `200ce89`

---

**Total deviations:** 2 auto-fixed (1 Rule 1, 1 Rule 2)
**Impact on plan:** Necessary for SPEC-07 correctness and D-23 tamper mitigation; no scope creep.

## Issues Encountered

None

## User Setup Required

None new — live dual smoke still needs Owner `tbank_*` secrets + EDGE Notification URL (see `docs/ops/payments-m7.md`).

## Known Stubs

- Lan smoke live charge+webhook deferred to 07-12 (`pytest.skip` after system-path child create)
- Full §29 payment happy-path e2e remains Wave 0 skip until 07-12

## Next Phase Ready

- 07-09+ / 07-12 can rely on delivery gate + child spawn for payment→coding E2E
- Dogfood / Finance / stop-loss plans unaffected

## Self-Check: PASSED

- FOUND: `orchestration/langgraph/commercial/delivery_gate.py`
- FOUND: `200ce89` (Task 1)
- FOUND: `ca14468` (Task 2)
- FOUND: tests green for gate + child + wizard autonomous + gateway payments `-m "not lan"`
