---
phase: 07-autonomous-commercial-loop
plan: 12
subsystem: testing
tags: [nyquist, e2e, payments-smoke, validation, SPEC-01, SPEC-06, SPEC-18]

requires:
  - phase: 07-01
    provides: Wave 0 stubs + VALIDATION map
  - phase: 07-07
    provides: commercial §29 orchestrator
  - phase: 07-08
    provides: delivery gate + child CLIENT_DELIVERY path
  - phase: 07-11
    provides: dogfood path (SPEC-18)
  - phase: 07-13
    provides: stop-loss + proposals
provides:
  - Mocked §29 E2E green (opportunity→economics→proposal)
  - Dual lan payment smoke AUTONOMOUS + child CLIENT_DELIVERY (UPRAVA_PAYMENTS_SMOKE)
  - VALIDATION nyquist_compliant true + sign-off
  - payments-m7 dual-smoke Owner checklist finalized
affects:
  - Phase 7 verify-work / Owner UAT
  - CI default -m "not lan"

tech-stack:
  added: []
  patterns:
    - "payment_already_confirmed mocks PSP confirm on §29 E2E without live Init"
    - "lan + UPRAVA_PAYMENTS_SMOKE Init+webhook dual path; CI excludes lan"
    - "runtime_m2 isolates ENABLE_CODING_WORKERS env pollution from coding suites"

key-files:
  created: []
  modified:
    - tests/integration/test_commercial_e2e.py
    - tests/integration/test_gateway_payments.py
    - tests/unit/test_payments_ledger.py
    - tests/unit/test_payment_refund.py
    - tests/integration/test_runtime_m2.py
    - tests/integration/test_commercial_dogfood.py
    - .planning/phases/07-autonomous-commercial-loop/07-VALIDATION.md
    - docs/ops/payments-m7.md

key-decisions:
  - "§29 E2E uses payment_already_confirmed for CI; live Init+webhook only behind UPRAVA_PAYMENTS_SMOKE"
  - "ROADMAP/STATE left to orchestrator (07-01..07-13 already listed)"
  - "unsupported runtime deny uses INTERNAL_CAPABILITY after AUTONOMOUS became supported"

patterns-established:
  - "Dual D-30 smoke: autonomous Project invoice vs create_autonomous_pipeline_child then invoice"
  - "Nyquist close: zero M7 Wave 0 stubs + nyquist_compliant true"

requirements-completed: [SPEC-01, SPEC-06, SPEC-18]

duration: 35min
completed: 2026-09-25
---

# Phase 07 Plan 12: Nyquist Unskip + VALIDATION Summary

**Mocked Bootstrap §29 E2E green through economics/proposal, dual opt-in payment smokes collectable, VALIDATION `nyquist_compliant: true` signed; live money stays Owner opt-in.**

## Performance

- **Duration:** 35 min
- **Started:** 2026-09-25T19:11:42Z
- **Completed:** 2026-09-25T19:47:00Z
- **Tasks:** 2/2
- **Files modified:** 8

## Accomplishments

- Unskipped `test_commercial_e2e_section29_happy_path_mocked` — opportunity→Approval→paid delivery handoff→economics→scale proposal
- Implemented dual lan smokes: AUTONOMOUS + child CLIENT_DELIVERY Init+Token webhook (gated by `UPRAVA_PAYMENTS_SMOKE=1`)
- Full suite `.venv/bin/pytest tests/unit tests/integration -q -m "not lan"` → **225 passed, 6 deselected**
- Signed `07-VALIDATION.md`; finalized `docs/ops/payments-m7.md` Owner dual-smoke checklist

## Task Commits

Each task was committed atomically:

1. **Task 1: Unskip remaining stubs + mocked §29 E2E green** - `8954c08` (test)
2. **Task 2: VALIDATION nyquist_compliant + ops finalize** - `53e8873` (docs)

**Plan metadata:** (this SUMMARY commit)

## Files Created/Modified

