---
phase: 07-autonomous-commercial-loop
verified: 2026-09-25T19:52:00Z
status: human_needed
score: 18/18 must-haves verified
overrides_applied: 0
human_verification:
  - test: "Live T-Bank payment on AUTONOMOUS path"
    expected: "Малая живая оплата → ledger/Project paid; smoke test_gateway_payments_smoke_autonomous_lan зелёный"
    why_human: "Реальные деньги / PSP; opt-in UPRAVA_PAYMENTS_SMOKE=1 + заполненные tbank_* (SPEC-06)"
  - test: "Live T-Bank payment on child CLIENT_DELIVERY (autonomous_pipeline)"
    expected: "Отдельная живая оплата на child Project → paid; smoke test_gateway_payments_smoke_child_client_delivery_lan зелёный"
    why_human: "Dual live payment UAT — Owner contour only (SPEC-06 / D-30)"
  - test: "DISABLE_PAYMENTS kill UAT"
    expected: "С рубильником оплата deny+audit; без — smoke path работает"
    why_human: "Live side effect на боевом контуре (SPEC-08)"
  - test: "Live commercial outbound TG + VK"
    expected: "≥1 исходящее из commercial loop на TG и на VK принято в чате"
    why_human: "Messenger DC / bot tokens; CI покрывает только mock (SPEC-10)"
  - test: "DISABLE_OUTBOUND kill UAT"
    expected: "disable_outbound_network → нет реальной отправки; выключен → outbound из предыдущего теста возможен"
    why_human: "Live side effect (SPEC-11)"
  - test: "Finance UI visual §15.1"
    expected: "/ui/finance.html под Owner token: все метрики числами, threshold save, stop-loss, deep-link Approvals; без token — gate"
    why_human: "Browser UX / visual (SPEC-17 / UI-SPEC)"
  - test: "Dogfood Owner-accepted MR in uprava repo"
    expected: "Заполнена acceptance table в docs/ops/dogfood-m7.md (MR id, Initiative, Task, Approval); auto-merge=no"
    why_human: "Human gate SPEC-18; CI mock path ≠ Owner-accepted artifact"
---

# Phase 7: Autonomous commercial loop — Verification Report

**Phase Goal:** Opportunity → sales → DELIVERY via same coding kernel; AI Cost Ratio & stop-loss on commercial portfolio only.  
*(Full Bootstrap §29 + OWNER_SPONSORED + child CLIENT_DELIVERY + Finance + dogfood — per `07-SPEC.md` / CONTEXT; PSP = **T-Bank**, not Tochka.)*

**Verified:** 2026-09-25T19:52:00Z  
**Status:** human_needed  
**Re-verification:** No — initial verification

ROADMAP `success_criteria` для Phase 7 пуст — must-haves = **18 locked SPEC requirements** + CONTEXT locks (D-08 T-Bank, Gateway-only, default threshold 2500 bps). SUMMARY claims не принимались как evidence.

## Goal Achievement

### Observable Truths

