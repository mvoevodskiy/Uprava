---
phase: 07-autonomous-commercial-loop
plan: 03
subsystem: payments
tags: [tbank, httpx, ledger, mocktransport, idempotency, refund]

requires:
  - phase: 07-autonomous-commercial-loop
    provides: Alembic 0007 payment tables + Settings tbank_* / refund authority (07-02)
  - phase: 07-autonomous-commercial-loop
    provides: Wave 0 stubs + MockTbankTransport fixtures (07-01)
provides:
  - T-Bank Acquiring httpx adapter (Init/GetState, sandbox default, Token SHA-256)
  - Domain payments ledger create_invoice / confirm_payment / ledger_refund
  - Unskipped unit tests for invoice/confirm/refund idempotency + refund authority
affects: [07-04, 07-05, 07-08, 07-09]

tech-stack:
  added: []
  patterns:
    - "T-Bank Init Amount = amount_minor kopecks at PSP boundary only"
    - "Ledger-only refund; Approval when amount > payment_refund_authority_minor"
    - "Injectable httpx.AsyncClient + MockTransport (telegram adapter analog)"

key-files:
  created:
    - integrations/payments/tbank.py
    - integrations/payments/__init__.py
    - domain/payments/__init__.py
    - domain/payments/models.py
    - domain/payments/service.py
  modified:
    - storage/db/models.py
    - tests/unit/test_payments_ledger.py
    - tests/unit/test_payment_refund.py

key-decisions:
  - "PSP is T-Bank (tbank_*); Amount in kopecks equals Core amount_minor for RUB — no /100 at Init"
  - "Token = SHA-256 sorted root scalars + Password; optional tbank_token Bearer unused for Kassa Init"
  - "Refund over authority creates Approval via create_action_request_with_approval (Gateway wire in 07-04)"
  - "ORM PaymentInvoice/PaymentLedgerEntry live in domain/payments/models.py; Project.payment_status on storage model"

patterns-established:
  - "TBankClient.from_settings + injectable client for CI MockTransport"
  - "create_invoice idempotent on idempotency_key; confirm idempotent on key and psp_payment_id"
  - "ledger_refund never calls PSP Cancel/Refund"

requirements-completed: [SPEC-06, SPEC-16]

duration: 5min
completed: 2026-09-25
---

# Phase 7 Plan 03: T-Bank adapter + payments ledger Summary

**T-Bank Acquiring httpx client (sandbox Init → PaymentId/URL) plus domain ledger create/confirm/ledger-only refund with idempotency and refund-authority Approval — Wave 0 unit stubs unskipped and green under MockTransport.**

## Performance

- **Duration:** 5 min
- **Started:** 2026-09-25T18:12:28Z
- **Completed:** 2026-09-25T18:17:38Z
- **Tasks:** 2/2
- **Files modified:** 8

## Accomplishments

- `integrations/payments/tbank.py` — sandbox/prod hosts, `from_settings`, Init/GetState, Token SHA-256
- `domain/payments` — invoice + confirm + ledger_refund; Project `payment_status` updates
- Unskipped `test_payments_ledger` + `test_payment_refund` (5 tests green, no live PSP)

## Task Commits

Each task was committed atomically:

1. **Task 1: T-Bank httpx adapter (sandbox default)** - `8683d63` (feat)
2. **Task 2: Payments domain ledger + unskip unit tests** - `1d3a020` (feat)

**Plan metadata:** docs(07-03) SUMMARY commit on branch tip

## Files Created/Modified

- `integrations/payments/tbank.py` — TBankClient Init/GetState + compute_token
- `integrations/payments/__init__.py` — package export
- `domain/payments/models.py` — PaymentInvoice / PaymentLedgerEntry ORM
- `domain/payments/service.py` — create_invoice / confirm_payment / ledger_refund
- `domain/payments/__init__.py` — public API
- `storage/db/models.py` — Project.payment_status column mapping
- `tests/unit/test_payments_ledger.py` — invoice/confirm/refund idempotency
- `tests/unit/test_payment_refund.py` — authority / Approval path

## Decisions Made

- Amount at Init is kopecks (= `amount_minor` for RUB); PATTERNS “/100” note rejected in favor of RESEARCH/docs/ops/payments-m7.md
- No Tochka code paths; PSP check remains `tbank` only
- Over-authority refund returns `RefundResult(requires_approval=True)` with PENDING Approval; execution after approve left for Gateway plan 07-04

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical functionality] Mapped Project.payment_status on ORM**
- **Found during:** Task 2
- **Issue:** Alembic 0007 added `projects.payment_status` but `storage/db/models.py` Project lacked the column — confirm/refund could not update order SoT
- **Fix:** Added `payment_status` mapped column with default `unpaid`
- **Files modified:** `storage/db/models.py`
- **Committed in:** `1d3a020`

---

**Total deviations:** 1 auto-fixed (Rule 2)
**Impact on plan:** Required for D-10 SoT; no scope creep.

## Issues Encountered

- Local Postgres needed `docker compose -f compose.dev.yml up -d postgres` and `alembic upgrade head` (was on 0006) before unit tests — not a code defect.

## User Setup Required

None for this plan — T-Bank secrets remain Owner-filled in gitignored `secrets.yml` (empty defaults in Settings). Live smoke deferred to later plans (`UPRAVA_PAYMENTS_SMOKE=1`).

## Next Phase Readiness

- Domain + adapter ready for Gateway tools (`payment.create_invoice` / `confirm` / `ledger.refund`) and webhook Token verify in 07-04 / 07-05
- No blockers

## Self-Check: PASSED

- FOUND: `integrations/payments/tbank.py`
- FOUND: `domain/payments/service.py`
- FOUND: `domain/payments/models.py`
- FOUND: commit `8683d63`
- FOUND: commit `1d3a020`
- FOUND: pytest 5 passed (`test_payments_ledger` + `test_payment_refund`)
