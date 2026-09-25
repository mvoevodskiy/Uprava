---
status: partial
phase: 07-autonomous-commercial-loop
source: [07-VERIFICATION.md]
started: 2026-09-25T20:10:00Z
updated: 2026-09-25T20:10:00Z
---

# Phase 7 — Human UAT

## Current Test

[awaiting human testing]

## Tests

### 1. Live T-Bank payment on AUTONOMOUS path
expected: Малая живая оплата → ledger/Project paid; smoke `test_gateway_payments_smoke_autonomous_lan` зелёный
result: [pending]
notes: Opt-in `UPRAVA_PAYMENTS_SMOKE=1` + заполненные `tbank_*` в secrets (SPEC-06). См. `docs/ops/payments-m7.md`.

### 2. Live T-Bank payment on child CLIENT_DELIVERY (autonomous_pipeline)
expected: Отдельная живая оплата на child Project → paid; smoke `test_gateway_payments_smoke_child_client_delivery_lan` зелёный
result: [pending]
notes: Dual live payment UAT — Owner contour only (SPEC-06 / D-30).

### 3. DISABLE_PAYMENTS kill UAT
expected: С рубильником оплата deny+audit; без — smoke path работает
result: [pending]

### 4. Live commercial outbound TG + VK
expected: ≥1 исходящее из commercial loop на TG и на VK принято в чате
result: [pending]

### 5. DISABLE_OUTBOUND kill UAT
expected: `disable_outbound_network` → нет реальной отправки; выключен → outbound из предыдущего теста возможен
result: [pending]

### 6. Finance UI visual §15.1
expected: `/ui/finance.html` под Owner token: все метрики числами, threshold save, stop-loss, deep-link Approvals; без token — gate
result: [pending]

### 7. Dogfood Owner-accepted MR in uprava repo
expected: Заполнена acceptance table в `docs/ops/dogfood-m7.md` (MR id, Initiative, Task, Approval); auto-merge=no
result: [pending]

## Summary

total: 7
passed: 0
issues: 0
pending: 7
skipped: 0
blocked: 0

## How to run

1. Заполнить `secrets/variant-a/secrets.yml` (`tbank_*` / TerminalKey+Password) — sandbox T-Bank.
2. Deploy / local core с Alembic `0007` head; Owner Bearer.
3. Payments smoke: `UPRAVA_PAYMENTS_SMOKE=1 .venv/bin/pytest tests/integration/test_gateway_payments.py -q -m lan`
4. Finance: открыть `/ui/finance.html` с Owner token.
5. Dogfood: `docs/ops/dogfood-m7.md` — live MR + Owner Approval; заполнить таблицу.
6. Отчёт: `Принял` / issues → `/gsd-verify-work 7` или обновить `result:` в этом файле.

## Gaps
