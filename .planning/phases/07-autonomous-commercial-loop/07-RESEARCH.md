# Phase 7: Autonomous commercial loop - Research

**Researched:** 2026-09-25
**Domain:** Commercial LangGraph orchestrator + T-Bank payments + §16 sales adapters + AI Cost Ratio/stop-loss + Finance UI + dogfood
**Confidence:** HIGH (architecture/stack on in-tree patterns); MEDIUM (T-Bank live field shapes / Avito auth scopes — confirm against ReDoc at implement time)

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions
- **D-01:** LangGraph для `AUTONOMOUS_COMMERCIAL` = **оркестратор-graph + подграфы/стадии**; DELIVERY переиспользует shared coding path (`client_delivery` / `owner_directed` thin reuse). Не один монолитный §29 graph и не «только stages без graph».
- **D-02:** `OWNER_SPONSORED_COMMERCIAL` идёт через **тот же commercial orchestrator** с `skip_opportunity=true` (или эквивалент profile flag); не отдельный полный graph и не чистый OWNER_DIRECTED.
- **D-03:** Seed **новых** PipelineProfile codes: `AUTONOMOUS_COMMERCIAL` + `OWNER_SPONSORED_COMMERCIAL` (§15-style JSONB + `stages[]`); не только патч двух существующих профилей.
- **D-04:** Create `AUTONOMOUS_COMMERCIAL` / `OWNER_SPONSORED_COMMERCIAL` → в той же txn **автосоздать linked Project 1:1** (паритет Phase 3 D-15 для CLIENT_DELIVERY). Owner Approval по-прежнему gate на investment.
- **D-05:** «Три model routes» = **три независимых TaskRun / agent roles** → synthesis Task (не три alias в одном completion и не симуляция одним model).
- **D-06:** Debate (Advocate/Critic/CFO/CTO) = **graph-ноды с role system prompts** в рамках commercial TaskRun; не обязательный Agent zoo и не ручной Owner transcript.
- **D-07:** CEO Proposal → Approval с **структурированным JSON schema** (thesis, risks, budget, success/stop, …) + immutable hash payload; не свободный markdown-only и не «только initiative id».
- **D-08:** Живой PSP = **T-Bank API**; секреты через SOPS + `SecretReference`.
- **D-09:** Gateway tools раздельно: **`payment.create_invoice`** / **`payment.confirm`** (webhook-driven) / **`payment.ledger.refund`**; не mega `payment.execute` и не «только ручная ссылка Owner».
- **D-10:** SoT оплаты = **payment/ledger rows** + статус на linked **Project** (order); не поле только на Initiative и не Audit-only.
- **D-11:** Payment webhook = Core FastAPI **`/v1/webhooks/payments/{psp}`** через EDGE (паттерн channels D-02); не отдельный microservice и не polling-as-SoT.
- **D-12:** Отдельный kill **`disable_payments`** (Settings → OPA kill_flags / financial class); не смешивать с `disable_outbound_network`.
- **D-32:** `payment.create_*` и финансовые tools — обязательный Gateway **`idempotency_key`** + PSP idempotency; DB unique на invoice id недостаточен один.
- **D-13:** Новые каналы расширяют **`integrations/channels/` Protocol** + тонкие adapters (avito / web / marketplace / social); не новые стеки вне Protocol и не один `outbound.send` enum-only.
- **D-14:** Стабильные tool ids: **`avito.send`**, **`web.publish`**, **`marketplace.send`**, **`social.send`** (+ существующие `telegram.send` / `vk.send`); OPA per tool.
- **D-15:** «Websites» = **httpx клиент + publish template** (Owner-configured URL/API key via SecretReference); не empty stub и не HTML-only без HTTP client.
- **D-16:** «Social» в v1 = **один generic HTTP social profile** (сети в config), не полный зоопарк FB+IG+X как отдельные обязательные продукты; канал обязан быть в registry с реальным API-клиентом.
- **D-17:** Attributable revenue для Ratio = **сумма confirmed payments (ledger)** по commercial portfolio (life-to-date или явное окно — researcher); `order_value_minor` = план, не факт для kill Ratio.
- **D-18:** Threshold = Settings/DB **`commercial_ai_cost_ratio_threshold_bps`** (default **2500** = 25%); Owner меняет с Finance UI; отсутствие дефолта = fail.
- **D-19:** Расширить **`commercial_ai_cost_aggregate`** (тот же entrypoint): `ratio`, `revenue_minor`, `threshold_bps`, `breach`; не считать Ratio на клиенте; не deprecate без замены HTTP/tests.
- **D-20:** Детект breach на **cost/payment write** и **periodic Core tick** (lifespan/outbox, паттерн brief D-12); не только nightly и не только при открытии Finance.
- **D-21:** При Ratio > threshold или spend > hard budget → **hard-block** новых commercial external/financial spends и outbound + **PENDING Approval** на pause/close; **scale всегда Approval-gated**. Не alert-only.
- **D-22:** Domain **Proposal** entity/таблица с типами scale | pivot | close (+ pause/closure as needed) → Approval gate на execute; не только Initiative.status без Proposal.
- **D-23:** `client_source=autonomous_pipeline` создаёт **только system/Gateway path** из autonomous sales; shop wizard **по-прежнему reject** ручной autonomous_pipeline (Phase 6 D-10 сохраняется).
- **D-24:** DELIVERY клиента = **всегда отдельная `CLIENT_DELIVERY` Initiative**; `parent_initiative_id` best-effort (ставить когда родитель известен); verify не hard-fail без parent_id при верном source.
- **D-25:** Сначала короткий **UI-SPEC** → `/ui/finance.html` + nav + `ru.json` (паттерн Phase 5/6); не блок внутри initiatives.html и не HTML без UI-SPEC.
- **D-26:** Finance читает **только через `gatewayExecute`** (`economics.*`, proposal list/get, …); не прямые legacy REST и не смесь.
- **D-27:** Метрики §15.1 без данных показывают **число 0** + понятная подпись источника/формулы; запрещены n/a-заглушки и fake demo numbers.
- **D-28:** Dogfood = commercial loop (`AUTONOMOUS` или `OWNER_SPONSORED`) с objective self-mod Управы + coding на GitLab project Управы; **не** обязательный отдельный INTERNAL_CAPABILITY gate для DoD.
- **D-29:** Merge/ACCEPTANCE/DELIVERY/prod для dogfood — **Owner Approval** как Phase 5 D-22/CODE-04; без auto-merge в main; canary не обязателен в DoD этой фазы.
- **D-30:** Live money + live outbound kill UAT = **opt-in smoke** (`UPRAVA_PAYMENTS_SMOKE=1` и существующий messenger smoke); CI = mocks/fixtures; не live в каждом PR.
- **D-31:** Refund authority default = **небольшой лимит в Settings** (suggested 1000 RUB → 100000 minor — точное число Claude discretion); свыше лимита → Approval; ledger-only (без обязательного PSP refund).

