---
phase: 07-autonomous-commercial-loop
plan: 01
subsystem: testing
tags: [nyquist, wave-0, pytest, payments, tbank, commercial, mocktransport]

requires:
  - phase: 06-channels-shop-intake-m5
    provides: Wave 0 stub pattern + channels MockTransport analog + lan marker
provides:
  - Thirteen skipped pytest modules for SPEC-01..18 commercial/payment behaviors
  - T-Bank + Avito MockTransport fixtures and UPRAVA_PAYMENTS_SMOKE gate in conftest
  - Rego/seed placeholders for disable_payments + payment.* tools
  - 07-VALIDATION.md wave_0_complete with plan map 07-01..07-13
affects: [07-02, 07-03, 07-04, 07-05, 07-06, 07-07, 07-08, 07-09, 07-10, 07-11, 07-12, 07-13]

tech-stack:
  added: []
  patterns:
    - "M7 Wave 0 skip reason lock"
    - "T-Bank Notification Token via hashlib (no mandatory PyJWT)"
    - "MockTbankTransport / MockAvitoTransport in tests/conftest.py"

key-files:
  created:
    - tests/unit/test_payments_ledger.py
    - tests/unit/test_payment_delivery_gate.py
    - tests/unit/test_sales_adapters_registry.py
    - tests/unit/test_payment_refund.py
    - tests/integration/test_payments_webhook.py
    - tests/integration/test_gateway_payments.py
    - tests/integration/test_gateway_sales.py
    - tests/integration/test_commercial_e2e.py
    - tests/integration/test_commercial_research_debate.py
    - tests/integration/test_commercial_sponsored.py
    - tests/integration/test_autonomous_child_delivery.py
    - tests/integration/test_stop_loss.py
    - tests/integration/test_proposals.py
  modified:
    - tests/conftest.py
    - tests/unit/test_hard_kill.py
    - tests/unit/test_commercial_aggregate.py
    - tests/unit/test_i18n_dictionary.py
    - policies/opa/uprava/authz.rego
    - policies/opa/data/gateway_tools.seed.json
    - .planning/phases/07-autonomous-commercial-loop/07-VALIDATION.md

key-decisions:
  - "Locked skip reason: M7 Wave 0 stub — unskip in later plan"
  - "PSP is T-Bank (tbank_*); Notification Token verify via stdlib hashlib — PyJWT optional only for future Business JWT"
  - "Dual live payment UAT stubs use UPRAVA_PAYMENTS_SMOKE=1 + existing lan marker"
  - "disable_payments Rego/seed placeholders only — Core Settings wiring deferred to 07-04"
  - "SPEC-01/SPEC-18 stay open — Wave 0 stubs do not close requirements"
  - "test_commercial_dogfood.py deferred to 07-11; e2e includes dogfood stub case"

patterns-established:
  - "Wave 0 commercial stubs: _SKIP decorator + assert False unskip hint naming target plan"
  - "Shared MockTbankTransport/MockAvitoTransport + require_payments_smoke() in conftest"
  - "Per-Task Verification Map File Exists ✅ W0 until later plans unskip"

requirements-completed: []  # Wave 0 stubs only; SPEC-01 / SPEC-18 stay open until impl plans green

duration: 5min
completed: 2026-09-25
---

# Phase 7 Plan 01: Wave 0 Nyquist stubs Summary

**Thirteen skipped commercial/payment pytest modules with locked `M7 Wave 0 stub — unskip in later plan`, T-Bank/Avito MockTransport fixtures, disable_payments Rego placeholders, and VALIDATION map through 07-13 — no production commercial code.**

## Performance

- **Duration:** 5 min
- **Started:** 2026-09-25T18:01:34Z
- **Completed:** 2026-09-25T18:06:26Z
- **Tasks:** 3/3
- **Files modified:** 20

## Accomplishments

- Created 13 Wave 0 stub modules covering ledger, delivery gate, sales registry, refund, webhook Token, gateway payments/sales kills, commercial e2e/research/sponsored/child delivery, stop-loss, proposals
- Added shared T-Bank + Avito `httpx.MockTransport` fixtures and `UPRAVA_PAYMENTS_SMOKE` helper; extended hard_kill / aggregate / i18n with M7 skips; Rego `payment_tools` + seed placeholders for `disable_payments`
- Marked `wave_0_complete: true` while keeping `nyquist_compliant: false` until final unskip

## Task Commits

Each task was committed atomically:

