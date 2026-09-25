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
> Extracted from `07-RESEARCH.md` § Validation Architecture. Owner locks (plan-phase): Tochka **sandbox default** for CI/dev; live money UAT later; secrets keys empty in gitignored `secrets.yml`.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | pytest 9.1.1 + pytest-asyncio (asyncio_mode=auto) |
| **Config file** | `pyproject.toml` `[tool.pytest.ini_options]` |
| **Quick run command** | `pytest tests/unit/test_commercial_aggregate.py tests/unit/test_payments_ledger.py -q` |
| **Full suite command** | `pytest tests/unit tests/integration -q -m "not lan"` |
| **Estimated runtime** | ~90–180s without lan/smoke |

---

## Sampling Rate

- **After every task commit:** Run quick unit command for touched module
- **After every plan wave:** Run `pytest tests/unit tests/integration -q -m "not lan"`
- **Before `/gsd-verify-work`:** Full suite must be green; opt-in smokes documented
- **Max feedback latency:** 180 seconds (full non-lan)

---

## Per-Task Verification Map

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|----------------|-----------------|-----------|-------------------|-------------|--------|
| 07-W0-* | 01 | 0 | SPEC-01..18 stubs | — | N/A | unit stubs | Wave 0 files below | ❌ W0 | ⬜ pending |
| T-agg | TBD | TBD | SPEC-13 | T-07-ratio | Owner costs excluded from kill Ratio | unit | `pytest tests/unit/test_commercial_aggregate.py -q` | ✅ extend | ⬜ pending |
| T-pay-ledger | TBD | TBD | SPEC-06/16 | T-07-replay | idempotent confirm/refund | unit | `pytest tests/unit/test_payments_ledger.py -q` | ❌ W0 | ⬜ pending |
| T-pay-gate | TBD | TBD | SPEC-07 | T-07-delivery | AUTONOMOUS before paid → deny | unit | `pytest tests/unit/test_payment_delivery_gate.py -q` | ❌ W0 | ⬜ pending |
| T-pay-gw | TBD | TBD | SPEC-06/08/12 | T-07-kill-pay | disable_payments blocks; Gateway-only | integration | `pytest tests/integration/test_gateway_payments.py -q` | ❌ W0 | ⬜ pending |
| T-pay-wh | TBD | TBD | SPEC-06 | T-07-spoof | JWS verify + dedupe | integration | `pytest tests/integration/test_payments_webhook.py -q` | ❌ W0 | ⬜ pending |
| T-sales | TBD | TBD | SPEC-09/11/12 | T-07-outbound | adapters registry + outbound kill | unit+int | `pytest tests/unit/test_sales_adapters_registry.py tests/integration/test_gateway_sales.py -q` | ❌ W0 | ⬜ pending |
| T-e2e | TBD | TBD | SPEC-01/02/03 | — | mocked §29 + sponsored | integration | `pytest tests/integration/test_commercial_e2e.py tests/integration/test_commercial_research_debate.py tests/integration/test_commercial_sponsored.py -q` | ❌ W0 | ⬜ pending |
| T-child | TBD | TBD | SPEC-04 | — | autonomous_pipeline child; wizard reject | integration | `pytest tests/integration/test_autonomous_child_delivery.py -q`; wizard `-k autonomous` | ❌/✅ | ⬜ pending |
| T-stop | TBD | TBD | SPEC-14/15 | T-07-runaway | breach proposal; scale deny | integration | `pytest tests/integration/test_stop_loss.py tests/integration/test_proposals.py -q` | ❌ W0 | ⬜ pending |
| T-i18n | TBD | TBD | SPEC-17 | — | finance.* keys; 0 display | unit | `pytest tests/unit/test_i18n_dictionary.py -q` | ✅ extend | ⬜ pending |
| T-dogfood | TBD | TBD | SPEC-18 | T-07-merge | Owner Approval merge | manual+int | UAT checklist | manual | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*  
*Planner fills exact Task ID / Plan / Wave columns when PLAN.md waves are written.*

---

## Wave 0 Requirements

- [ ] `tests/unit/test_payments_ledger.py` — invoice/confirm/refund idempotency
- [ ] `tests/unit/test_payment_delivery_gate.py` — SPEC-07
- [ ] `tests/unit/test_sales_adapters_registry.py` — SPEC-09 non-empty clients
- [ ] `tests/unit/test_payment_refund.py` — SPEC-16
- [ ] `tests/integration/test_payments_webhook.py` — JWS verify + dedupe
- [ ] `tests/integration/test_gateway_payments.py` — tools + disable_payments
- [ ] `tests/integration/test_gateway_sales.py` — §16 tools + outbound kill
- [ ] `tests/integration/test_commercial_e2e.py` — §29 happy path (mocked LLM/PSP)
- [ ] `tests/integration/test_commercial_research_debate.py` — SPEC-02
- [ ] `tests/integration/test_commercial_sponsored.py` — SPEC-03
- [ ] `tests/integration/test_autonomous_child_delivery.py` — SPEC-04
- [ ] `tests/integration/test_stop_loss.py` / `test_proposals.py` — SPEC-14/15
- [ ] `httpx.MockTransport` fixtures for Tochka + Avito
- [ ] pytest marker `lan` + env `UPRAVA_PAYMENTS_SMOKE=1`
- [ ] Install `PyJWT[crypto]` in pyproject / `.venv`
- [ ] Extend `tests/unit/test_commercial_aggregate.py` for ratio/revenue/breach
- [ ] Extend `tests/unit/test_hard_kill.py` + Rego for `disable_payments`
- [ ] Extend `tests/unit/test_i18n_dictionary.py` for `finance.*` / `nav.finance`

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Live Tochka payment (small amount) on AUTONOMOUS + child CLIENT_DELIVERY | SPEC-06 | Real money / Owner contour; sandbox default in CI | Owner: set secrets, flip sandbox false for UAT only; `UPRAVA_PAYMENTS_SMOKE=1`; confirm Core paid status |
| Live outbound kill UAT (TG+VK) | SPEC-10/11 | Messenger LAN | Enable kills; assert no send; disable; commercial outbound ok |
| Dogfood MR accepted in uprava repo | SPEC-18 | Human Approval + forge | Trace Initiative→Task→MR→Owner Approve |
| Finance page visual UAT | SPEC-17 / UI-SPEC | Browser | Open `/ui/finance.html`; metrics numeric; deep-link Approvals |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 180s
- [ ] `nyquist_compliant: true` set in frontmatter after Wave 0 green + phase suite

**Approval:** pending