### Claude's Discretion
- Точные T-Bank endpoints / invoice vs QR flow / webhook signature verify details — researcher + T-Bank API skill; обязаны закрыть D-08..D-12/D-32.
- Точное окно агрегации revenue (LTD vs period) и формулы CAC/conversion/payback/capital efficiency при нулевых событиях — researcher; UI всё равно показывает числа (D-27).
- Имена таблиц Alembic для payments/ledger/proposals; package layout adapters §16 внутри `integrations/channels/`.
- Default refund limit minor units; список social network keys в config для D-16.
- Точная wire-up orchestrator nodes vs PipelineProfile stage codes — researcher при сохранении D-01..D-07.

### Deferred Ideas (OUT OF SCOPE)
- Глубокий contract/billing (акты, НДС) — backlog **999.3** (SPEC out of scope)
- Новые worker hosts / second coding runtime — SPEC out of scope
- Real PSP refund money-path — deferred beyond ledger-only DoD
- Full multi-network social product matrix (FB+IG+X as first-class) — v1 uses generic social HTTP profile (D-16); expand later if needed
- None else — discussion stayed within phase scope
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| SPEC-01 | AUTONOMOUS_COMMERCIAL E2E §29 | Orchestrator+subgraphs; runtime unlock; profile seed |
| SPEC-02 | Research→Debate→CEO→Owner Approval | D-05/D-06/D-07; three TaskRuns + synthesis; Approval hash |
| SPEC-03 | OWNER_SPONSORED_COMMERCIAL path | Same orch + `skip_opportunity` (D-02) |
| SPEC-04 | Child CLIENT_DELIVERY `autonomous_pipeline` | System create only; wizard still rejects (D-23/D-24) |
| SPEC-05 | Shared coding kernel on DELIVERY | Reuse `run_client_delivery` / `run_owner_directed` (D-01) |
| SPEC-06 | Payment gateway + live money | T-Bank acquiring/webhook; dual UAT paths (D-08..D-11) |
| SPEC-07 | Payment vs DELIVERY gate | OPA/domain gate by initiative_type + paid Project status |
| SPEC-08 | Kill `disable_payments` | New Settings+OPA+hard_kill (D-12) |
| SPEC-09 | Sales channels §16 | Protocol extend + 4 new adapters + TG/VK (D-13..D-16) |
| SPEC-10 | Outbound UAT TG+VK live; others mock | D-30 + messenger smoke reuse |
| SPEC-11 | Kill DISABLE_OUTBOUND | Existing `disable_outbound_network` + new tool ids in EXTERNAL_WRITE |
| SPEC-12 | Gateway-only payments & outbound | No Agent→PSP/channel bypass; SecretReference |
| SPEC-13 | AI Cost Ratio numeric | Extend `commercial_ai_cost_aggregate` (D-17..D-19) |
| SPEC-14 | Stop-loss / no scale w/o Approval | Write hooks + Core tick; hard-block (D-20/D-21) |
| SPEC-15 | scale/pivot/close proposals | Proposal entity + Approval execute (D-22) |
| SPEC-16 | Refund ledger-only | `payment.ledger.refund` + authority limit (D-31) |
| SPEC-17 | Finance UI §15.1 | UI-SPEC locked; `finance.html` + Gateway tools (D-25..D-27) |
| SPEC-18 | Dogfood Управа | Commercial loop + GitLab + Owner merge Approval (D-28/D-29); absorbs 999.2 |
</phase_requirements>

## Summary

Phase 7 closes the Bootstrap §29 commercial loop on the existing Core monolith: unlock `runtime.start` for `AUTONOMOUS_COMMERCIAL` / `OWNER_SPONSORED_COMMERCIAL` via an **orchestrator LangGraph + stage subgraphs**, keep DELIVERY on the Phase 5 coding kernel, add T-Bank payment Gateway tools + EDGE webhook, extend `integrations/channels/` for Avito/web/marketplace/social, compute numeric AI Cost Ratio from **confirmed ledger payments**, hard-block on breach with Proposal→Approval, and ship Owner Finance UI per `07-UI-SPEC.md`. Dogfood (backlog **999.2**) is an Owner-approved MR on the Управа GitLab project through the same loop — not a separate INTERNAL_CAPABILITY DoD. [VERIFIED: CONTEXT/SPEC + `orchestration/runtime/service.py` `_SUPPORTED_INITIATIVE_TYPES` + `commercial_ai_cost_aggregate` `ratio: None`]

