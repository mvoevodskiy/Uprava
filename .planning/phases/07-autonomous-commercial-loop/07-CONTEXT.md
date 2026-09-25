# Phase 7: Autonomous commercial loop - Context

**Gathered:** 2026-09-25
**Status:** Ready for planning

<domain>
## Phase Boundary

Полный автономный коммерческий контур Bootstrap §29 (без MVP-урезаний): opportunity → research/debate → CEO proposal → Owner Approval → investment/validation → sales (§16) → реальная оплата → DELIVERY (shared coding kernel) → economics → scale/pivot/close; плюс `OWNER_SPONSORED_COMMERCIAL`, дочерний `CLIENT_DELIVERY` (`client_source=autonomous_pipeline`), AI Cost Ratio / stop-loss, Finance UI (§15.1/§30), dogfood (≥1 Owner-accepted изменение в репо Управы через тот же loop). Payments и outbound только через Tool Gateway + OPA + kills. Вне фазы: глубокий contract/billing (999.3), новые worker-хосты / второй coding runtime.

</domain>

<spec_lock>
## Requirements (locked via SPEC.md)

**18 requirements are locked.** See `07-SPEC.md` for full requirements, boundaries, and acceptance criteria.

Downstream agents MUST read `07-SPEC.md` before planning or implementing. Requirements are not duplicated here.

**In scope (from SPEC.md):**
- Полный AUTONOMOUS_COMMERCIAL контур Bootstrap §29
- OWNER_SPONSORED_COMMERCIAL + child/related CLIENT_DELIVERY (`autonomous_pipeline`)
- PipelineProfile(s) и runtime path для коммерческих типов
- Sales adapters §16 + Gateway/OPA + kill outbound/payments
- Payment gateway + живые оплаты UAT (AUTONOMOUS и child CLIENT_DELIVERY)
- AI Cost Ratio (numeric) + configurable threshold (default 25%) + stop-loss/scale gates
- Proposals scale/pivot/close
- Refund as ledger record (без обязательного PSP refund)
- Owner Finance page (§15.1 metrics)
- Dogfood: Owner-accepted change in uprava repo via same loop (поглощает 999.2)
- CFO/kill-scale UI signals на Finance

**Out of scope (from SPEC.md):**
- Глубокий contract/billing agency-mode (акты, НДС, сложные договоры) — backlog **999.3**
- Новые worker-хосты / второй coding runtime — не расширяем Phase 5 inventory ради Phase 7
- Реальный PSP refund money-path как обязательный DoD (ledger-only)
- Живой outbound UAT на Avito/websites/marketplaces/social (достаточно mock/CI при реальных API-клиентах)
- Обязательный `parent_initiative_id` hard-gate (желателен; verify без него при верном `client_source` — ok)

</spec_lock>

<decisions>
## Implementation Decisions

### Runtime / PipelineProfile
- **D-01:** LangGraph для `AUTONOMOUS_COMMERCIAL` = **оркестратор-graph + подграфы/стадии**; DELIVERY переиспользует shared coding path (`client_delivery` / `owner_directed` thin reuse). Не один монолитный §29 graph и не «только stages без graph».
- **D-02:** `OWNER_SPONSORED_COMMERCIAL` идёт через **тот же commercial orchestrator** с `skip_opportunity=true` (или эквивалент profile flag); не отдельный полный graph и не чистый OWNER_DIRECTED.
- **D-03:** Seed **новых** PipelineProfile codes: `AUTONOMOUS_COMMERCIAL` + `OWNER_SPONSORED_COMMERCIAL` (§15-style JSONB + `stages[]`); не только патч двух существующих профилей.
- **D-04:** Create `AUTONOMOUS_COMMERCIAL` / `OWNER_SPONSORED_COMMERCIAL` → в той же txn **автосоздать linked Project 1:1** (паритет Phase 3 D-15 для CLIENT_DELIVERY). Owner Approval по-прежнему gate на investment.