| # | Truth | Status | Evidence |
| --- | ------- | ---------- | -------------- |
| 1 | E2E AUTONOMOUS_COMMERCIAL §29 path (opportunity→…→economics→proposal) runnable | ✓ VERIFIED | `orchestration/langgraph/commercial/orchestrator.py` nodes: opportunity→cheap_filter→research→debate→ceo_proposal→approval_gate→investment→validation→build→sales→payment→delivery_handoff→economics→scale_review; `runtime.start` dispatches `run_commercial_orchestrator`; `tests/integration/test_commercial_e2e.py` green |
| 2 | Research → debate → CEO proposal → Owner Approval before investment | ✓ VERIFIED | `research.py` 3 distinct TaskRun ids + synthesis; `debate.py` Advocate/Critic/CFO/CTO; `_build_ceo_proposal` schema `uprava.ceo_proposal.v1` + hash; `investment.deny_investment_without_approval`; `test_commercial_research_debate.py` |
| 3 | OWNER_SPONSORED_COMMERCIAL same orchestrator, `skip_opportunity` | ✓ VERIFIED | Runtime sets `skip_opportunity` for sponsored; graph `skip_opportunity`→research; seed profile `OWNER_SPONSORED_COMMERCIAL`; `test_commercial_sponsored.py` |
| 4 | Child CLIENT_DELIVERY `client_source=autonomous_pipeline` + wizard still rejects manual | ✓ VERIFIED | `create_autonomous_pipeline_child` + `allow_autonomous_pipeline`; wizard/unit reject preserved (`test_channel_wizard.py`); `test_autonomous_child_delivery.py` |
| 5 | Commercial DELIVERY via shared coding kernel (`run_client_delivery`) | ✓ VERIFIED | Orchestrator imports `run_client_delivery`; delivery_handoff sets `shared_kernel`; no second coding stack |
| 6 | Payment gateway T-Bank + ledger SoT (create/confirm/refund tools + webhook) | ✓ VERIFIED | `integrations/payments/tbank.py` Init/Token; `domain/payments/service.py`; Gateway `payment.*` in `_LIVE_EXECUTORS`; `POST /v1/webhooks/payments/tbank`; **no Tochka** in product code; live money → human |
| 7 | AUTONOMOUS / autonomous_pipeline DELIVERY deny until paid; SPONSORED may unpaid | ✓ VERIFIED | `delivery_gate.py` + wiring in `domain/tools/executors/coding.py`; `test_payment_delivery_gate.py` |
| 8 | Kill `disable_payments` fail-closed | ✓ VERIFIED | Settings default true; OPA `authz.rego`; PolicyService kill_flags; `test_gateway_payments.py` (CI); live kill UAT → human |
| 9 | Sales channels §16: TG/VK/Avito/web/marketplace/social with real httpx clients + Gateway tools | ✓ VERIFIED | Adapters under `integrations/channels/`; tools `avito.send`/`web.publish`/`marketplace.send`/`social.send` (+ telegram/vk); `test_sales_adapters_registry.py` |
| 10 | Outbound CI/mock for non-TG/VK; live TG+VK commercial outbound required for UAT | ✓ VERIFIED (CI) | Gateway sales tests + MockTransport; live TG+VK → human (SPEC-10) |
| 11 | Kill `disable_outbound_network` blocks commercial sends | ✓ VERIFIED (CI) | Rego + `test_gateway_sales.py`; live UAT → human |
| 12 | Payments & outbound only via Tool Gateway + OPA (idempotency on payment.*) | ✓ VERIFIED | Executors in registry; `_require_idempotency_key` in payments executor; Agent path = gateway/execute |
| 13 | AI Cost Ratio numeric + `threshold_bps` default 2500; Owner-directed excluded | ✓ VERIFIED | `commercial_ai_cost_aggregate` returns ratio/revenue_minor/threshold_bps/breach + §15.1 bag; Settings default 2500; `COMMERCIAL_TYPES` filter; Finance disclaimer i18n |
| 14 | Stop-loss: breach → hard-block + pause Proposal/Approval; scale Approval-gated | ✓ VERIFIED | `domain/economics/stop_loss.py` + lifespan tick in `main.py`; `commercial_external_spend_blocked` + OPA; `test_stop_loss.py` |
| 15 | Proposals scale / pivot / close runnable | ✓ VERIFIED | `ProposalType` + `domain/proposals/service.py` create/execute Approval-gated; `proposal.*` executors; `test_proposals.py` |
| 16 | Refund ledger-only (no mandatory PSP refund) | ✓ VERIFIED | `ledger_refund` + authority limit; `payment.ledger.refund`; `test_payment_refund.py` |
| 17 | Finance UI §15.1 numbers via gatewayExecute; 0 not n/a; stop-loss + Approvals deep-link | ✓ VERIFIED (code) | `finance.html`/`finance.js` METRICS inventory; null→0 formatters; token-gate; `proposal.list`→`approvals.html?id=`; visual → human |
| 18 | Dogfood runnable path (commercial→coding→MR→Owner Approval); 999.2 absorbed | ✓ VERIFIED (CI path) | `dogfood.py` + `test_commercial_dogfood.py`; `docs/ops/dogfood-m7.md`; ROADMAP 999.2 closed; **Owner-accepted MR table blank** → human |

**Score:** 18/18 truths verified at implementation/CI level. Live money / live outbound / live dogfood MR / Finance visual remain Owner UAT → overall `human_needed`.

### Required Artifacts

