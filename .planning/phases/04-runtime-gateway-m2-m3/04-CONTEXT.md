# Phase 4: Runtime & Gateway (M2–M3) - Context

**Gathered:** 2026-09-21
**Status:** Ready for planning

<domain>
## Phase Boundary

LangGraph AgentRuntime (not SoT) + LiteLLM best-effort COST-01 + Tool Gateway as sole domain JSON/side-effect boundary (OPA + idempotency); Owner Web UI on Gateway; 410 Gone on former Owner CRUD and `POST /actions/request`. Not in this phase: coding kernel, Telegram/intake, §110 full E2E, kill/scale.

</domain>

<spec_lock>
## Requirements (locked via SPEC.md)

**12 requirements are locked.** See `04-SPEC.md` for full requirements, boundaries, and acceptance criteria.

Downstream agents MUST read `04-SPEC.md` before planning or implementing. Requirements are not duplicated here.

**In scope (from SPEC.md):**
- LangGraph AgentRuntime: start/resume/cancel/inspect; OWNER_DIRECTED graph; not-SoT для Task status
- LiteLLM integration + best-effort per-completion `cost_attributions` (kind=model) + price table config
- Tool Gateway pipeline (validate → identity → OPA → approval lookup → idempotency → audit → execute)
- Tool registry + Phase-4 executable tools (domain CRUD equivalents, runtime, one external read, all §22 action_types)
- 410 Gone на бывшие доменные Owner JSON routes и на `POST /actions/request`
- Allowlist: health, version, static `/ui/*`, auth bootstrap
- Agent credential persistence + Owner issue/revoke API/UI
- Миграция Owner Web UI на Gateway
- Интеграционные тесты трёх столпов + 410 + idempotency + identity deny

**Out of scope (from SPEC.md):**
- Coding kernel / workers / sandbox / preview ports / pathGuard — Phase 5
- Telegram / VK / shop intake / messenger side effects — Phase 6
- AI Cost Ratio kill/scale и CFO dashboards — Phase 7
- Полный Tech Spec §110 E2E — вне Phase 4
- Реализация всех tools каталога §37 — только stubs / NOT_IMPLEMENTED
- Fail-closed model calls при сбое accounting
- Thin-proxy dual-run для `/actions/request` или старых CRUD

</spec_lock>

<decisions>
## Implementation Decisions

### Gateway API surface
- **D-01:** Единый entrypoint `POST /v1/gateway/execute` с телом `tool_id`, `payload`, `idempotency_key` (и identity из auth); унифицированный ответ (result / deny / approval_required / NOT_IMPLEMENTED).
- **D-02:** Domain tools именуются стабильными ids (`initiative.create`, `initiative.list`, `project.link_initiative`, `cost.create`, …) — **не** зеркало URL-путей.
- **D-03:** URL-префикс версии **`/v1/gateway/...`** с Phase 4 (не «версия только в tool_id»).
- **D-04:** При `approval_required` — синхронный ответ с телом `{status: approval_required, approval_id, ...}` **без** выполнения side effect (паритет M1 PEP).

### Process topology
- **D-05:** Tool Gateway — **in-process** модуль в `uprava-core` (тот же FastAPI process).
- **D-06:** LiteLLM — **библиотека/клиент in-process** + опциональный external proxy URL из Settings; отдельный sidecar не обязателен.
- **D-07:** AgentRuntime (LangGraph) — **in-process** в core; checkpoint state в **Postgres**.
- **D-08:** Новых обязательных compose-сервисов в Phase 4 **нет** (API + существующий OPA).

### Owner UI migration
- **D-09:** Новый `apps/web/js/gateway.js` с `gatewayExecute(tool_id, payload, idempotency_key)` → `/v1/gateway/execute`; `apiFetch` только для health/auth/static.
- **D-10:** Явная таблица mapping UI-операций → tool ids (рядом с i18n / в JS module).
- **D-11:** OPA deny / `approval_required` — RU-строки из `ru.json`; при approval — deep link на карточку Approval.
- **D-12:** Каждая мутация и каждый логический read с клиента шлёт **новый UUID** `idempotency_key` (не session-wide; reads не кэшируют body по ключу).