Critical product gaps today: runtime rejects commercial types; PipelineProfile seeds only OWNER_DIRECTED + CLIENT_DELIVERY; no payment/ledger/proposal tables; no `disable_payments` (only `disable_financial_actions` / outbound / messenger kills); shop wizard correctly rejects `autonomous_pipeline`. [VERIFIED: codebase]

**Primary recommendation:** Plan waves as: schema+seeds+kills → commercial orchestrator stubs → payments (T-Bank + webhook) → §16 adapters + Gateway tools → Ratio/stop-loss tick → Proposal/Approval gates → Finance UI → E2E/dogfood + opt-in smokes. Prefer T-Bank Acquiring **`Init`** as `payment.create_invoice` (TerminalKey+Password). Notification webhook Token verify (SHA-256). Zero new bot SDKs; hashlib suffices for Token — PyJWT only if a Business API path needs JWT later.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Commercial orchestrator (opportunity→economics) | API / Backend (LangGraph in-process) | Database (checkpoints) | D-01; Phase 4 runtime pattern |
| Research 3-model routes | API / Backend (3 TaskRuns) | LiteLLM | D-05 |
| CEO Proposal + Owner Approval | API / Backend (Approvals SoT) | Browser / Messenger UX | D-07; Bootstrap §30 |
| Payment create / confirm / refund | API / Backend (Tool Gateway) | T-Bank PSP | D-09/D-12; Gateway-only |
| Payment webhook ingress | API / Backend (`/v1/webhooks/payments/{psp}`) | EDGE TLS | D-11; channels D-02 pattern |
| Payment + order SoT | Database (ledger + Project status) | — | D-10 |
| Sales outbound §16 | API / Backend (Gateway + adapters) | OPA kills | D-13/D-14; CHAT-03 pattern |
| Child CLIENT_DELIVERY create | API / Backend (system Gateway path) | — | D-23/D-24; wizard stays reject |
| Coding DELIVERY | API / Backend + Workers | Shared kernel | SPEC-05; CODE-01 |
| AI Cost Ratio / §15.1 metrics | API / Backend (`commercial_ai_cost_aggregate`) | Database | D-19; never client math |
| Stop-loss detect + hard-block | API / Backend (write hooks + lifespan tick) | OPA | D-20/D-21 |
| Proposal scale/pivot/close | API / Backend + Approvals | Finance deep-link | D-22; UI-SPEC |
| Finance Owner UI | Browser (static `/ui/finance.html`) | Gateway | D-25/D-26; UI-SPEC |
| Dogfood self-mod | Coding kernel + GitLab + Approvals | Commercial orch | D-28/D-29 |

## Project Constraints (from .cursor/rules/)

| Directive | Implication for Phase 7 |
|-----------|-------------------------|
| Commit after each significant change (Owner-authorized) | Planner/executor: atomic commits per plan task; `gsd-tools` / HEREDOC style |
| Never commit secrets (`.env`, `secrets.yml`) | T-Bank + channel API keys only via SOPS `SecretReference` / gitignored secrets |
| Interaction language: Russian (`response_language: ru`) | Owner UI copy via `ru.json` only (UI-SPEC); RESEARCH may be EN |