| Artifact | Expected | Status | Details |
| -------- | ----------- | ------ | ------- |
| `storage/migrations/versions/0007_commercial_loop.py` | payments/ledger/proposals + settings | ✓ VERIFIED | 322 lines |
| `integrations/payments/tbank.py` | T-Bank httpx Init/Token | ✓ VERIFIED | sandbox hosts; no Tochka |
| `domain/payments/service.py` | create/confirm/ledger_refund | ✓ VERIFIED | 385 lines |
| `domain/tools/executors/payments.py` | payment.* live | ✓ VERIFIED | in `_LIVE_EXECUTORS` |
| `apps/api/routes/webhooks.py` | `/payments/tbank` | ✓ VERIFIED | Token verify → confirm |
| `integrations/channels/{avito,web,marketplace,social}.py` | §16 httpx | ✓ VERIFIED | real clients, not empty stubs |
| `orchestration/langgraph/commercial/orchestrator.py` | §29 graph | ✓ VERIFIED | 632 lines, full stage chain |
| `orchestration/langgraph/commercial/{research,debate,sales,delivery_gate,dogfood}.py` | substages | ✓ VERIFIED | wired |
| `domain/economics/stop_loss.py` | evaluate + tick | ✓ VERIFIED | lifespan wired |
| `domain/proposals/service.py` + `executors/proposals.py` | scale\|pivot\|close | ✓ VERIFIED | |
| `apps/web/finance.html` + `js/finance.js` | Finance UI | ✓ VERIFIED | Gateway-only |
| `docs/ops/payments-m7.md` + `dogfood-m7.md` | ops + UAT checklists | ✓ VERIFIED | dogfood acceptance values empty |
| `07-VALIDATION.md` | nyquist_compliant true | ✓ VERIFIED | frontmatter true; claims 225 passed / 6 deselected |

### Key Link Verification

| From | To | Via | Status | Details |
| ---- | --- | --- | ------ | ------- |
| `orchestration/runtime/service.py` | `run_commercial_orchestrator` | AUTONOMOUS / SPONSORED dispatch | ✓ WIRED | |
| Commercial graph | Approval interrupt | `approval_gate` before investment | ✓ WIRED | |
| `delivery_gate` | `coding` executors | `evaluate_delivery_gate_for_task` | ✓ WIRED | |
| Orchestrator | `run_client_delivery` | child / delivery handoff | ✓ WIRED | |
| `domain/payments/service` | `integrations/payments/tbank` | Init on create_invoice | ✓ WIRED | |
| Webhook tbank | `confirm_payment` | Token verify | ✓ WIRED | |
| Registry | payment.*/proposal.*/§16 send | `_LIVE_EXECUTORS` | ✓ WIRED | |
| `main.py` lifespan | `start_stop_loss_tick_task` | D-20 | ✓ WIRED | |
| `finance.js` | `economics.commercial_ai_cost.get` / `proposal.*` | `gatewayExecute` | ✓ WIRED | |
| OPA | `disable_payments` / outbound / commercial_external_spend_blocked | kill_flags | ✓ WIRED | |

### Data-Flow Trace (Level 4)

| Artifact | Data Variable | Source | Produces Real Data | Status |
| -------- | ------------- | ------ | ------------------ | ------ |
| Finance metrics | aggregate bag | Gateway `economics.commercial_ai_cost.get` → `commercial_ai_cost_aggregate` | DB costs + ledger revenue | ✓ FLOWING |
| Payment paid status | Project / ledger | webhook confirm / payment.confirm | DB rows | ✓ FLOWING |
| CEO proposal | structured JSON + hash | graph node → Approval payload | Real payload keys | ✓ FLOWING |
| Stop-loss | breach / hard-block | aggregate + tick → Proposal | Settings + Approval | ✓ FLOWING |
| Dogfood MR (CI) | mr_iid + Approval | mocked GitLab path | Mock fixtures | ✓ FLOWING (CI) |
| Dogfood MR (live) | acceptance table | Owner UAT | Blank in ops doc | ⚠️ PENDING HUMAN |

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
| -------- | ------- | ------ | ------ |
| Phase 7 core unit+integration (−lan) | `pytest … test_payments_* test_commercial_* test_stop_loss test_proposals test_gateway_payments/sales … -m "not lan"` | **39 passed**, 2 deselected | ✓ PASS |
| Wave 0 stubs gone | rg `M7 Wave 0 stub` / skip in commercial tests | no matches | ✓ PASS |
| Tochka absent / T-Bank present | rg tochka vs tbank in product paths | T-Bank only | ✓ PASS |

### Probe Execution

| Probe | Command | Result | Status |
| ----- | ------- | ------ | ------ |
| — | — | Phase has no `scripts/*/tests/probe-*.sh` | SKIPPED |

### Requirements Coverage