### Agent credentials
- **D-13:** Opaque API token; в DB только **hash**; plaintext показывается **один раз** при issue.
- **D-14:** Credential **per-Agent** (`agent_id` FK); Runtime использует credential агента Task.
- **D-15:** Issue/revoke — Gateway tools `agent.credential.issue` / `agent.credential.revoke` **и** блок в static Owner UI (Agents list/card).
- **D-16:** Runtime → Gateway: header `Authorization: Bearer <agent_token>`; Gateway резолвит `subject.type=agent` (Owner Bearer остаётся отдельным).

### Runtime execution
- **D-17:** `runtime.start` (через Gateway) создаёт TaskRun и запускает graph **async** в том же process (asyncio task / эквивалент); HTTP сразу возвращает `task_run_id` + status.
- **D-18:** Checkpoint — Postgres (LangGraph Postgres checkpointer или таблица `task_run_checkpoints` — усмотрение researcher).
- **D-19:** `Task.status` двигает **только Core** через Gateway tools (например `task.transition` + существующий FSM); Runtime не пишет status SQL напрямую.
- **D-20:** External read в graph — **опциональная** ветка (`enable_external_read` в start payload или явный tool в plan); иначе skip.

### OPA ↔ domain tools
- **D-21:** Domain CRUD **не** раздувает §22 ids; OPA input = `tool_id` + `risk_class` (R0 read / R2 write) + resource scope + capabilities.
- **D-22:** Seed: Owner allow на domain R0/R2 + runtime.*; Agent allow на runtime + external read (+ model path as needed); Agent **deny** на Owner-only (credential issue, matrix promote, policy revoke).
- **D-23:** Domain reads (list/get) тоже через Gateway → OPA (R0); типичный Owner allow.

### Price table / COST-01 live
- **D-24:** Rates в **YAML/JSON конфиге репо** + env override (`MODEL_PRICES_PATH` / Settings); без Owner UI-редактора в Phase 4.
- **D-25:** `currency='RUB'` (как Phase 3 D-10); цены в minor-per-token (или per 1k) в RUB.
- **D-26:** Нет цены для model → skip attribution + metric; model call **не** блокируется (SPEC best-effort).

### Idempotency store
- **D-27:** Таблица Postgres `gateway_idempotency` (key, request_hash, status, result, created_at, subject).
- **D-28:** Retention **7 дней** (или Settings) + очистка; replay writes в окне.
- **D-29:** Concurrent same key in-flight → wait или **409 in progress**; **без** double execute.
- **D-30:** Reads: key обязателен; всегда fresh; без §41 cache/409 на «другой payload» (см. SPEC).

### Audit
- **D-31:** Pre + post audit/outbox на каждый execute (tool_id, subject, decision, idempotency_key, latency, result status) — паттерн Phase 2.
- **D-32:** Secrets redact; resource ids + payload **hash**; полный payload только под debug flag.

### OWNER_DIRECTED prep
- **D-33:** Сначала Gateway `task.create` (Owner или Agent с capability); затем `runtime.start` с `task_id` — start **не** автосоздаёт Task.
- **D-34:** `runtime.start` создаёт **TaskRun**; повторный start на already-running → 409/deny.

### §22 + Approvals
- **D-35:** Approve/Reject/list/get — только Gateway tools (`approval.approve`, `approval.reject`, …); прямые `/approvals/*` → **410**.
- **D-36:** Always-allow / revoke (Phase 2 D-16/D-17) сохраняются как Gateway tools `policy.always_allow` / `policy.revoke` (или эквивалент promote/revoke).
- **D-37:** §22 tool при approval_required: ответ D-04; side effect после Owner approve; Agent-инициированный путь → Runtime interrupt/resume.

### Claude's Discretion
- Точные имена всех tool ids (кроме принятых префиксов `initiative.*` / `runtime.*` / `approval.*` / `agent.credential.*`).
- Выбор LangGraph checkpointer library vs custom table.
- Механизм in-process async (asyncio.create_task vs lightweight thread pool) при условии D-17.
- Точная схема seed OPA/capabilities rows для R0/R2 domain tools.
- Формат YAML price table и metric name для skip-price.
- Fixture vs real allowlisted HTTP для external read tool в CI.

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Locked phase artifacts
- `.planning/phases/04-runtime-gateway-m2-m3/04-SPEC.md` — Locked requirements — MUST read before planning
- `.planning/REQUIREMENTS.md` — **PLT-03**, COST-01 (live feed)
- `.planning/ROADMAP.md` — Phase 4 goal
- `.planning/PROJECT.md` — authority = control plane; no Agent→side-effect bypass; interaction language = Russian

