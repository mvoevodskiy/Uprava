---
phase: 7
slug: autonomous-commercial-loop
status: complete
nyquist_compliant: true
wave_0_complete: true
created: 2026-09-25
validated: 2026-09-25
---

# Phase 7 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.
> Extracted from `07-RESEARCH.md` ## Validation Architecture.
> Owner lock (plan-phase): T-Bank **sandbox default**; secrets keys empty for Owner fill; continue chain without pauses.
> Plan revision 2026-09-25: map 07-01..07-13 (07-09 Ratio vs 07-13 stop-loss/proposals split).
> Wave 0 complete (07-01); **Nyquist signed (07-12)** — stubs unskipped; full `-m "not lan"` green; dual payment smoke opt-in only.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | pytest 9.x + pytest-asyncio (asyncio_mode=auto) |
| **Config file** | `pyproject.toml` `[tool.pytest.ini_options]` |
| **Quick run command** | `pytest tests/unit/test_commercial_aggregate.py tests/unit/test_payments_ledger.py -q` |
| **Full suite command** | `pytest tests/unit tests/integration -q -m "not lan"` |
| **Estimated runtime** | ~90–180 seconds (without lan/smoke); full suite ~8–9 min |

---

## Sampling Rate

- **After every task commit:** Run quick unit command for the touched module
- **After every plan wave:** Run `pytest tests/unit tests/integration -q -m "not lan"`
- **Before `/gsd-verify-work`:** Full suite green; opt-in smokes documented
- **Max feedback latency:** 180 seconds (targeted); full suite may exceed — acceptable for phase close

---

## Per-Task Verification Map

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| T-07-W0 | 07-01 | 0 | SPEC-01..18 stubs | — | N/A | unit stubs | Wave 0 skip-until-impl | ✅ | ✅ green |
| T-07-SCHEMA | 07-02 | 1 | SPEC-01/03/08/13/16 | T-07-02-EXFIL | empty secrets; sandbox default | migration | alembic/rg settings | ✅ | ✅ green |
| T-07-PAY-DOM | 07-03 | 2 | SPEC-06/16 | T-07-03-REPLAY | ledger idempotency | unit | `pytest tests/unit/test_payments_ledger.py tests/unit/test_payment_refund.py -q` | ✅ | ✅ green |
| T-07-PAY-GW | 07-04 | 3 | SPEC-06/08/12 | T-07-04-ELEV | disable_payments hard_kill | integration | `pytest tests/integration/test_gateway_payments.py -q -m "not lan"` | ✅ | ✅ green |
| T-07-PAY-WH | 07-05 | 4 | SPEC-06/12 | T-07-05-FAKE | Notification Token+dedupe; dual smoke docs | integration | `pytest tests/integration/test_payments_webhook.py -q` | ✅ | ✅ green |
| T-07-SALES | 07-06 | 4 | SPEC-09/10/11/12 | T-07-06-SPAM | Gateway-only; outbound kill | unit+int | `pytest tests/unit/test_sales_adapters_registry.py tests/integration/test_gateway_sales.py -q -m "not lan"` | ✅ | ✅ green |
| T-07-ORCH | 07-07 | 5 | SPEC-01/02/03 | T-07-07-ELEV | Approval before investment | integration | `pytest tests/integration/test_commercial_research_debate.py tests/integration/test_commercial_sponsored.py -q` | ✅ | ✅ green |
| T-07-GATE | 07-08 | 6 | SPEC-04/05/07 | T-07-08-ELEV | AUTONOMOUS deny before paid | unit+int | `pytest tests/unit/test_payment_delivery_gate.py tests/integration/test_autonomous_child_delivery.py -q` | ✅ | ✅ green |
| T-07-AGG | 07-09 | 6 | SPEC-13 | T-07-09-TAMPER | Ratio server-side; economics.get | unit | `pytest tests/unit/test_commercial_aggregate.py -q` | ✅ | ✅ green |
| T-07-UI | 07-10 | 8 | SPEC-17 | T-07-10-SPOOF | finance.* i18n; null→0 | unit | `pytest tests/unit/test_i18n_dictionary.py -q` | ✅ | ✅ green |
| T-07-DOG | 07-11 | 8 | SPEC-18 | T-07-11-ELEV | dogfood MR traceable | integration | `pytest tests/integration/test_commercial_dogfood.py -q` | ✅ | ✅ green |
| T-07-E2E | 07-12 | 9 | SPEC-01/06/18 | T-07-12-DOS | §29 mocked + dual smoke | integration | `pytest tests/integration/test_commercial_e2e.py -q`; suite `-m "not lan"` | ✅ | ✅ green |
| T-07-STOP | 07-13 | 7 | SPEC-14/15 | T-07-13-BUDGET | hard-block + proposal.* | integration | `pytest tests/integration/test_stop_loss.py tests/integration/test_proposals.py -q` | ✅ | ✅ green |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