### Research / Debate / Proposal
- **D-05:** «Три model routes» = **три независимых TaskRun / agent roles** → synthesis Task (не три alias в одном completion и не симуляция одним model).
- **D-06:** Debate (Advocate/Critic/CFO/CTO) = **graph-ноды с role system prompts** в рамках commercial TaskRun; не обязательный Agent zoo и не ручной Owner transcript.
- **D-07:** CEO Proposal → Approval с **структурированным JSON schema** (thesis, risks, budget, success/stop, …) + immutable hash payload; не свободный markdown-only и не «только initiative id».

### Payments (T-Bank)
- **D-08:** Живой PSP = **T-Bank (Т-Банк) API** (Acquiring/Kassa primary); секреты через SOPS + `SecretReference`. *(Owner amendment 2026-09-25: was Tochka — superseded.)*
- **D-09:** Gateway tools раздельно: **`payment.create_invoice`** / **`payment.confirm`** (webhook-driven) / **`payment.ledger.refund`**; не mega `payment.execute` и не «только ручная ссылка Owner».
- **D-10:** SoT оплаты = **payment/ledger rows** + статус на linked **Project** (order); не поле только на Initiative и не Audit-only.
- **D-11:** Payment webhook = Core FastAPI **`/v1/webhooks/payments/tbank`** через EDGE (паттерн channels D-02); не отдельный microservice и не polling-as-SoT.
- **D-12:** Отдельный kill **`disable_payments`** (Settings → OPA kill_flags / financial class); не смешивать с `disable_outbound_network`.
- **D-32:** `payment.create_*` и финансовые tools — обязательный Gateway **`idempotency_key`** + PSP idempotency; DB unique на invoice id недостаточен один.

### Sales channels §16
- **D-13:** Новые каналы расширяют **`integrations/channels/` Protocol** + тонкие adapters (avito / web / marketplace / social); не новые стеки вне Protocol и не один `outbound.send` enum-only.
- **D-14:** Стабильные tool ids: **`avito.send`**, **`web.publish`**, **`marketplace.send`**, **`social.send`** (+ существующие `telegram.send` / `vk.send`); OPA per tool.
- **D-15:** «Websites» = **httpx клиент + publish template** (Owner-configured URL/API key via SecretReference); не empty stub и не HTML-only без HTTP client.
- **D-16:** «Social» в v1 = **один generic HTTP social profile** (сети в config), не полный зоопарк FB+IG+X как отдельные обязательные продукты; канал обязан быть в registry с реальным API-клиентом.

### Revenue / AI Cost Ratio
- **D-17:** Attributable revenue для Ratio = **сумма confirmed payments (ledger)** по commercial portfolio (life-to-date или явное окно — researcher); `order_value_minor` = план, не факт для kill Ratio.
- **D-18:** Threshold = Settings/DB **`commercial_ai_cost_ratio_threshold_bps`** (default **2500** = 25%); Owner меняет с Finance UI; отсутствие дефолта = fail.
- **D-19:** Расширить **`commercial_ai_cost_aggregate`** (тот же entrypoint): `ratio`, `revenue_minor`, `threshold_bps`, `breach`; не считать Ratio на клиенте; не deprecate без замены HTTP/tests.

### Stop-loss / Proposals
- **D-20:** Детект breach на **cost/payment write** и **periodic Core tick** (lifespan/outbox, паттерн brief D-12); не только nightly и не только при открытии Finance.
- **D-21:** При Ratio > threshold или spend > hard budget → **hard-block** новых commercial external/financial spends и outbound + **PENDING Approval** на pause/close; **scale всегда Approval-gated**. Не alert-only.
- **D-22:** Domain **Proposal** entity/таблица с типами scale | pivot | close (+ pause/closure as needed) → Approval gate на execute; не только Initiative.status без Proposal.

### autonomous_pipeline / child delivery
- **D-23:** `client_source=autonomous_pipeline` создаёт **только system/Gateway path** из autonomous sales; shop wizard **по-прежнему reject** ручной autonomous_pipeline (Phase 6 D-10 сохраняется).
- **D-24:** DELIVERY клиента = **всегда отдельная `CLIENT_DELIVERY` Initiative**; `parent_initiative_id` best-effort (ставить когда родитель известен); verify не hard-fail без parent_id при верном source.