- `tests/integration/test_commercial_e2e.py` — full §29 happy path unskipped
- `tests/integration/test_gateway_payments.py` — dual live smoke charge+webhook
- `tests/unit/test_payments_ledger.py` / `test_payment_refund.py` — unique `psp_payment_id`s
- `tests/integration/test_runtime_m2.py` — unsupported=INTERNAL_CAPABILITY; coding env isolation
- `tests/integration/test_commercial_dogfood.py` — clear `ENABLE_CODING_WORKERS` after dogfood
- `07-VALIDATION.md` — nyquist_compliant true + sign-off
- `docs/ops/payments-m7.md` — dual smoke finalized (not stubs)

## Decisions Made

- CI never live-charges; lan smokes require secrets + `UPRAVA_PAYMENTS_SMOKE=1`
- Orchestrator owns STATE.md / ROADMAP.md updates (ROADMAP already lists 07-01..07-13)

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Static MockTbank `psp_payment_id` collided in shared DB**
- **Found during:** Task 1 (full suite)
- **Issue:** Ledger/refund units reused fixed PaymentIds → UniqueViolation
- **Fix:** Per-run unique payment ids from uuid suffix
- **Files modified:** `tests/unit/test_payments_ledger.py`, `tests/unit/test_payment_refund.py`
- **Committed in:** `8954c08`

**2. [Rule 1 - Bug] `test_owner_directed_unsupported_type` expected deny for AUTONOMOUS**
- **Found during:** Task 1
- **Issue:** Phase 7 unlocked AUTONOMOUS_COMMERCIAL in AgentRuntime
- **Fix:** Assert deny on `INTERNAL_CAPABILITY` instead
- **Files modified:** `tests/integration/test_runtime_m2.py`
- **Committed in:** `8954c08`

**3. [Rule 3 - Blocking] ENABLE_CODING_WORKERS env pollution broke runtime_m2 in full suite**
- **Found during:** Task 1 (SSL ConnectError to WC)
- **Issue:** Dogfood left `ENABLE_CODING_WORKERS=true`; OWNER_DIRECTED hit live WC
- **Fix:** Pin `enable_coding_workers=False` + pop env in runtime fixture; clear env in dogfood finally
- **Files modified:** `tests/integration/test_runtime_m2.py`, `tests/integration/test_commercial_dogfood.py`
- **Committed in:** `8954c08`

**4. [Rule 4 deferred / orchestrator] ROADMAP.md not modified in Task 2**
- **Found during:** Task 2
- **Issue:** Plan listed ROADMAP finalize; spawn objective says orchestrator owns ROADMAP/STATE
- **Fix:** Verified ROADMAP already lists 07-01..07-13; left checkbox update to orchestrator
- **Files modified:** none (ROADMAP)

---

**Total deviations:** 3 auto-fixed + 1 intentional orchestrator boundary  
**Impact on plan:** Required for green Nyquist; no production scope creep

## Issues Encountered

None beyond the auto-fixes above. Live Owner UAT (secrets fill, EDGE Notification URL, dual smoke run) remains manual.

## User Setup Required

Owner live payment UAT (not CI):

1. Fill `tbank_*` in gitignored `secrets/variant-a/secrets.yml`
2. Register EDGE `/v1/webhooks/payments/tbank`
3. `UPRAVA_PAYMENTS_SMOKE=1 .venv/bin/pytest tests/integration/test_gateway_payments.py -q -m lan`

See `docs/ops/payments-m7.md`.

## Next Phase Readiness

- Phase 7 automated DoD complete
- Ready for `/gsd-verify-work` / Owner UAT on payments + dogfood + Finance UI
- Orchestrator should mark 07-12 complete on ROADMAP and advance STATE

## Self-Check: PASSED

- [x] `tests/integration/test_commercial_e2e.py` exists; §29 test unskipped
- [x] Commits `8954c08`, `53e8873` on HEAD history
- [x] `nyquist_compliant: true` in VALIDATION
- [x] No remaining `M7 Wave 0 stub — unskip in later plan` in tests/
- [x] ROADMAP contains 07-13 (pre-existing)