*07-12 (2026-09-25): zero remaining `M7 Wave 0 stub — unskip in later plan`; optional live payment smoke uses `@pytest.mark.lan` + `UPRAVA_PAYMENTS_SMOKE=1` only.*

---

## Wave 0 Requirements

- [x] `tests/unit/test_payments_ledger.py` — invoice/confirm/refund idempotency
- [x] `tests/unit/test_payment_delivery_gate.py` — SPEC-07
- [x] `tests/unit/test_sales_adapters_registry.py` — SPEC-09
- [x] `tests/unit/test_payment_refund.py` — SPEC-16
- [x] `tests/integration/test_payments_webhook.py` — Notification Token verify + dedupe
- [x] `tests/integration/test_gateway_payments.py` — tools + disable_payments + dual `UPRAVA_PAYMENTS_SMOKE` (collectable; lan opt-in)
- [x] `tests/integration/test_gateway_sales.py` — §16 adapters + outbound kill
- [x] `tests/integration/test_commercial_e2e.py` — §29 happy path (mocked LLM/PSP) **unskipped green**
- [x] `tests/integration/test_commercial_research_debate.py` — SPEC-02
- [x] `tests/integration/test_commercial_sponsored.py` — SPEC-03
- [x] `tests/integration/test_autonomous_child_delivery.py` — SPEC-04
- [x] `tests/integration/test_stop_loss.py` / `test_proposals.py` — SPEC-14/15
- [x] `tests/integration/test_commercial_dogfood.py` — SPEC-18
- [x] `httpx.MockTransport` fixtures for T-Bank + Avito (`tests/conftest.py`)
- [x] pytest marker `lan` + env `UPRAVA_PAYMENTS_SMOKE=1`
- [x] Notification Token verify via hashlib (PyJWT optional — not mandatory in pyproject)
- [x] Extend `test_commercial_aggregate.py`, `test_hard_kill.py`, Rego, `test_i18n_dictionary.py` for finance.*

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Live T-Bank payment AUTONOMOUS | SPEC-06 | Real money / PSP | Fill `tbank_*`; `UPRAVA_PAYMENTS_SMOKE=1`; `pytest … -m lan` → `test_gateway_payments_smoke_autonomous_lan` |
| Live T-Bank payment child CLIENT_DELIVERY | SPEC-06 | Real money / PSP | Same smoke → `test_gateway_payments_smoke_child_client_delivery_lan` |
| Live outbound TG+VK from commercial | SPEC-10 | Messenger DC | Enable channel kills off; run commercial outbound; confirm receipt |
| Outbound kill UAT | SPEC-11 | Live side effect | Flip `disable_outbound_network`; assert no send |
| Payments kill UAT | SPEC-08 | Live side effect | Flip `disable_payments`; assert deny |
| Dogfood Owner-accepted MR in uprava | SPEC-18 | Human gate | Commercial/coding loop → MR → Owner Approve; record ids in dogfood-m7.md |
| Finance UI visual | SPEC-17 / UI-SPEC | Human | Open `/ui/finance.html`; metrics numbers; threshold save; deep-link Approvals |

---

## Validation Sign-Off

- [x] All tasks have `<automated>` verify or Wave 0 dependencies
- [x] Sampling continuity: no 3 consecutive tasks without automated verify
- [x] Wave 0 covers all MISSING references
- [x] No watch-mode flags
- [x] Feedback latency < 180s (targeted commands); full suite ~8–9 min acceptable at phase close
- [x] `nyquist_compliant: true` set in frontmatter after unskip+green

**Approval:** signed 2026-09-25 (plan 07-12) — automated DoD complete; live money/outbound remain Owner opt-in

**Evidence:** `.venv/bin/pytest tests/unit tests/integration -q -m "not lan"` → **225 passed, 6 deselected** (lan smokes)

---

## Owner / ops locks (plan-phase 2026-09-25)

- T-Bank **sandbox** default for CI/dev; live UAT later on Owner contour
- Empty `tbank_*` keys in gitignored `secrets/variant-a/secrets.yml` — Owner fills
- Ops doc: `docs/ops/payments-m7.md`
- Dual live payment UAT required for **AUTONOMOUS** and child **CLIENT_DELIVERY** (opt-in smoke)