1. **Task 1: Wave 0 stub modules + PyJWT dep** - `028519a` (test)
2. **Task 2: MockTransport fixtures, lan smoke, hard_kill/Rego, aggregate/i18n stubs** - `b954c3a` (test)
3. **Task 3: VALIDATION wave_0_complete + plan map 01..13** - `848165d` (docs)

**Plan metadata:** (this SUMMARY commit)

## Files Created/Modified

- `tests/unit/test_payments_ledger.py` — invoice/confirm/refund idempotency stubs
- `tests/unit/test_payment_delivery_gate.py` — AUTONOMOUS deny-before-paid stubs
- `tests/unit/test_sales_adapters_registry.py` — §16 registry stubs
- `tests/unit/test_payment_refund.py` — refund authority stubs
- `tests/integration/test_payments_webhook.py` — T-Bank Token verify + dedupe stubs
- `tests/integration/test_gateway_payments.py` — payment tools + kill + dual lan smoke stubs
- `tests/integration/test_gateway_sales.py` — outbound kill stubs
- `tests/integration/test_commercial_e2e.py` — §29 mocked + dogfood stub
- `tests/integration/test_commercial_research_debate.py` — research/debate stubs
- `tests/integration/test_commercial_sponsored.py` — skip_opportunity stubs
- `tests/integration/test_autonomous_child_delivery.py` — child CLIENT_DELIVERY stubs
- `tests/integration/test_stop_loss.py` / `test_proposals.py` — SPEC-14/15 stubs
- `tests/conftest.py` — MockTbankTransport, MockAvitoTransport, require_payments_smoke
- `tests/unit/test_hard_kill.py` — disable_payments skipped extend stubs
- `tests/unit/test_commercial_aggregate.py` — ratio/threshold skipped extend stubs
- `tests/unit/test_i18n_dictionary.py` — finance.* skipped extend stubs
- `policies/opa/uprava/authz.rego` — payment_tools + disable_payments killed placeholder
- `policies/opa/data/gateway_tools.seed.json` — payment.*/sales/proposal seed placeholders
- `.planning/phases/07-autonomous-commercial-loop/07-VALIDATION.md` — wave_0_complete + map 07-01..07-13

## Decisions Made

- Skip reason locked exactly: `M7 Wave 0 stub — unskip in later plan`
- No mandatory PyJWT in pyproject — docs/ops/payments-m7.md and RESEARCH already document hashlib Token verify
- Dual smoke stubs land early in `test_gateway_payments.py` (still skipped until 07-12)
- Dogfood dedicated module deferred to 07-11; e2e carries a dogfood stub case for Wave 0 coverage

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical functionality] Import pytest in i18n extend stubs**
- **Found during:** Task 2 verification
- **Issue:** `test_i18n_dictionary.py` lacked `import pytest` after adding `_M7_SKIP`
- **Fix:** Added `import pytest`
- **Files modified:** `tests/unit/test_i18n_dictionary.py`
- **Committed in:** `b954c3a`

**2. [Rule 2 - Missing critical functionality] Rego payment_tools set instead of startswith**
- **Found during:** Task 2
- **Issue:** `startswith()` would diverge from existing set-based kill patterns
- **Fix:** Added `payment_tools` set + membership check; mirrored tools into `gateway_domain_tools` and seed JSON
- **Files modified:** `policies/opa/uprava/authz.rego`, `policies/opa/data/gateway_tools.seed.json`
- **Committed in:** `b954c3a`

---

**Total deviations:** 2 auto-fixed (Rule 2 × 2)
**Impact on plan:** Necessary for collect-green and Rego consistency; no scope creep.

## Issues Encountered

- Postgres was down for aggregate DB tests during first Task 2 verify; started via `compose.dev.yml` — tests then green.

## User Setup Required

None for Wave 0. Live UAT later: fill `tbank_*` in gitignored secrets; set `UPRAVA_PAYMENTS_SMOKE=1` (see `docs/ops/payments-m7.md`).

## Known Stubs

All Wave 0 test bodies intentionally `assert False` behind `@pytest.mark.skip(reason="M7 Wave 0 stub — unskip in later plan")`. No production commercial modules yet — by design.

## Next Phase Readiness

- Ready for 07-02 schema/SOPS/settings (`tbank_*`, `disable_payments`)
- Unskip targets mapped in VALIDATION for 07-03..07-13
- STATE.md / ROADMAP.md left for orchestrator wave close-out

## Self-Check: PASSED

- FOUND: stub modules, conftest fixtures, 07-VALIDATION.md
- FOUND commits: `028519a`, `b954c3a`, `848165d`
- Skip reason count ≥ 13; no Tochka references in new payment stubs; T-Bank fixtures present
