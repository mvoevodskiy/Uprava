---
phase: 07-autonomous-commercial-loop
plan: 04
subsystem: payments
tags: [gateway, payment, opa, hard_kill, tbank, idempotency]

requires:
  - phase: 07-autonomous-commercial-loop
    provides: T-Bank adapter + payments ledger create/confirm/refund (07-03)
  - phase: 07-autonomous-commercial-loop
    provides: Settings.disable_payments + Alembic 0007 (07-02)
provides:
  - Gateway payment.create_invoice / payment.confirm / payment.ledger.refund executors
  - disable_payments Core hard_kill + OPA kill_flags / payment_tools
  - Unskipped gateway payment create/kill + hard_kill unit coverage
affects: [07-05, 07-08, 07-09, 07-12]

tech-stack:
  added: []
  patterns:
    - "payment.* live via PAYMENT_EXECUTORS + _LIVE_EXECUTORS promotion"
    - "disable_payments distinct from disable_financial_actions (PAYMENT_TOOLS)"
    - "Payload idempotency_key required on create/confirm/refund (D-32)"

key-files:
  created:
    - domain/tools/executors/payments.py
  modified:
    - domain/tools/registry.py
    - domain/tools/executors/_errors.py
    - governance/policy_service.py
    - governance/protected_actions/registry.py
    - governance/permissions/capabilities.py
    - policies/opa/data/gateway_tools.seed.json
    - policies/opa/uprava/authz.rego
    - tests/integration/test_gateway_payments.py
    - tests/unit/test_hard_kill.py

key-decisions:
  - "Tool id is payment.ledger.refund (D-09), not Wave-0 placeholder payment.refund"
  - "Agent caps exclude payment.*; Owner Gateway caps include them"
  - "PAYMENT_TOOLS separate frozenset; also listed in EXTERNAL_WRITE_TOOLS (Pitfall 5)"

patterns-established:
  - "set_tbank_client_override for CI MockTransport (channels analog)"
  - "Executor _payments_disabled before PSP; Core hard_kill before OPA"

requirements-completed: [SPEC-06, SPEC-08, SPEC-12]

duration: 3min
completed: 2026-09-25
---

# Phase 7 Plan 04: payment.* Gateway + disable_payments Summary

**Live Gateway money tools (`payment.create_invoice` / `confirm` / `ledger.refund`) with fail-closed `disable_payments` hard_kill + audit, Agent caps excluded, and Wave 0 gateway/hard_kill stubs unskipped under T-Bank MockTransport.**

## Performance

- **Duration:** 3 min
- **Started:** 2026-09-25T18:18:27Z
- **Completed:** 2026-09-25T18:21:15Z
- **Tasks:** 2/2
- **Files modified:** 11

## Accomplishments

- `domain/tools/executors/payments.py` — create/confirm/refund executors; injectable T-Bank client; no secrets in `ok(...)`
- Registry + OPA seed/rego financial R2; `payment.ledger.refund` renamed from Wave-0 `payment.refund`
- `PolicyService` maps `disable_payments` → `kill_flags` + `PAYMENT_TOOLS` hard_kill; gateway + unit tests green (`not lan`)

## Task Commits

Each task was committed atomically:

1. **Task 1: payment.* executors + registry + OPA seed** - `6e95c8c` (feat)
2. **Task 2: disable_payments hard kill + unskip gateway tests** - `f58a7aa` (feat)

**Plan metadata:** docs(07-04) SUMMARY commit on branch tip

## Files Created/Modified

- `domain/tools/executors/payments.py` — payment.* Gateway executors + kill helpers
- `domain/tools/registry.py` — `_LIVE_EXECUTORS` + `_DOMAIN_WRITES` for payment tools
- `domain/tools/executors/_errors.py` — map payments Validation/NotFound/Conflict
- `governance/policy_service.py` — `disable_payments` in kill_flags + hard_kill
- `governance/protected_actions/registry.py` — `PAYMENT_TOOLS` + EXTERNAL_WRITE entries
- `governance/permissions/capabilities.py` — Owner payment caps; Agent excluded
- `policies/opa/data/gateway_tools.seed.json` — financial R2 seed (ledger.refund)
- `policies/opa/uprava/authz.rego` — payment_tools + external_write + killed rule
- `tests/integration/test_gateway_payments.py` — create + kill unskipped; lan smoke still stub
- `tests/unit/test_hard_kill.py` — disable_payments short-circuit + kill_flags mirror

## Decisions Made

- Canonical refund tool id = `payment.ledger.refund` (CONTEXT D-09 / domain `REFUND_ACTION_TYPE`); Wave-0 seed `payment.refund` replaced
- `payment.status.get` remains seed/rego placeholder only (not registered live in this plan)
- Over-authority refund returns Gateway `approval_required` from executor (domain already creates Approval)

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical functionality] Renamed seed/rego `payment.refund` → `payment.ledger.refund`**
- **Found during:** Task 1
- **Issue:** Wave-0 OPA seed used `payment.refund` but D-09 / domain / plan require `payment.ledger.refund`
- **Fix:** Updated `gateway_tools.seed.json`, `authz.rego` gateway/payment/external_write sets
- **Files modified:** `policies/opa/data/gateway_tools.seed.json`, `policies/opa/uprava/authz.rego`
- **Committed in:** `6e95c8c`

**2. [Rule 2 - Missing critical functionality] Mapped payments domain errors in `_errors.map_exc`**
- **Found during:** Task 1
- **Issue:** Payment Validation/NotFound/Conflict would not map cleanly to Gateway deny codes
- **Fix:** Import and handle `domain.payments.service` error types alongside initiatives
- **Files modified:** `domain/tools/executors/_errors.py`
- **Committed in:** `6e95c8c`

---

**Total deviations:** 2 auto-fixed (Rule 2)
**Impact on plan:** Required for D-09 id consistency and Gateway error mapping; no scope creep.

## Issues Encountered

None — Postgres/migrations already at 0007 from 07-03.

## User Setup Required

None for this plan. Live PSP smoke remains deferred (`UPRAVA_PAYMENTS_SMOKE=1` + plan 07-12). Owner fills `tbank_*` in SOPS when enabling payments.

## Next Phase Readiness

- Ready for **07-05** (payment webhook → `payment.confirm`)
- Money path is Gateway-only; Agent cannot call payment tools via default caps (SPEC-12)

## Known Stubs

| File | Stub | Reason |
|------|------|--------|
| `tests/integration/test_gateway_payments.py` | lan smoke tests still `@pytest.mark.skip` | Deferred to 07-12 live UAT |
| `payment.status.get` | seed/rego only; no executor | Out of 07-04 must-haves; later plan |

## Self-Check: PASSED

- FOUND: `domain/tools/executors/payments.py`
- FOUND: `policies/opa/data/gateway_tools.seed.json` payment.* seeds
- FOUND: commits `6e95c8c`, `f58a7aa`
- FOUND: pytest `test_gateway_payments` + `test_hard_kill` — 10 passed / 2 deselected (lan)
