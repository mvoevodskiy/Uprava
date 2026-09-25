# Phase 7: Autonomous commercial loop - Pattern Map

**Mapped:** 2026-09-25  
**Files analyzed:** 24 clusters (from RESEARCH recommended structure + CONTEXT D-01..D-32)  
**Analogs found:** 24 / 24  
**Source:** `07-RESEARCH.md` Architecture Patterns + Phase 3–6 code analogs

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match Quality |
|-------------------|------|-----------|----------------|---------------|
| `integrations/payments/tochka.py` | service (HTTP adapter) | request-response | `integrations/adapters/gitlab_ce.py` / `integrations/channels/telegram.py` | exact |
| `domain/payments/` (ledger, confirm, refund) | service | CRUD + event-driven | `domain/initiatives/service.py` cost + `domain/channels/callbacks.py` | role-match |
| `domain/tools/executors/payments.py` | Gateway executor | request-response | `domain/tools/executors/channels.py` / `coding.py` | exact |
| `apps/api/routes/webhooks.py` (+ `/payments/tochka`) | route | request-response | existing channel webhooks in same file | exact |
| `orchestration/langgraph/commercial/orchestrator.py` | runtime graph | event-driven | `orchestration/langgraph/owner_directed.py` + `client_delivery.py` | exact |
| `orchestration/langgraph/commercial/research.py` | runtime | request-response | Runtime Task spawn patterns in `orchestration/runtime/service.py` | role-match |
| `orchestration/langgraph/commercial/debate.py` | runtime | transform | LangGraph nodes in `owner_directed.py` | role-match |
| `orchestration/langgraph/commercial/delivery_gate.py` | utility / gate | request-response | OPA stage gates + payment status check | role-match |
| `integrations/channels/avito.py` (+ web/marketplace/social) | HTTP adapter | request-response | `integrations/channels/telegram.py` | exact |
| `domain/tools/executors/sales.py` (or extend channels) | Gateway executor | request-response | `domain/tools/executors/channels.py` | exact |
| `domain/proposals/service.py` | service | CRUD + Approval | `domain/approvals/service.py` | role-match |
| `domain/economics/stop_loss.py` | service / tick | event-driven | `domain/channels/brief.py` `brief_tick_loop` | exact |
| `domain/initiatives/service.py` (`commercial_ai_cost_aggregate`) | service | query | (self) extend ratio/revenue | exact |
| `domain/initiatives/seed_profiles.py` | seed | config | (self) add AUTONOMOUS + SPONSORED | exact |
| `storage/migrations/versions/0007_commercial_loop.py` | migration | CRUD | `0006_channels_m5.py` | exact |
| `apps/api/settings.py` | config | — | (self) `disable_telegram` + secrets pattern | exact |
| `domain/secrets/store.py` | utility | config | (self) channel URI → Settings | exact |
| `policies/opa/uprava/authz.rego` + seed JSON | authz | request-response | (self) kill_flags + gateway tools | exact |
| `apps/web/finance.html` + `js/finance.js` | UI | request-response | `apps/web/channels.html` + `js/channels.js` | exact |
| `apps/web/js/tool-map.js` + `i18n/ru.json` + nav | UI/config | — | Phase 6 finance/nav extend | exact |
| `tests/unit/test_payments_*.py` | test | — | `tests/unit/test_channel_callbacks.py` | exact |
| `tests/integration/test_gateway_payments.py` | test | — | `tests/integration/test_gateway_channels.py` | exact |
| `tests/integration/test_commercial_e2e.py` | test | — | `tests/integration/test_coding_kernel.py` + runtime m2 | role-match |
| `docs/ops/payments-m7.md` | ops | — | `docs/ops/channels-m5.md` | exact |

## Pattern Assignments

### `integrations/payments/tochka.py` (HTTP adapter)

**Analog:** `integrations/channels/telegram.py` / `integrations/adapters/gitlab_ce.py`