No `.cursor/skills/` or `.agents/skills/` in this repo for T-Bank — use official [developer.tbank.ru](https://developer.tbank.ru/) / Kassa Acquiring docs at implement (confirm base URLs). Do **not** use the Tochka Bank skill. [VERIFIED: no in-repo tbank skill]

Graphify: **disabled** in this project (`graphify.enabled` false) — no graph query used. [VERIFIED: `gsd-tools graphify status`]

## Researcher Discretion Resolutions (for planner lock-in)

| Topic | Resolution | Confidence |
|-------|------------|------------|
| Revenue window for kill Ratio | **Life-to-date (LTD)** sum of `confirmed` ledger payments for `COMMERCIAL_TYPES` | HIGH |
| `order_value_minor` | Plan/forecast only — **never** denominator for Ratio (D-17) | HIGH |
| Zero revenue | API: `ratio=null`, `breach=false` (unless hard budget exceeded); Finance displays `0%` via null→0 (D-27) | HIGH |
| Primary T-Bank create path | Acquiring **`Init`** (payment URL + `PaymentId`) via `integrations/payments/tbank.py` → Gateway `payment.create_invoice` | HIGH |
| Auth for live UAT | **TerminalKey + Password** (Token = SHA-256 of sorted notification/request params + Password). Optional Business API bearer in `tbank_token` if needed later | HIGH |
| Webhook events | Notification URL → `/v1/webhooks/payments/tbank`; confirm on success statuses; dedupe on `PaymentId` | HIGH |
| Webhook verify | Recompute Token with Password; reject invalid → 4xx; **not** Tochka JWS/JWKS | HIGH |
| Amounts at PSP | Classic Acquiring `Amount` in **kopecks** — convert from Core `*_minor` only in adapter | HIGH |
| Refund default limit | **`100000` minor** (= 1000.00 RUB) Settings `payment_refund_authority_minor` | MEDIUM |
| Social config keys | `vk_api` (reuse), `telegram` (reuse), plus generic `http_webhook` / `http_json` profiles in Settings JSON | MEDIUM |
| Alembic revision | `0007_commercial_loop` (head today `0006_channels_m5`) | HIGH |
| Package layout | `integrations/payments/tbank.py`; `integrations/channels/{avito,web,marketplace,social}.py`; `orchestration/langgraph/commercial/`; `domain/{payments,proposals,economics}/` | HIGH |
| §15.1 zero formulas | See Architecture Patterns — all return `0` integers/floats, never null in Finance wire | HIGH |

## Standard Stack

### Core

| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| FastAPI | 0.141.1 (in-tree) | Webhooks + Gateway + static UI | Existing Core [VERIFIED: venv] |
| LangGraph + Postgres checkpointer | in-tree | Commercial orchestrator | Phase 4/5 pattern [VERIFIED: codebase] |
| httpx | **0.28.1** | T-Bank + Avito + web/marketplace/social | MockTransport CI; no new SDKs [VERIFIED: venv] |
| SQLAlchemy async + Alembic | in-tree; head `0006_channels_m5` | payments/ledger/proposals/settings | [VERIFIED: migrations] |
| OPA Rego + `gateway_tools.seed.json` | in-tree | payment.* / §16 tools + kills | Phase 2–6 pattern |
| hashlib (stdlib) | — | Notification Token verify | Primary T-Bank webhook path |
| PyJWT[crypto] | optional | Only if Business API JWT appears | Not required for classic Acquiring Token |
| Static Owner UI | in-tree | `finance.html` per UI-SPEC | D-25; Phase 3–6 tokens |

### Supporting

| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| pytest + pytest-asyncio | 9.1.1 / in-tree | Unit/integration | All SPEC reqs [VERIFIED: 191 tests collected] |
| Redis + OutboxDispatcher | in-tree | Payment/stop-loss events | Durability |
| Pydantic Settings | in-tree | `disable_payments`, threshold_bps, T-Bank SecretReference URIs | Mirror Phase 6 kills |

### Alternatives Considered

| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| Acquiring payment link | OAuth Invoice API | Invoice needs OAuth app; JWT → 501 — harder for smoke UAT |
| Acquiring payment link | SBP QR only | QR amount in kopecks; still need confirm webhook; link is simpler share URL |
| PyJWT JWKS verify | Manual RSA | Not needed for Acquiring Token; only if JWT Business API added |
| Separate payments microservice | In-process Gateway | Violates D-11 / topology |
| Client-side Ratio | Server aggregate | Violates D-19 / D-27 |
| aiogram / Avito SDK | httpx | Extra deps; Phase 6 rejected SDKs |

**Installation:**
```bash
.venv/bin/pip install 'PyJWT[crypto]>=2.15.0'
# pin in pyproject.toml / lockfile per repo convention
```

**Version verification:** PyJWT 2.15.0, cryptography 50.0.1 via `pip index versions` on 2026-09-25. [VERIFIED: pip index]

## Package Legitimacy Audit

| Package | Registry | Age | Downloads | Source Repo | slopcheck | Disposition |
|---------|----------|-----|-----------|-------------|-----------|-------------|
| PyJWT | PyPI | mature (v2.x line) | high | github.com/jpadilla/pyjwt | [OK] | Optional — only if Business API JWT path is added |
| cryptography | PyPI | mature | high | github.com/pyca/cryptography | [OK] | Optional — PyJWT[crypto] dep if JWT used |
| httpx | PyPI | in-tree 0.28.1 | high | encode/httpx | n/a (existing) | Already approved Phase 4–6 |

**Packages removed due to slopcheck [SLOP] verdict:** none  
**Packages flagged as suspicious [SUS]:** none  

*slopcheck 0.6.1 rated PyJWT and cryptography `[OK]` (install to system blocked by PEP 668 — legitimacy scan succeeded; install into project `.venv` at execute time).*

## Architecture Patterns

### System Architecture Diagram

```text
Owner / CEO Chat / Runtime
        │
        ▼
┌───────────────────┐     ┌──────────────┐
│ Tool Gateway      │────▶│ OPA + kills  │
│ POST /v1/gateway  │     │ disable_pay* │
│ /execute          │     │ outbound     │
└─────────┬─────────┘     └──────────────┘
          │
          ├─ runtime.start ──▶ Commercial Orchestrator (LangGraph)
          │                      │
          │                      ├─ opportunity (skip if sponsored)
          │                      ├─ research: 3 TaskRuns → synthesis
          │                      ├─ debate nodes (role prompts)
          │                      ├─ CEO proposal → Approval interrupt
          │                      ├─ investment / validation
          │                      ├─ sales: telegram|vk|avito|web|marketplace|social
          │                      ├─ payment.create_invoice → T-Bank
          │                      ├─ wait payment.confirm (webhook)
          │                      ├─ child CLIENT_DELIVERY + coding kernel
          │                      └─ economics → Proposal scale|pivot|close
          │
          ├─ payment.* / economics.* / proposal.*
          │
EDGE HTTPS ──▶ /v1/webhooks/payments/tbank ──▶ verify Notification Token ──▶ payment.confirm
          │
Owner UI ──▶ /ui/finance.html ──▶ gatewayExecute(economics.*, proposal.*)
```

### Recommended Project Structure

```
integrations/
  payments/
    tbank.py              # httpx client: create link, verify webhook
  channels/
    protocol.py            # extend / outbound-capable adapters
    avito.py | web.py | marketplace.py | social.py
orchestration/langgraph/commercial/
  orchestrator.py          # top graph + skip_opportunity
  research.py              # spawn 3 research TaskRuns + synthesis
  debate.py
  sales.py
  delivery_gate.py         # paid-before-coding for AUTONOMOUS
domain/
  payments/                # ledger SoT, confirm, refund
  proposals/               # scale|pivot|close|pause
  economics/               # ratio helpers, stop_loss tick
apps/api/routes/webhooks.py  # add /payments/{psp}
apps/web/finance.html + js/finance.js
storage/migrations/versions/0007_commercial_loop.py
```

### Pattern 1: Commercial orchestrator + thin DELIVERY reuse
**What:** One compiled orchestrator graph; nodes call Gateway tools; DELIVERY node creates/starts child `CLIENT_DELIVERY` Task and reuses `run_client_delivery` (already thin wrapper over `run_owner_directed`).  
**When to use:** Always for D-01/D-02/D-24.  
**Example:** Register `AUTONOMOUS_COMMERCIAL` / `OWNER_SPONSORED_COMMERCIAL` in `_SUPPORTED_INITIATIVE_TYPES` and dispatch to `run_commercial_orchestrator(..., skip_opportunity=...)`. [VERIFIED: `client_delivery.py` reuse pattern]

### Pattern 2: Three research TaskRuns (D-05)
**What:** Orchestrator creates three child Tasks with distinct agent roles / model aliases → await completion → synthesis Task aggregates structured outputs.  
**When to use:** AUTONOMOUS path before debate; may lighten for sponsored if profile says so but SPEC-02 requires full path on verify — keep all three for both types unless Owner Approval skip documented (do **not** skip on verify).  
**Anti-pattern:** One LiteLLM call with three “personas” in one prompt.

### Pattern 3: T-Bank Acquiring Init as `payment.create_invoice`
**What:** Gateway tool creates Core `payment_invoices` row (status=`pending`) + calls T-Bank Acquiring **`Init`** with Gateway `idempotency_key` mapped to `OrderId`/`PaymentId` external ref. Amount: **kopecks** at PSP boundary (= Core `amount_minor` for RUB).  
**Confirm:** Webhook → verify → idempotent upsert ledger `confirmed` → set Project payment status → `payment.confirm` side effect via internal Gateway/domain (no Agent PSP token).  
**Source:** [CITED: tbank endpoints.md Payment links]

### Pattern 4: Stop-loss tick (mirror brief)
**What:** `start_stop_loss_tick_task()` in FastAPI lifespan alongside brief; also invoke `evaluate_commercial_stop_loss(session)` after cost attribution writes and payment confirm. On breach: set Settings/runtime hard-block flag, create Proposal `pause`/`close`, enqueue Approval.  
**Source:** [VERIFIED: `domain/channels/brief.py` `brief_tick_loop`]

### Pattern 5: §15.1 metric formulas (zero-safe)

| Metric | Formula (server) | Zero case |
|--------|------------------|-----------|
| `revenue_minor` | SUM confirmed payments LTD | 0 |
| `ai_cost_minor` | SUM cost_attributions for COMMERCIAL_TYPES (model+worker+infra+tool) | 0 |
| `margin_minor` | revenue − (ai_cost + other commercial costs tracked) | 0 |
| `ratio` | `ai_cost_minor / revenue_minor` when revenue>0 else `null` | Finance shows 0% |
| `threshold_bps` | Settings (default 2500) | fail startup/seed if missing |
| `breach` | `(ratio is not None and ratio > threshold_bps/10000) OR spend > hard_budget` | false if no revenue and under budget |
| `cac_minor` | sales+acquisition costs / paying_customers_count | 0 if customers=0 |
| `conversion` | paying_customers / outbound_leads (float 0..1) | 0 |
| `pipeline_minor` or count | open commercial Projects / sum `order_value_minor` of unpaid | 0 |
| `refunds_minor` | SUM refund ledger | 0 |
| `payback_days` | 0 if no revenue or no payback events | 0 |
| `capital_efficiency` | revenue / capital_deployed (or 0) | 0 |
| `development_cost_per_delivery_minor` | delivery_dev_cost / delivery_count | 0 if no deliveries |

Wire Finance via extended `economics.commercial_ai_cost.get` **or** successor `economics.commercial.aggregate` returning the full §15.1 bag — keep old tool id as alias if UI-SPEC mapping prefers new id (D-19: same entrypoint family; do not drop tests).

### Anti-Patterns to Avoid
- **Monolithic §29 single graph node soup** — use orchestrator + subgraphs (D-01)
- **Ratio from `order_value_minor`** — plan only (D-17)
- **Computing Ratio in `finance.js`** — deny (D-19/D-27)
- **Agent holding T-Bank token** — SecretReference Core-only (SPEC-12)
- **Polling as SoT for paid** — webhook confirm is SoT; polling only reconcile helper (D-11)
- **Wizard path for `autonomous_pipeline`** — keep reject (D-23)
- **Coding DELIVERY before paid on AUTONOMOUS** — deny (SPEC-07)
- **PSP refund as DoD** — ledger-only (D-31 / deferred)

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Notification Token verify | Hand-rolled crypto | hashlib SHA-256 per T-Bank docs | Wrong digest order/fields |
| Idempotent Gateway writes | Ad-hoc locks | Existing `gateway_idempotency` | Phase 4 D-29 |
| Messenger/outbound HTTP | Per-channel SDKs | httpx + Protocol | Phase 6 proven |
| Coding for commercial | Second OpenHands stack | `run_client_delivery` | CODE-01 |
| Approval cards | New messenger SoT | Existing Approval notify | Phase 6 |
| Finance design system | New CSS/React | `approvals.css` + UI-SPEC | D-25 |

**Key insight:** Phase 7 is mostly **composition** of Phase 3–6 primitives plus payments/proposals — novelty is T-Bank + commercial graph + Ratio enforcement, not new platforms.

## Common Pitfalls

### Pitfall 1: Wrong PSP auth model (JWT/JWS from Tochka era)
**What goes wrong:** Implementing Tochka-style JWS/JWKS or Bearer JWT for Kassa Init.  
**Why:** T-Bank Acquiring uses TerminalKey + Password and Notification Token.  
**How to avoid:** Follow developer.tbank.ru Acquiring docs; Token = SHA-256(sorted params + Password).  

### Pitfall 2: Amount unit confusion
**What goes wrong:** Double/undercharge (SBP kopecks vs payment-link rubles vs Core minor).  
**Why:** T-Bank mixes units across endpoints. [CITED: endpoints.md]  
**How to avoid:** Convert only at PSP adapter boundary; Core always `*_minor` int; assert in unit tests (150000 minor → 1500.00 RUB for link).

### Pitfall 3: Webhook at-least-once double-confirm
**What goes wrong:** Double revenue / double Ratio denominator.  
**Why:** T-Bank retries ~24h. [CITED: webhooks.md]  
**How to avoid:** Unique constraint on `(psp, psp_payment_id)`; handler returns 200 on duplicate; Gateway idempotency on confirm tool.

### Pitfall 4: `disable_payments` vs `disable_financial_actions`
**What goes wrong:** Kill UAT toggles wrong flag; payments still work.  
**Why:** Today only `disable_financial_actions` exists — D-12 requires **new** `disable_payments`. [VERIFIED: settings/OPA]  
**How to avoid:** Add Settings + `kill_flags_from_settings` + Core `hard_kill` + Rego `killed` for `payment.*` tool ids; UAT asserts that flag specifically.

### Pitfall 5: Outbound tools not in EXTERNAL_WRITE / kill maps
**What goes wrong:** `disable_outbound_network` or `disable_all_external_writes` does not block `avito.send`.  
**How to avoid:** Add new tool ids to `EXTERNAL_WRITE_TOOLS`, OPA `external_write_tools`, capabilities seed, and hard-kill paths (mirror telegram/vk).

### Pitfall 6: Protocol methods for outbound-only adapters
**What goes wrong:** Forced fake webhooks for Avito/web.  
**How to avoid:** Extend Protocol: webhook methods may return `False` / raise `UnsupportedWebhook` if `supports_inbound=False`; registry still requires real `send()` HTTP client (D-15/D-16).

### Pitfall 7: Auto-create Project only for CLIENT_DELIVERY today
**What goes wrong:** Commercial create without Project breaks D-10 payment SoT.  
**How to avoid:** Extend `create_initiative` Project 1:1 for AUTONOMOUS + SPONSORED (D-04) like CLIENT_DELIVERY (D-15 Phase 3). [VERIFIED: `service.py` lines 114–125]

### Pitfall 8: Dogfood auto-merge
**What goes wrong:** Merge to main without Owner Approval.  
**How to avoid:** Reuse coding merge Approval path (Phase 5 D-22); D-29 forbids auto-merge.

### Pitfall 9: Live money in CI
**What goes wrong:** Accidental charges on PR.  
**How to avoid:** MockTransport default; `@pytest.mark.lan` + `UPRAVA_PAYMENTS_SMOKE=1` only (D-30).

## Code Examples

### Extend commercial aggregate (D-19)

```python
# Source: domain/initiatives/service.py — evolve return shape in-place
async def commercial_ai_cost_aggregate(session: AsyncSession) -> dict[str, Any]:
    # ... existing by_kind / by_initiative_type ...
    revenue_minor = await sum_confirmed_payments_minor(session)  # LTD, COMMERCIAL_TYPES
    threshold_bps = await get_threshold_bps(session)  # default 2500; fail if unset
    ratio = (total_minor / revenue_minor) if revenue_minor > 0 else None
    breach = False
    if ratio is not None and ratio > (threshold_bps / 10_000):
        breach = True
    # also OR spend > hard budget ...
    return {
        "currency": "RUB",
        "total_minor": total_minor,
        "by_kind": by_kind,
        "by_initiative_type": by_initiative_type,
        "revenue_minor": revenue_minor,
        "ratio": ratio,
        "threshold_bps": threshold_bps,
        "breach": breach,
        # §15.1 extras for Finance ...
    }
```

### T-Bank Notification Token verify

```python
# Source: ~/.agents/skills/tbank-api/references/webhooks.md
import jwt
import httpx

async def verify_tbank_webhook(raw_body: bytes, expected_client_id: str) -> dict:
    discovery = (await client.get(
        "https://securepay.tinkoff.ru/connect/.well-known/openid-configuration"
    )).json()
    jwks = (await client.get(discovery["jwks_uri"])).json()
    token = raw_body.decode("ascii").strip()
    header = jwt.get_unverified_header(token)
    key = next(k for k in jwks["keys"] if k["kid"] == header["kid"])
    public_key = jwt.algorithms.RSAAlgorithm.from_jwk(key)
    return jwt.decode(
        token, public_key, algorithms=[header["alg"]], audience=expected_client_id
    )
```

### Payment vs DELIVERY gate

```python
# Conceptual — enforce in coding.execute / commercial delivery node
if initiative_type == "AUTONOMOUS_COMMERCIAL" or (
    initiative_type == "CLIENT_DELIVERY"
    and client_source == "autonomous_pipeline"
):
    if project.payment_status != "paid":  # or ledger confirmed
        return deny("payment_required")
# OWNER_SPONSORED_COMMERCIAL: allow without payment
```

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| `ratio: null` placeholder | Numeric Ratio + threshold_bps + breach | Phase 7 | Enables stop-loss |
| Runtime unsupported commercial | Commercial orchestrator | Phase 7 | Unlocks §29 |
| TG+VK only | §16 six-channel registry | Phase 7 | Sales surface |
| No payment SoT | Ledger + Project + T-Bank webhook | Phase 7 | Live money DoD |
| Finance absent | `/ui/finance.html` | Phase 7 | Owner ops |

**Deprecated/outdated:**
- Treating `disable_financial_actions` alone as payment kill — insufficient for D-12 / SPEC-08
- Polling acquiring list as primary paid SoT — webhook first

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | Default refund authority `100000` minor is acceptable to Owner | Discretion | Adjust Settings default before UAT |
| A2 | Social v1 keys `{http_json, http_webhook}` sufficient vs named networks | Discretion | May need rename in config only |
| A3 | Notification Token matches Password-derived digest | T-Bank verify | Confirm developer.tbank.ru Notification schema before prod |
| A4 | LTD revenue window is preferred vs calendar-month for kill | Discretion | Owner may ask period window later — keep LTD for kill, optional period in Finance later |
| A5 | Avito Messenger send path is enough for `avito.send` DoD (not full Ads API) | SPEC-09 | Still need real httpx client + CI mock |

**If empty table were required for verified-only research:** A1–A5 remain discretionary/config — not stack blockers.

## Open Questions (RESOLVED)

1. **T-Bank TerminalKey/Password already in Owner SOPS?** — **RESOLVED (Owner lock 2026-09-25; PSP = T-Bank)**
   - Empty `tbank_*` keys (incl. `tbank_terminal_key`, `tbank_password`) in gitignored `secrets/variant-a/secrets.yml`; Owner fills later.
   - `tbank_sandbox` default **true** for CI/dev; live UAT later on Owner contour.
   - Canonical key list: `docs/ops/payments-m7.md`. Never invent/commit secret values. Smoke gated on `UPRAVA_PAYMENTS_SMOKE=1`.
   - Acquiring auth = TerminalKey + Password; Notification Token = SHA-256 (not Tochka JWS).

2. **Exact Finance tool ids: extend `economics.commercial_ai_cost.get` vs new `economics.commercial.aggregate`?** — **RESOLVED (D-19)**
   - **Keep/extend** `economics.commercial_ai_cost.get` to return full §15.1 bag.
   - Do **not** invent a parallel client-side aggregate or competing SoT tool; `tool-map.js` may alias for UI only.

3. **Hard-block storage:** Settings boolean vs Redis flag vs DB `commercial_spend_blocked`? — **RESOLVED (planner lock from researcher discretion)**
   - **Settings** `commercial_external_spend_blocked` + **OPA kill_flags** for fail-closed Gateway denies.
   - Domain soft-hold: Initiative/Project status pending Approval (not Redis-only).
   - Clear hard-block only after Owner Approval.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Python | Core | ✓ | 3.13.7 | — |
| Project `.venv` pytest | CI tests | ✓ | 9.1.1 | — |
| httpx | PSP/channels | ✓ | 0.28.1 | — |
| Docker | Existing deploy | ✓ | 29.4.0 | — |
| OPA (docker/local) | Rego tests | ✓ (prior phases) | — | docker opa image |
| hashlib (stdlib) | Notification Token | ✓ | — | Primary T-Bank webhook path |
| T-Bank sandbox/prod creds | Live payment UAT | Owner ops | — | CI mocks; smoke opt-in |
| EDGE HTTPS webhook URL | T-Bank register | ✓ pattern | uprava-dev… | Same as channels |
| GitLab CE (uprava-git) | Dogfood MR | ✓ Phase 5 | — | — |
| Telegram/VK live | Outbound UAT | ✓ Phase 6 smoke | — | `UPRAVA_MESSENGER_SMOKE=1` |

**Missing dependencies with no fallback:** none for CI path.  
**Missing dependencies with fallback:** live T-Bank (mocks + opt-in smoke).

## Validation Architecture

> `workflow.nyquist_validation` absent in `.planning/config.json` — treat as **enabled** (include this section for VALIDATION.md extraction).

### Test Framework

| Property | Value |
|----------|-------|
| Framework | pytest 9.1.1 + pytest-asyncio (asyncio_mode=auto) |
| Config file | `pyproject.toml` `[tool.pytest.ini_options]` |
| Quick run command | `pytest tests/unit/test_commercial_aggregate.py tests/unit/test_payments_ledger.py -q` |
| Full suite command | `pytest tests/unit tests/integration -q -m "not lan"` |
| Estimated runtime | ~90–180s without lan/smoke |

### Phase Requirements → Test Map

| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| SPEC-01 | §29 path artifacts proposal+Approval+tasks | integration | `pytest tests/integration/test_commercial_e2e.py -q` | ❌ Wave 0 |
| SPEC-02 | 3 research TaskRuns + debate + Approval before investment | integration | `pytest tests/integration/test_commercial_research_debate.py -q` | ❌ Wave 0 |
| SPEC-03 | OWNER_SPONSORED skip_opportunity path | integration | `pytest tests/integration/test_commercial_sponsored.py -q` | ❌ Wave 0 |
| SPEC-04 | child CLIENT_DELIVERY autonomous_pipeline; wizard reject stays | integration | `pytest tests/integration/test_channel_wizard.py -k autonomous -q`; `pytest tests/integration/test_autonomous_child_delivery.py -q` | ✅ wizard / ❌ child |
| SPEC-05 | coding DELIVERY via shared kernel | integration | `pytest tests/integration/test_coding_kernel.py -q` + commercial wrapper | ✅ / extend |
| SPEC-06 | create→webhook confirm→paid (mock); smoke live opt-in | unit+integration+lan | `pytest tests/integration/test_payments_webhook.py -q`; lan+`UPRAVA_PAYMENTS_SMOKE=1` | ❌ Wave 0 |
| SPEC-07 | AUTONOMOUS coding before paid deny | unit/integration | `pytest tests/unit/test_payment_delivery_gate.py -q` | ❌ Wave 0 |
| SPEC-08 | disable_payments blocks create | integration | `pytest tests/integration/test_gateway_payments.py -k kill -q` | ❌ Wave 0 |
| SPEC-09 | all §16 adapters have send client | unit | `pytest tests/unit/test_sales_adapters_registry.py -q` | ❌ Wave 0 |
| SPEC-10 | TG+VK live from commercial (lan); others mock | integration+lan | mock CI; lan messenger smoke | extend |
| SPEC-11 | disable_outbound blocks commercial sends | integration | `pytest tests/integration/test_gateway_sales.py -k outbound_kill -q` | ❌ Wave 0 |
| SPEC-12 | no bypass PSP/channel | unit/review | grep + gateway-only tests | ❌ Wave 0 |
| SPEC-13 | numeric ratio + default threshold | unit | `pytest tests/unit/test_commercial_aggregate.py -q` | ✅ extend |
| SPEC-14 | breach → proposal + scale deny | integration | `pytest tests/integration/test_stop_loss.py -q` | ❌ Wave 0 |
| SPEC-15 | scale/pivot/close proposal paths | integration | `pytest tests/integration/test_proposals.py -q` | ❌ Wave 0 |
| SPEC-16 | refund ledger + over-limit Approval | unit | `pytest tests/unit/test_payment_refund.py -q` | ❌ Wave 0 |
| SPEC-17 | finance i18n + tool-map; null→0 display | unit | `pytest tests/unit/test_i18n_dictionary.py -q`; finance js contract tests | ✅ extend |
| SPEC-18 | dogfood artifact traceable | manual+integration | UAT checklist + MR id in audit | manual |

### Sampling Rate
- **Per task commit:** quick unit command for touched module  
- **Per wave merge:** `pytest tests/unit tests/integration -q -m "not lan"`  
- **Phase gate:** Full suite green + opt-in smokes documented; `/gsd-verify-work`

### Wave 0 Gaps
- [ ] `tests/unit/test_payments_ledger.py` — invoice/confirm/refund idempotency
- [ ] `tests/unit/test_payment_delivery_gate.py` — SPEC-07
- [ ] `tests/unit/test_sales_adapters_registry.py` — SPEC-09 non-empty clients
- [ ] `tests/unit/test_payment_refund.py` — SPEC-16
- [ ] `tests/integration/test_payments_webhook.py` — Token verify + dedupe
- [ ] `tests/integration/test_gateway_payments.py` — tools + disable_payments
- [ ] `tests/integration/test_gateway_sales.py` — avito/web/marketplace/social + outbound kill
- [ ] `tests/integration/test_commercial_e2e.py` — §29 happy path (mocked LLM/PSP)
- [ ] `tests/integration/test_commercial_research_debate.py` — SPEC-02
- [ ] `tests/integration/test_commercial_sponsored.py` — SPEC-03
- [ ] `tests/integration/test_autonomous_child_delivery.py` — SPEC-04
- [ ] `tests/integration/test_stop_loss.py` / `test_proposals.py` — SPEC-14/15
- [ ] `httpx.MockTransport` fixtures for `securepay.tinkoff.ru` + `api.avito.ru`
- [ ] pytest marker reuse `lan` + env `UPRAVA_PAYMENTS_SMOKE=1`
- [ ] Install `PyJWT[crypto]` in `.venv` / pyproject
- [ ] Extend `tests/unit/test_commercial_aggregate.py` for ratio/revenue/breach
- [ ] Extend `tests/unit/test_hard_kill.py` + Rego tests for `disable_payments`
- [ ] Extend `tests/unit/test_i18n_dictionary.py` for `finance.*` / `nav.finance`

## Security Domain

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | yes | Owner Bearer / Agent credential; webhook platform secret + JWS |
| V3 Session Management | no (token gate only) | sessionStorage Owner token pattern |
| V4 Access Control | yes | OPA + capabilities; payment/outbound Agent caps default deny |
| V5 Input Validation | yes | Pydantic payloads; amount_minor int; webhook schema |
| V6 Cryptography | yes | PyJWT JWKS verify; HMAC callbacks existing; no hand-rolled RSA |

### Known Threat Patterns for commercial / payments stack

| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Fake payment webhook | Spoofing | JWS+JWKS+client_id; reject invalid → 4xx |
| Replay confirm | Tampering | Dedupe psp_payment_id unique; Gateway idempotency |
| Agent exfil T-Bank token | Information disclosure | SecretReference Core-only; tools via Gateway |
| Budget / spend runaway | Elevation / DoS | Ratio stop-loss hard-block; disable_payments; Approval gates |
| Outbound spam / exfil | Information disclosure | Peer allowlists (TG/VK); outbound kill; OPA per tool |
| Prompt injection → payment | Tampering | Payment tools not free-form from model without OPA+limits |
| Double invoice charge | Tampering | idempotency_key + PSP paymentLinkId (D-32) |

## Sources

### Primary (HIGH confidence)
- In-repo: `07-CONTEXT.md`, `07-SPEC.md`, `07-UI-SPEC.md`, Bootstrap §10/§15/§16/§29/§30/§32
- In-repo: `domain/initiatives/service.py`, `orchestration/runtime/service.py`, `integrations/channels/protocol.py`, `policies/opa/uprava/authz.rego`, `governance/policy_service.py`
- T-Bank docs: `T-Bank official developer docs (developer.tbank.ru / kassa API) — no in-repo T-Bank docs` + `references/webhooks.md` + `references/endpoints.md` (OpenAPI snapshot 2026-04-20; verify ReDoc at implement)
- Official T-Bank docs: https://developers.tbank.com/docs/tbank-api/ (fetch 500 at research time — use skill + ReDoc https://securepay.tinkoff.ru/doc/v2/redoc)
- Prior RESEARCH style: `06-RESEARCH.md`

### Secondary (MEDIUM confidence)
- Avito Messenger API catalog: https://developers.avito.ru/api-catalog/messenger/documentation
- PyPI versions via `pip index` (2026-09-25)

### Tertiary (LOW confidence)
- Exact T-Bank webhook `aud` claim evolution — confirm on first live test_send

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH — reuse in-tree + PyJWT verified
- Architecture: HIGH — locked D-01..D-32 map cleanly onto Phase 3–6 patterns
- Pitfalls: HIGH — T-Bank units/auth + kill-flag gaps verified in code
- Live PSP field shapes: MEDIUM — confirm ReDoc at execute

**Research date:** 2026-09-25  
**Valid until:** 2026-10-25 (T-Bank API paths rotate — re-check ReDoc before payment wave)