### Prior phase decisions
- `.planning/phases/02-governance-kernel-m1/02-CONTEXT.md` — OPA HTTP fail-closed; Approvals; D-09 health/read; M1 PEP (superseded by Gateway)
- `.planning/phases/03-initiative-domain/03-CONTEXT.md` — cost_attributions SoT; Owner UI i18n; task_id required; RUB minor

### Tech Spec / Bootstrap
- `spec/Uprava_TECHNICAL_SPEC_v0.2.md` §36 Tool Gateway pipeline
- `spec/Uprava_TECHNICAL_SPEC_v0.2.md` §37 Tool Registry
- `spec/Uprava_TECHNICAL_SPEC_v0.2.md` §38–§41 risk classes, execution SM, retry, **idempotency**
- `spec/Uprava_TECHNICAL_SPEC_v0.2.md` §43 OPA / §44 Capabilities
- `spec/Uprava_TECHNICAL_SPEC_v0.2.md` M3 Tool Gateway + §116 DoD Gateway
- `spec/Uprava_v0.2_Bootstrap_Specification.md` §14 Tool Gateway / §22 approval matrix
- `docs/adr/021-initiative-modes-coding-kernel.md` — runtime ≠ SoT; costs always-on

### Existing code
- `governance/policy_service.py` / `governance/policy_client/` — OPA client fail-closed
- `governance/protected_actions/registry.py` — §22 ACTION_TYPES + non-protected allowlist
- `apps/api/routes/actions.py` — current PEP (→ 410)
- `apps/api/routes/initiatives.py` / `apps/api/routes/api.py` — Owner CRUD (→ 410 / Gateway tools)
- `domain/initiatives/service.py` — cost attribution write path
- `domain/tasks/state_machine.py` — Task FSM / WAITING_APPROVAL
- `apps/web/js/auth.js`, `initiatives.js`, `approvals.js`, `i18n/ru.json` — UI to migrate
- `llm/`, `orchestration/langgraph/`, `domain/tools/` — empty package stubs to fill

</canonical_refs>

<code_context>
## Existing Code Insights

### Reusable Assets
- `PolicyService` + `OpaClient` — Gateway must call same fail-closed path before mutate
- `create_cost_attribution` / initiatives service — LiteLLM writer should reuse domain write (not raw SQL)
- Task FSM + Approvals entity — interrupt/resume and approval.approve tools
- Static `/ui` + `sessionStorage` Bearer — keep for Owner; add Agent token path separately
- Empty packages `llm/`, `orchestration/`, `domain/tools/` — intended homes

### Established Patterns
- Owner Bearer `require_owner` on routes — becomes Gateway identity resolution (Owner vs Agent)
- Audit + outbox on governance decisions — extend to Gateway pre/post
- i18n: zero user-facing literals in JS/HTML (`ru.json`)
- Money: integer `*_minor` + `currency='RUB'`

### Integration Points
- Replace mount of domain routers with Gateway router `/v1/gateway/execute`
- 410 stubs or removal for old CRUD + `/actions/request` + `/approvals` JSON
- UI pages call `gateway.js` instead of REST paths
- Runtime start hooks TaskRun + optional LiteLLM + optional external read tool via Gateway (same process)

</code_context>

<specifics>
## Specific Ideas

- Preferred tool id style examples: `initiative.create`, `runtime.start`, `approval.approve`, `agent.credential.issue`
- External read: Tech Spec M3 «one external read tool» — allowlisted HTTP GET or fixture adapter
- Concurrent idempotency: prefer no double-execute (409 in progress acceptable)

</specifics>

<deferred>
## Deferred Ideas

- LiteLLM as mandatory sidecar compose service — rejected for Phase 4; may revisit ops later
- Redis idempotency / Redis checkpoint — rejected; Postgres only for now
- JSON-RPC Gateway / path-mirrored tool ids — rejected
- Full §37 tool catalog executors — Phase 5+
- Telegram approval channel — Phase 6
- OpenHands vs orch-sidecar — Phase 5 (STATE open question)

None else — discussion stayed within phase scope

</deferred>

---

*Phase: 04-runtime-gateway-m2-m3*
*Context gathered: 2026-09-21*
