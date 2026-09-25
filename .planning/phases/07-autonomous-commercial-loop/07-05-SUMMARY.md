---
phase: 07-autonomous-commercial-loop
plan: 05
subsystem: payments
tags: [tbank, webhook, notification-token, hashlib, smoke, edge]

requires:
  - phase: 07-03
    provides: TBankClient compute_token + domain confirm_payment ledger
  - phase: 07-04
    provides: Gateway payment.* tools + MockTransport CI path
provides:
  - EDGE POST /v1/webhooks/payments/tbank with Notification Token verify
  - Idempotent webhook → confirm_payment → Project paid
  - Dual live UAT smoke scaffolding (AUTONOMOUS + child CLIENT_DELIVERY) behind UPRAVA_PAYMENTS_SMOKE=1
affects:
  - 07-08
  - 07-12
  - commercial delivery payment gate

tech-stack:
  added: []
  patterns:
    - "T-Bank Notification Token = SHA-256 sorted root scalars + Password (hmac.compare_digest)"
    - "Public payment webhook mirrors channels: no Owner Bearer; plain OK ack"
    - "Lan smoke stubs gate on UPRAVA_PAYMENTS_SMOKE=1; CI uses -m 'not lan'"

key-files:
  created: []
  modified:
    - apps/api/routes/webhooks.py
    - integrations/payments/tbank.py
    - integrations/payments/__init__.py
    - tests/integration/test_payments_webhook.py
    - tests/integration/test_gateway_payments.py
    - docs/ops/payments-m7.md

key-decisions:
  - "Confirm statuses CONFIRMED and AUTHORIZED trigger ledger confirm; other statuses ack OK without ledger write"
  - "Password from tbank_password with tbank_webhook_secret fallback for Token verify"
  - "Unknown PaymentId after valid Token still returns OK (stop PSP retries; reconcile later)"
  - "PSP remains T-Bank only — not Tochka"

patterns-established:
  - "verify_notification_token(payload, password) next to compute_token in integrations/payments/tbank.py"
  - "Webhook confirm idempotency key tbank-notify:{PaymentId} + domain psp_payment_id dedupe"

requirements-completed: [SPEC-06, SPEC-12]

duration: 3min
completed: 2026-09-25
---

# Phase 07 Plan 05: T-Bank payment webhook Summary

**EDGE `/v1/webhooks/payments/tbank` verifies Notification Token (SHA-256 + Password), confirms ledger → Project paid, and documents dual AUTONOMOUS / CLIENT_DELIVERY live smoke behind `UPRAVA_PAYMENTS_SMOKE=1`.**

## Performance

- **Duration:** 3 min
- **Started:** 2026-09-25T18:22:00Z
- **Completed:** 2026-09-25T18:25:12Z
- **Tasks:** 2/2
- **Files modified:** 6

## Accomplishments

- Public T-Bank Notification webhook with Token verify (no Owner Bearer) and plain `OK` response
- Unskipped CI webhook tests: valid Token → paid; invalid → 401; PaymentId replay idempotent
- Dual live UAT paths named in ops doc + lan smoke stubs gated on `UPRAVA_PAYMENTS_SMOKE=1`

## Task Commits

Each task was committed atomically:

1. **Task 1: T-Bank payment webhook + Token verify** - `53bf7af` (feat)
2. **Task 2: Dual live payment smoke stubs (AUTONOMOUS path)** - `85b240a` (feat)

**Plan metadata:** (this commit)

## Files Created/Modified

- `apps/api/routes/webhooks.py` — `POST /payments/tbank` → verify Token → `confirm_payment`
- `integrations/payments/tbank.py` — `TBANK_CONFIRM_STATUSES`, `verify_notification_token`
- `integrations/payments/__init__.py` — export verify helpers
- `tests/integration/test_payments_webhook.py` — unskipped Token / reject / dedupe integration tests
- `tests/integration/test_gateway_payments.py` — lan smoke stubs for AUTONOMOUS + CLIENT_DELIVERY
- `docs/ops/payments-m7.md` — EDGE path, Token auth, dual smoke checklist

## Decisions Made

- Confirm on `CONFIRMED` / `AUTHORIZED` only; intermediate statuses return `OK` without ledger write
- Use `hmac.compare_digest` for Token compare (stdlib; constant-time)
- Unknown `PaymentId` after valid Token still acks `OK` so PSP does not retry for 24h

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] `hashlib.compare_digest` does not exist**
- **Found during:** Task 1 (webhook Token verify)
- **Issue:** Used `hashlib.compare_digest`; attribute lives on `hmac`
- **Fix:** Import `hmac` and call `hmac.compare_digest`
- **Files modified:** `integrations/payments/tbank.py`
- **Verification:** `pytest tests/integration/test_payments_webhook.py -q` green
- **Committed in:** `53bf7af` (part of Task 1)

---

**Total deviations:** 1 auto-fixed (Rule 1)
**Impact on plan:** Necessary correctness fix; no scope creep.

## Issues Encountered

None beyond the compare_digest fix above.

## User Setup Required

Owner (when enabling live/sandbox UAT):

- Fill empty `tbank_*` in gitignored `secrets/variant-a/secrets.yml`
- Register Notification URL → EDGE `/v1/webhooks/payments/tbank`
- Dual smoke: `UPRAVA_PAYMENTS_SMOKE=1` for AUTONOMOUS + child CLIENT_DELIVERY (see `docs/ops/payments-m7.md`)

## Known Stubs

| Stub | File | Reason |
|------|------|--------|
| AUTONOMOUS lan smoke body | `tests/integration/test_gateway_payments.py` | Scaffold skips after `require_payments_smoke`; live charge in 07-12 |
| CLIENT_DELIVERY lan smoke body | `tests/integration/test_gateway_payments.py` | Scaffold; may extend in 07-08/07-12 |

Intentional — plan allows stubs; CI non-lan remains green.

## Threat Flags

None beyond plan threat model (Token verify + PaymentId dedupe + no Token/Password logging).

## Verification

```text
.venv/bin/pytest tests/integration/test_payments_webhook.py -q  → 3 passed
.venv/bin/pytest tests/integration/test_gateway_payments.py -q -m "not lan"  → 2 passed, 2 deselected
combined -m "not lan" → 5 passed, 2 deselected
```

## Next Steps

- 07-06+ commercial loop plans; live dual smoke charge wiring in 07-12
- Owner: register EDGE Notification URL when sandbox secrets filled

## Self-Check: PASSED

- FOUND: `apps/api/routes/webhooks.py` (`payments/tbank`)
- FOUND: `integrations/payments/tbank.py` (`verify_notification_token`)
- FOUND: `tests/integration/test_payments_webhook.py` (unskipped)
- FOUND: commits `53bf7af`, `85b240a`