### Finance UI
- **D-25:** Сначала короткий **UI-SPEC** → `/ui/finance.html` + nav + `ru.json` (паттерн Phase 5/6); не блок внутри initiatives.html и не HTML без UI-SPEC.
- **D-26:** Finance читает **только через `gatewayExecute`** (`economics.*`, proposal list/get, …); не прямые legacy REST и не смесь.
- **D-27:** Метрики §15.1 без данных показывают **число 0** + понятная подпись источника/формулы; запрещены n/a-заглушки и fake demo numbers.

### Dogfood
- **D-28:** Dogfood = commercial loop (`AUTONOMOUS` или `OWNER_SPONSORED`) с objective self-mod Управы + coding на GitLab project Управы; **не** обязательный отдельный INTERNAL_CAPABILITY gate для DoD.
- **D-29:** Merge/ACCEPTANCE/DELIVERY/prod для dogfood — **Owner Approval** как Phase 5 D-22/CODE-04; без auto-merge в main; canary не обязателен в DoD этой фазы.

### Ops / CI / refunds
- **D-30:** Live money + live outbound kill UAT = **opt-in smoke** (`UPRAVA_PAYMENTS_SMOKE=1` и существующий messenger smoke); CI = mocks/fixtures; не live в каждом PR.
- **D-31:** Refund authority default = **небольшой лимит в Settings** (suggested 1000 RUB → 100000 minor — точное число Claude discretion); свыше лимита → Approval; ledger-only (без обязательного PSP refund).

### Claude's Discretion
- Точные T-Bank Acquiring endpoints / Init vs QR / Notification Token verify — по официальным docs developer.tbank.ru (подтвердить base URL на implement); обязаны закрыть D-08..D-12/D-32. **Не** использовать Tochka skill.
- Точное окно агрегации revenue (LTD vs period) и формулы CAC/conversion/payback/capital efficiency при нулевых событиях — researcher; UI всё равно показывает числа (D-27).
- Имена таблиц Alembic для payments/ledger/proposals; package layout adapters §16 внутри `integrations/channels/`.
- Default refund limit minor units; список social network keys в config для D-16.
- Точная wire-up orchestrator nodes vs PipelineProfile stage codes — researcher при сохранении D-01..D-07.

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Locked phase requirements
- `.planning/phases/07-autonomous-commercial-loop/07-SPEC.md` — Locked requirements — MUST read before planning

### Product / bootstrap specs
- `spec/Uprava_v0.2_Bootstrap_Specification.md` §8 Initiative/Project/PipelineProfile/Proposal
- `spec/Uprava_v0.2_Bootstrap_Specification.md` §10.2–10.4 commercial / CLIENT_DELIVERY pipelines
- `spec/Uprava_v0.2_Bootstrap_Specification.md` §15 / §15.1 commercial portfolio metrics + AI Cost Ratio ≤25%
- `spec/Uprava_v0.2_Bootstrap_Specification.md` §15A/§15B PipelineProfile examples
- `spec/Uprava_v0.2_Bootstrap_Specification.md` §16 Sales channels
- `spec/Uprava_v0.2_Bootstrap_Specification.md` §29 AUTONOMOUS_COMMERCIAL E2E workflow
- `spec/Uprava_v0.2_Bootstrap_Specification.md` §30 UI (Finance)
- `spec/Управа — настройки проекта.md` — modes, commercial portfolio, stop-loss
- `docs/adr/021-initiative-modes-coding-kernel.md` — modes + shared coding kernel

### Prior phase patterns (carry forward)
- `.planning/phases/03-initiative-domain/03-CONTEXT.md` — COMMERCIAL_TYPES, aggregate D-11..D-13, Project 1:1, money minor RUB
- `.planning/phases/04-runtime-gateway-m2-m3/04-CONTEXT.md` — Gateway execute, idempotency, LangGraph in-process, gateway.js
- `.planning/phases/05-shared-coding-kernel-m4/05-CONTEXT.md` — coding kernel, OPA stage gates, GitLab CE, SecretReference, UI-SPEC
- `.planning/phases/06-channels-shop-intake-m5/06-CONTEXT.md` — channels Protocol, webhooks EDGE, wizard rejects autonomous_pipeline, kills, smoke opt-in