**Copy:** Injectable `httpx.AsyncClient`, `from_settings`, sandbox vs prod base URL from `Settings.tochka_sandbox`, token from Settings (never Agent env). Methods: `create_payment_link(amount_minor, idempotency_key, …)`, `verify_webhook_jws(headers, body)`. Amount: convert `amount_minor/100` to rubles float only at PSP boundary.

---

### `domain/payments/` + Gateway `payment.*` tools

**Analog:** Channel executors + Approval idempotency

**Copy:** Tools `payment.create_invoice` / `payment.confirm` / `payment.ledger.refund` via `domain/tools/executors/payments.py`; register in `registry.py`; OPA seed risk financial; hard kill `disable_payments`. Persist invoice + ledger rows; `payment.confirm` only from trusted webhook path (Owner/system subject), not free Agent invent.

---

### Payment webhook `/v1/webhooks/payments/tochka`

**Analog:** `apps/api/routes/webhooks.py` telegram/vk

**Copy:** No Owner Bearer; verify platform secret/JWS; dedupe `psp_payment_id`; call domain confirm; return 2xx/4xx. EDGE-public like channels.

---

### Commercial LangGraph orchestrator

**Analog:** `orchestration/langgraph/client_delivery.py` thin wrap of `owner_directed`

**Copy:** Package `orchestration/langgraph/commercial/`; register AUTONOMOUS + SPONSORED in runtime dispatch; `skip_opportunity` flag; DELIVERY node → child `CLIENT_DELIVERY` + `run_client_delivery`; never second coding stack.

---

### Research = 3 TaskRuns (D-05)

**Analog:** Runtime create Task/TaskRun via Gateway tools

**Anti-pattern:** Single completion with three personas.

---

### Sales §16 adapters

**Analog:** `integrations/channels/` Protocol + telegram/vk

**Copy:** Extend Protocol; add `avito.py`, `web.py`, `marketplace.py`, `social.py` with real httpx clients; tools `avito.send`, `web.publish`, `marketplace.send`, `social.send`; CI MockTransport; live UAT only TG+VK.

---

### Stop-loss tick

**Analog:** `domain/channels/brief.py` lifespan tick

**Copy:** `evaluate_commercial_stop_loss` on cost/payment write + periodic Core tick; hard-block spends/outbound; create Proposal → Approval (D-20/D-21).

---

### Proposals scale|pivot|close

**Analog:** `domain/approvals/service.py` + Gateway approval tools

**Copy:** New `proposals` table/entity; execute gated by Approval; types include pause/close for stop-loss.

---

### `commercial_ai_cost_aggregate` ratio

**Analog:** self in `domain/initiatives/service.py`

**Copy:** Same entrypoint; add `revenue_minor` from confirmed payments LTD, `ratio`, `threshold_bps` (default 2500), `breach`, full §15.1 bag for Finance; Owner costs excluded from kill Ratio (COST-02).

---

### Finance UI

**Analog:** `apps/web/channels.html` + `js/channels.js` + UI-SPEC Phase 7

**Copy:** `finance.html` / `finance.js`; `gatewayExecute` only; `ru.json` keys; metrics as numbers (null→0); threshold save; deep-link Approvals. Follow `07-UI-SPEC.md`.

---

### Secrets / Settings

**Analog:** `domain/secrets/store.py` channel URIs + `docs/ops/channels-m5.md`

**Copy:** `docs/ops/payments-m7.md` already lists empty `tochka_*` keys; wire Settings + Ansible env; `secret_store://tochka/...` resolver; default `tochka_sandbox=true`, `disable_payments=true`.

---

## Anti-Patterns (do not copy)

- Monolithic single §29 graph without subgraphs
- Ratio from `order_value_minor` for kill
- Agent holding Tochka token
- Real PSP refund as DoD (ledger-only)
- Auto-merge dogfood to main without Owner Approval
- New worker hosts / second coding runtime

## PATTERN MAPPING COMPLETE

`.planning/phases/07-autonomous-commercial-loop/07-PATTERNS.md`