| Requirement | Source Plan | Description | Status | Evidence |
| ----------- | ---------- | ----------- | ------ | -------- |
| SPEC-01 | 07-07, 07-12 | §29 E2E orchestrator | ✓ SATISFIED | orchestrator + e2e test |
| SPEC-02 | 07-07 | research/debate/CEO/Approval | ✓ SATISFIED | research/debate/investment |
| SPEC-03 | 07-07 | OWNER_SPONSORED | ✓ SATISFIED | skip_opportunity |
| SPEC-04 | 07-08 | child autonomous_pipeline | ✓ SATISFIED | create_autonomous_pipeline_child |
| SPEC-05 | 07-08 | shared coding kernel | ✓ SATISFIED | run_client_delivery |
| SPEC-06 | 07-03..05 | T-Bank payments + dual live UAT | ✓ SATISFIED (impl) / ? HUMAN (live) | adapter+webhook; smokes lan |
| SPEC-07 | 07-08 | payment→DELIVERY gate | ✓ SATISFIED | delivery_gate |
| SPEC-08 | 07-04 | disable_payments | ✓ SATISFIED (CI) / ? HUMAN (live) | OPA+tests |
| SPEC-09 | 07-06 | §16 adapters | ✓ SATISFIED | 6 channels |
| SPEC-10 | 07-06 | live TG+VK outbound UAT | ✓ SATISFIED (CI mock) / ? HUMAN | |
| SPEC-11 | 07-06 | outbound kill | ✓ SATISFIED (CI) / ? HUMAN | |
| SPEC-12 | 07-04/06 | Gateway-only | ✓ SATISFIED | registry |
| SPEC-13 | 07-09 | Ratio + threshold 25% | ✓ SATISFIED | aggregate+Settings 2500 |
| SPEC-14 | 07-13 | stop-loss | ✓ SATISFIED | stop_loss.py |
| SPEC-15 | 07-13 | scale/pivot/close | ✓ SATISFIED | proposals |
| SPEC-16 | 07-03 | ledger refund | ✓ SATISFIED | ledger_refund |
| SPEC-17 | 07-10 | Finance UI | ✓ SATISFIED (code) / ? HUMAN (visual) | |
| SPEC-18 | 07-11 | dogfood + 999.2 absorb | ✓ SATISFIED (CI path) / ? HUMAN (Owner MR) | |

No ORPHANED REQUIREMENTS.md IDs beyond SPEC-01..18 for this phase (phase self-contained).

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
| ---- | ---- | ------- | -------- | ------ |
| — | — | No TBD/FIXME/XXX in Phase 7 production modules scanned | — | — |
| `docs/ops/dogfood-m7.md` | acceptance table | Empty recorded values | ⚠️ Warning | Expected until Owner UAT — tracked as human_verification |

### Human Verification Required

### 1. Live T-Bank payment AUTONOMOUS

**Test:** Fill `tbank_*` in secrets; `UPRAVA_PAYMENTS_SMOKE=1`; run lan smoke autonomous.  
**Expected:** Small charge confirms → Project paid in Core.  
**Why human:** Real PSP money (SPEC-06).

### 2. Live T-Bank payment child CLIENT_DELIVERY

**Test:** Same smoke child path.  
**Expected:** Separate paid child Project.  
**Why human:** Dual payment DoD (SPEC-06 / D-30).

### 3. Payments kill UAT

**Test:** Flip `disable_payments`; attempt create_invoice.  
**Expected:** hard_kill deny + audit; with flag off path works.  
**Why human:** Live side effect (SPEC-08).

### 4. Live outbound TG+VK from commercial loop

**Test:** Commercial sales stage with kills off; confirm receipt.  
**Expected:** ≥1 message each channel.  
**Why human:** Messenger DC (SPEC-10).

### 5. Outbound kill UAT

**Test:** Enable `disable_outbound_network`; assert no send.  
**Expected:** Deny, no delivery.  
**Why human:** Live side effect (SPEC-11).

### 6. Finance UI visual

**Test:** Open `/ui/finance.html` with Owner token.  
**Expected:** All §15.1 metrics as numbers; threshold save; stop-loss; Approvals deep-link; gate without token.  
**Why human:** Browser UX (SPEC-17).

### 7. Dogfood Owner-accepted MR

**Test:** Run commercial/coding dogfood on Управа GitLab; Owner Approves merge; fill `docs/ops/dogfood-m7.md` acceptance table.  
**Expected:** Non-blank MR / Initiative / Task / Approval ids; no auto-merge.  
**Why human:** SPEC-18 hard artifact; CI mock insufficient.

### Gaps Summary

Implementation and CI DoD for Bootstrap §29 commercial loop are in place (T-Bank PSP, Gateway payments/outbound, orchestrator, ratio/stop-loss, Finance, dogfood path, 999.2 absorbed). **No automated BLOCKER gaps.** Phase cannot be marked `passed` until Owner completes live payment dual UAT, outbound/kill UAT, Finance visual check, and records dogfood MR acceptance ids.

---

_Verified: 2026-09-25T19:52:00Z_  
_Verifier: Claude (gsd-verifier)_