### Requirements / roadmap
- `.planning/REQUIREMENTS.md` — INIT-*, COST-*, CODE-*, CHAT-*, PLT-*
- `.planning/ROADMAP.md` — Phase 7 goal
- `.planning/PROJECT.md` — P&L isolation constraints

### Existing code touchpoints
- `domain/initiatives/service.py` — `commercial_ai_cost_aggregate` (`ratio: None` today)
- `domain/initiatives/seed_profiles.py` — OWNER_DIRECTED + CLIENT_DELIVERY seeds
- `orchestration/runtime/service.py` — AUTONOMOUS_COMMERCIAL currently unsupported
- `orchestration/langgraph/client_delivery.py` / `owner_directed.py` — reuse for DELIVERY
- `integrations/channels/` — Protocol + telegram/vk adapters
- `policies/opa/uprava/authz.rego` — kill_flags including outbound/financial

</canonical_refs>

<code_context>
## Existing Code Insights

### Reusable Assets
- `commercial_ai_cost_aggregate` + `GET` economics path — extend for numeric ratio (D-19)
- `integrations/channels/` Protocol — extend for §16 adapters (D-13)
- LangGraph `run_client_delivery` / `run_owner_directed` — DELIVERY reuse (D-01)
- Gateway `POST /v1/gateway/execute` + OPA seed + idempotency — payments/outbound tools
- Owner static UI + `gateway.js` + `ru.json` + UI-SPEC pattern — Finance page (D-25/D-26)
- Approval engine + messenger cards — CEO proposal / stop-loss / scale Approvals
- Core lifespan/outbox tick — stop-loss detector (D-20) like brief tick
- SOPS + SecretReference — T-Bank + channel API keys

### Established Patterns
- In-process Gateway/Runtime; Task.status only via Gateway tools
- Money: integer `*_minor`, currency RUB
- Commercial membership via `COMMERCIAL_TYPES` frozenset (no per-row flag)
- Kill flags in Settings → OPA `kill_flags` map
- CI mocks + opt-in LAN/smoke env vars for live integrations

### Integration Points
- Unlock `runtime.start` for AUTONOMOUS_COMMERCIAL (+ sponsored) via commercial orchestrator
- New Alembic: payments/ledger, proposals, profile seeds, settings threshold
- EDGE webhooks: `/v1/webhooks/payments/{psp}` (+ existing channel webhooks)
- Finance nav entry alongside channels/ceo-chat/initiatives/coding
- Shop wizard: keep rejecting manual `autonomous_pipeline`; system path creates child CLIENT_DELIVERY

</code_context>

<specifics>
## Specific Ideas

- Owner batch-accepted **all recommended** discuss answers (2026-09-25); explicit confirm **24a** (always separate CLIENT_DELIVERY Initiative) — matches ★.
- PSP locked to **T-Bank (Т-Банк)** (Owner amendment 2026-09-25; was Tochka).
- Live UAT still requires real money on AUTONOMOUS and child CLIENT_DELIVERY per SPEC — implementation must support opt-in smoke without forcing CI live charges.

</specifics>

<deferred>
## Deferred Ideas

- Глубокий contract/billing (акты, НДС) — backlog **999.3** (SPEC out of scope)
- Новые worker hosts / second coding runtime — SPEC out of scope
- Real PSP refund money-path — deferred beyond ledger-only DoD
- Full multi-network social product matrix (FB+IG+X as first-class) — v1 uses generic social HTTP profile (D-16); expand later if needed
- None else — discussion stayed within phase scope

</deferred>

---

*Phase: 7-Autonomous commercial loop*
*Context gathered: 2026-09-25*
*Next step: /gsd-plan-phase 7*
