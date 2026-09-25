---
phase: 7
slug: autonomous-commercial-loop
status: draft
nyquist_compliant: false
wave_0_complete: false
created: 2026-09-25
---

# Phase 7 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.
> Extracted from `07-RESEARCH.md` ## Validation Architecture.
> Owner lock (plan-phase): Tochka **sandbox default**; secrets keys empty for Owner fill; continue chain without pauses.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | pytest 9.x + pytest-asyncio (asyncio_mode=auto) |
| **Config file** | `pyproject.toml` `[tool.pytest.ini_options]` |
| **Quick run command** | `pytest tests/unit/test_commercial_aggregate.py tests/unit/test_payments_ledger.py -q` |
| **Full suite command** | `pytest tests/unit tests/integration -q -m "not lan"` |
| **Estimated runtime** | ~90–180 seconds (without lan/smoke) |

---

## Sampling Rate

- **After every task commit:** Run quick unit command for the touched module
- **After every plan wave:** Run `pytest tests/unit tests/integration -q -m "not lan"`
- **Before `/gsd-verify-work`:** Full suite green; opt-in smokes documented
- **Max feedback latency:** 180 seconds

---

## Per-Task Verification Map

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| T-07-W0 | 01 | 0 | SPEC-01..18 stubs | — | N/A | unit stubs | Wave 0 skip-until-impl | ❌ W0 | ⬜ pending |
| T-07-AGG | TBD | TBD | SPEC-13 | T-07-BUDGET | Ratio excludes Owner; numeric | unit | `pytest tests/unit/test_commercial_aggregate.py -q` | ✅ extend | ⬜ pending |
| T-07-PAY | TBD | TBD | SPEC-06/08/16 | T-07-FAKE/REPLAY | JWS+idempotency; kill | unit+int | `pytest tests/integration/test_gateway_payments.py -q` | ❌ W0 | ⬜ pending |
| T-07-GATE | TBD | TBD | SPEC-07 | T-07-TAMPER | AUTONOMOUS deny before paid | unit | `pytest tests/unit/test_payment_delivery_gate.py -q` | ❌ W0 | ⬜ pending |
| T-07-SALES | TBD | TBD | SPEC-09/11/12 | T-07-EXFIL | Gateway-only; outbound kill | unit+int | `pytest tests/unit/test_sales_adapters_registry.py -q` | ❌ W0 | ⬜ pending |
| T-07-STOP | TBD | TBD | SPEC-14/15 | T-07-BUDGET | hard-block + Approval | integration | `pytest tests/integration/test_stop_loss.py -q` | ❌ W0 | ⬜ pending |
| T-07-E2E | TBD | TBD | SPEC-01..05 | — | §29 mocked path | integration | `pytest tests/integration/test_commercial_e2e.py -q` | ❌ W0 | ⬜ pending |
| T-07-UI | TBD | TBD | SPEC-17 | — | finance.* i18n; null→0 | unit | `pytest tests/unit/test_i18n_dictionary.py -q` | ✅ extend | ⬜ pending |
| T-07-DOG | TBD | TBD | SPEC-18 | — | dogfood MR traceable | manual+int | UAT checklist | manual | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*  
*Planner must replace TBD Task/Plan/Wave IDs when writing PLAN.md files.*

---

## Wave 0 Requirements

- [ ] `tests/unit/test_payments_ledger.py` — invoice/confirm/refund idempotency
- [ ] `tests/unit/test_payment_delivery_gate.py` — SPEC-07
- [ ] `tests/unit/test_sales_adapters_registry.py` — SPEC-09
- [ ] `tests/unit/test_payment_refund.py` — SPEC-16
- [ ] `tests/integration/test_payments_webhook.py` — JWS verify + dedupe
- [ ] `tests/integration/test_gateway_payments.py` — tools + disable_payments
- [ ] `tests/integration/test_gateway_sales.py` — §16 adapters + outbound kill
- [ ] `tests/integration/test_commercial_e2e.py` — §29 happy path (mocked LLM/PSP)
- [ ] `tests/integration/test_commercial_research_debate.py` — SPEC-02
- [ ] `tests/integration/test_commercial_sponsored.py` — SPEC-03
- [ ] `tests/integration/test_autonomous_child_delivery.py` — SPEC-04
- [ ] `tests/integration/test_stop_loss.py` / `test_proposals.py` — SPEC-14/15
- [ ] `httpx.MockTransport` fixtures for Tochka + Avito
- [ ] pytest marker `lan` + env `UPRAVA_PAYMENTS_SMOKE=1`
- [ ] `PyJWT[crypto]` in pyproject / .venv
- [ ] Extend `test_commercial_aggregate.py`, `test_hard_kill.py`, Rego, `test_i18n_dictionary.py` for finance.*

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Live Tochka payment (sandbox then Owner live) | SPEC-06 | Real money / PSP | Fill `tochka_*` secrets; `UPRAVA_PAYMENTS_SMOKE=1`; small amount; confirm Core paid |
| Live outbound TG+VK from commercial | SPEC-10 | Messenger DC | Enable channel kills off; run commercial outbound; confirm receipt |
| Outbound kill UAT | SPEC-11 | Live side effect | Flip `disable_outbound_network`; assert no send |
| Payments kill UAT | SPEC-08 | Live side effect | Flip `disable_payments`; assert deny |
| Dogfood Owner-accepted MR in uprava | SPEC-18 | Human gate | Commercial/coding loop → MR → Owner Approve |
| Finance UI visual | SPEC-17 / UI-SPEC | Human | Open `/ui/finance.html`; metrics numbers; threshold save; deep-link Approvals |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 180s
- [ ] `nyquist_compliant: true` set in frontmatter after unskip+green

**Approval:** pending

---

## Owner / ops locks (plan-phase 2026-09-25)

- Tochka **sandbox** default for CI/dev; live UAT later on Owner contour
- Empty `tochka_*` keys in gitignored `secrets/variant-a/secrets.yml` — Owner fills
- Ops doc: `docs/ops/payments-m7.md`
