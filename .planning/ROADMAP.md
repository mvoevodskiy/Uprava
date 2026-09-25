# ROADMAP — Управа

## Current position

**Phase 7 execute complete** (2026-09-25) — 13/13 plans; Nyquist green; T-Bank commercial loop. Verification **human_needed** — Owner UAT: `07-HUMAN-UAT.md` (7 items). Next: fill `tbank_*` → live dual payment / kills / Finance / dogfood MR → `Принял` / `/gsd-verify-work 7`. Optional before live: `/gsd-code-review 7 --fix` (CR-01 Token bool).

## Phases

- [x] **Phase 0: M0 Control plane** - FastAPI, Postgres, Redis outbox, Task/TaskRun FSM, audit, Owner auth
- [x] **Phase 1: Variant A production spine** - Ansible core+data, LAN API, on-box backup/restore-test, kill switches ON
- [x] **Phase 2: Governance kernel (M1)** - OPA default-deny + Approval entity path for human gates (completed 2026-09-18)
- [x] **Phase 3: Initiative domain** - Initiatives, pipeline profiles, cost attributions (INIT/COST) (completed 2026-09-21)
- [x] **Phase 4: Runtime & Gateway (M2–M3)** - LangGraph runtime, LiteLLM accounting, Tool Gateway + OPA (completed 2026-09-22, UAT 6/6)
- [x] **Phase 5: Shared coding kernel (M4+)** - Workers, coding adapter, preview, pathGuard, MR gates (completed 2026-09-24)
- [x] **Phase 6: Channels & shop intake (M5)** - Telegram approvals + intake UX via Gateway (completed 2026-09-24; UAT 2026-09-25)
- [x] **Phase 7: Autonomous commercial loop** - Opportunity→sales→DELIVERY + commercial AI Cost Ratio (completed 2026-09-25)

## Phase Details

### Phase 0: M0 Control plane ✅

**Goal:** FastAPI control plane with Postgres, Redis outbox, Task/TaskRun FSM, audit, Owner auth; modes 1–4 + CLIENT_DELIVERY + coding kernel + always-on cost locked in specs.
**Depends on:** Nothing
**Plans:** shipped (initial commit)

### Phase 1: Variant A production spine ✅

**Goal:** Deploy M0 on uprava-core + uprava-data with backups/restore-test and kill switches ON; EDGE nginx cutover documented for Owner.
**Depends on:** Phase 0
**Requirements:** PLT-01
**Plans:** 2 plans complete

Plans:

- [x] 01-01: Ansible inventory, roles, compose, secrets, prep playbook
- [x] 01-02: Internal Variant A deploy (Postgres/Redis/API, backup restore-test)

### Phase 2: Governance kernel (M1) ✅

**Goal:** OPA default-deny wired to protected actions; Approval entity path for human gates (foundation for coding merge gates).
**Depends on:** Phase 1
**Requirements:** PLT-02
**Success Criteria** (what must be TRUE):

  1. Protected actions are denied by default unless an OPA policy allows them
  2. An Approval entity exists and can gate a protected action until human decision
  3. Audit trail records allow/deny and approval outcomes

**Plans:** 8/8 plans complete

Plans:
**Wave 1**

- [x] 02-01-PLAN.md — Nyquist Wave 0 test stubs + mock OPA fixtures
- [x] 02-02-PLAN.md — Governance schema/models + blocking alembic upgrade
- [x] 02-03-PLAN.md — OPA Rego + compose service + Settings.opa_url

**Wave 2** *(blocked on Wave 1 completion)*

- [x] 02-04-PLAN.md — PolicyClient fail-closed + hard-kill PolicyService

**Wave 3** *(blocked on Wave 2 completion)*

- [x] 02-05-PLAN.md — §22 DB seed + Approval engine + promote/revoke

**Wave 4** *(blocked on Wave 3 completion)*

- [x] 02-06-PLAN.md — PEP/Approvals/Policies HTTP APIs + integration tests

**Wave 5** *(blocked on Wave 4 completion)*

- [x] 02-07-PLAN.md — Owner Approvals static UI per UI-SPEC

**Wave 6** *(blocked on Wave 5 completion)*

- [x] 02-08-PLAN.md — Ansible/OPA deploy wiring + startup seed/sync

### Phase 3: Initiative domain ✅

**Goal:** Domain tables for initiatives, pipeline profiles, stages, cost attributions with CLIENT_DELIVERY + client_source and portfolio isolation.
**Depends on:** Phase 2
**Requirements:** INIT-01, INIT-02, INIT-03, INIT-04, COST-01, COST-02, COST-03
**Success Criteria** (what must be TRUE):

  1. Initiatives can be created with types including CLIENT_DELIVERY and client_source
  2. Development cost is attributed on Task/TaskRun for all types
  3. Owner-directed spend is excluded from commercial AI Cost Ratio signals

**Plans:** 6/6 plans complete
**Completed:** 2026-09-21 (automated verify + Owner UAT pass)

Plans:

**Wave 0**

- [x] 03-01-PLAN.md — Nyquist Wave 0 stubs (enums, aggregate, profile, i18n, integration)

**Wave 1** *(blocked on Wave 0)*

- [x] 03-02-PLAN.md — Alembic 0003 + models/enums + seed PipelineProfiles

**Wave 2** *(blocked on Wave 1)*

- [x] 03-03-PLAN.md — Domain services (create, profile, cost, commercial aggregate)

**Wave 3** *(blocked on Wave 2)*

- [x] 03-04-PLAN.md — Owner Bearer HTTP APIs (initiatives, costs, economics, link)

**Wave 4** *(blocked on Wave 3)*

- [x] 03-05-PLAN.md — Owner static UI + ru.json i18n migration

**Wave 5** *(blocked on Wave 4)*

- [x] 03-06-PLAN.md — Unskip/green Nyquist + M0 regression + VALIDATION sign-off

### Phase 4: Runtime & Gateway (M2–M3)

**Goal:** LangGraph as AgentRuntime only (not SoT); LiteLLM accounting feeds COST-01; Tool Gateway + OPA on all side effects.
**Depends on:** Phase 3
**Requirements:** PLT-03, COST-01
**Success Criteria** (what must be TRUE):

  1. OWNER_DIRECTED TaskRun runs via LangGraph with ≥1 LiteLLM completion; Task.status only via Core/Gateway
  2. Domain JSON and side effects only through Tool Gateway + OPA; former Owner CRUD and `/actions/request` return 410
  3. Live model completions attribute COST-01 (`kind=model`) best-effort from YAML RUB prices

**Plans:** 12/12 plans complete

Plans:

**Wave 0**

- [x] 04-01-PLAN.md — Nyquist Wave 0 stubs + conftest helpers

**Wave 1** *(blocked on Wave 0)*

- [x] 04-02-PLAN.md — Package verify + pinned deps + Alembic 0004 + price YAML

**Wave 2** *(blocked on Wave 1)*

- [x] 04-03-PLAN.md — Gateway core pipeline + idempotency + evaluate_tool

**Wave 3** *(blocked on Wave 2)*

- [x] 04-04-PLAN.md — Domain executors + registry wiring

**Wave 4** *(blocked on Wave 3)*

- [x] 04-10-PLAN.md — OPA seed + 410 Gone + M0/M1/M2 test rewrites

**Wave 5** *(blocked on Wave 4)*

- [x] 04-05-PLAN.md — Agent credentials + subject.type=agent

**Wave 6** *(blocked on Wave 5; 06 ∥ 08)*

- [x] 04-06-PLAN.md — LiteLLM + YAML pricing + best-effort COST-01 writer
- [x] 04-08-PLAN.md — Owner UI gateway.js + Agents page

**Wave 7** *(blocked on Wave 6 / 04-06)*

- [x] 04-07-PLAN.md — LangGraph OWNER_DIRECTED + external read

**Wave 8** *(blocked on Wave 7 + 04-08)*

- [x] 04-09-PLAN.md — §22 Gateway tools + interrupt/resume + Nyquist green

**Gap closure Wave 1** *(UAT diagnosed 2026-09-22; 11 ∥ 12)*

- [x] 04-11-PLAN.md — Auth UX: «Сменить токен» on Gateway deny
- [x] 04-12-PLAN.md — OPA force-recreate + real-Rego owner_gateway test

### Phase 5: Shared coding kernel (M4+) ✅

**Goal:** Workers + sandbox; coding runtime adapter; preview ports/TTL/quotas; pathGuard; MR/review/merge → Approvals + Core transitions.
**Depends on:** Phase 4
**Requirements:** CODE-01, CODE-02, CODE-03, CODE-04, CODE-05, PLT-04
**Plans:** 15/15 plans complete
**Nyquist:** signed 2026-09-24 (`05-VALIDATION.md` nyquist_compliant true; 141 passed / 3 deselected)

Plans:
**Wave 1**

- [x] 05-01-PLAN.md — Nyquist Wave 0 stubs (CODE/PLT)
- [x] 05-02-PLAN.md — Disks partition + wipe/rename vm212–215
- [x] 05-03-PLAN.md — Inventory + firewall workers↛data (PLT-04)
- [x] 05-06-PLAN.md — Alembic jobs/previews/SecretReference + worker_prices

**Wave 2** *(blocked on Wave 1 completion)*

- [x] 05-04-PLAN.md — GitLab CE Omnibus on uprava-git (CODE-05)

**Wave 3** *(blocked on Wave 2 completion)*

- [x] 05-05-PLAN.md — Podman workers + staging nginx + observe scrape

**Wave 4** *(blocked on Wave 3 completion)*

- [x] 05-07-PLAN.md — WC + stub + Core client + artifact volume API (D-14)

**Wave 5** *(blocked on Wave 4 completion)*

- [x] 05-08-PLAN.md — Gateway coding tools + OPA + kill switches

**Wave 6** *(blocked on Wave 5 completion)*

- [x] 05-09-PLAN.md — Orch pathGuard/ports/preview on staging (CODE-03)

**Wave 7** *(blocked on Wave 6 completion)*

- [x] 05-10-PLAN.md — GitLab ephemeral tokens + MR trusted adapter
- [x] 05-11-PLAN.md — OpenHands + browser sandbox profiles

**Wave 8** *(blocked on Wave 7 completion)*

- [x] 05-12-PLAN.md — Merge Approvals + worker COST-01

**Wave 9** *(blocked on Wave 8 completion)*

- [x] 05-13-PLAN.md — LangGraph OWNER_DIRECTED + CLIENT_DELIVERY coding

**Wave 10** *(blocked on Wave 9 completion)*

- [x] 05-14-PLAN.md — Owner UI coding.html (UI-SPEC)

**Wave 11** *(blocked on Wave 10 completion)*

- [x] 05-15-PLAN.md — Nyquist unskip + VALIDATION sign-off

### Phase 6: Channels & shop intake (M5)

**Goal:** Owner получает Telegram и VK как полноценные каналы (паритет): approval cards → Core Approval SoT, shop wizard OWNER_DIRECTED/CLIENT_DELIVERY через Gateway, alerts + configurable daily brief, Owner UI «Каналы» + «CEO Chat»; messenger side effects только через Gateway; webhook на EDGE `https://uprava-dev.mp.aaa0.ru`.
**Depends on:** Phase 5
**Requirements:** CHAT-01, CHAT-02, CHAT-03
**Plans:** 11/11 plans complete

Plans:
**Wave 1**

- [x] 06-01-PLAN.md — Wave 0 Nyquist stubs + VALIDATION map
- [x] 06-02-PLAN.md — Alembic 0006 schema + Settings/SOPS + blocking migrate

**Wave 2** *(blocked on Wave 1 completion)*

- [x] 06-03-PLAN.md — Channel Protocol + Telegram/VK httpx adapters

**Wave 3** *(blocked on Wave 2 completion)*

- [x] 06-04-PLAN.md — Gateway telegram.send/vk.send + OPA + allowlist + kills (CHAT-03)

**Wave 4** *(blocked on Wave 3 completion)*

- [x] 06-05-PLAN.md — Public webhooks + opaque callbacks + allowlist gate

**Wave 5** *(blocked on Wave 4 completion)*

- [x] 06-06-PLAN.md — Approval cards + Approve/Reject SoT + §46 race (CHAT-01, VK)

**Wave 6** *(blocked on Wave 5 completion)*

- [x] 06-07-PLAN.md — Shop wizard OWNER_DIRECTED/CLIENT_DELIVERY (CHAT-02)

**Wave 7** *(blocked on Wave 6 completion)*

- [x] 06-08-PLAN.md — Configurable brief tick + approval alerts

**Wave 8** *(blocked on Wave 7 completion)*

- [x] 06-09-PLAN.md — CEO Chat Gateway/Runtime + history

**Wave 9** *(blocked on Wave 8 completion)*

- [x] 06-10-PLAN.md — Owner UI channels.html + ceo-chat.html

**Wave 10** *(blocked on Wave 9 completion)*

- [x] 06-11-PLAN.md — Nyquist sign-off + ops + close backlog 999.1

### Phase 7: Autonomous commercial loop

**Goal:** Opportunity → sales → DELIVERY via same coding kernel; AI Cost Ratio & stop-loss on commercial portfolio only.
**Depends on:** Phase 6
**Plans:** 13/13 plans complete

Plans:

**Wave 0**

- [x] 07-01-PLAN.md — Nyquist Wave 0 stubs + fixtures/smoke/hard_kill + PyJWT + VALIDATION map

**Wave 1**

- [x] 07-02-PLAN.md — Alembic 0007 + commercial profiles + Settings/secrets wiring

**Wave 2**

- [x] 07-03-PLAN.md — T-Bank adapter + payments ledger domain

**Wave 3**

- [x] 07-04-PLAN.md — Gateway payment.* + disable_payments OPA

**Wave 4**

- [x] 07-05-PLAN.md — Payment webhook T-Bank (EDGE) + dual smoke scaffolding
- [x] 07-06-PLAN.md — §16 sales adapters + outbound kill

**Wave 5**

- [x] 07-07-PLAN.md — Full §29 commercial orchestrator + sales.py + research/debate + runtime unlock

**Wave 6**

- [x] 07-08-PLAN.md — Payment→DELIVERY gate + child CLIENT_DELIVERY + child smoke
- [x] 07-09-PLAN.md — Ratio aggregate + economics.* Gateway tools

**Wave 7**

- [x] 07-13-PLAN.md — Stop-loss hard-block + proposals + proposal.* tools

**Wave 8**

- [x] 07-10-PLAN.md — Finance UI (UI-SPEC §15.1)
- [x] 07-11-PLAN.md — Runnable dogfood path (999.2 absorb)

**Wave 9**

- [x] 07-12-PLAN.md — Nyquist unskip + VALIDATION sign-off + dual smoke finalize

## Backlog (999.x)

- ~~999.1 VK transport parity for shop intake~~ — **closed / absorbed by Phase 6** (2026-09-24; TG+VK parity in CHAT-01/02/03)
- ~~999.2 Dogfood Управа self-mod via INTERNAL_CAPABILITY + coding kernel~~ — **closed / absorbed by Phase 7** (2026-09-25; SPEC-18 dogfood via commercial loop + coding kernel + Owner MR Approval — see `docs/ops/dogfood-m7.md`; not a separate INTERNAL_CAPABILITY DoD)
- 999.3 Contract/billing depth for CLIENT_DELIVERY agency mode
- 999.4 Owner Initiatives list: pagination + filter (UAT Phase 3 — вне минимального list/create/card)
- 999.5 Owner UI polish from Phase 4 UI-REVIEW (17/24) — credential badges, token-gate copy, mobile nav
- 999.6 Revisit optional agent/planning tooling (Graphify, intel maps, CodeGraph) after all active phases
- 999.7 External partner-funded initiative type (full ops stack on partner)

### Phase 999.4: Owner Initiatives list pagination and filters (BACKLOG)

**Goal:** Постраничный список инициатив с навигацией и фильтром (тип / статус / поиск по названию), когда портфель станет рабочим, а не UAT/тестовым.
**Requirements:** TBD
**Plans:** 0 plans
**Source:** Owner UAT Phase 3 (2026-09-21) — отклонено для текущей фазы как out of scope минимального UI.

Plans:

- [ ] TBD (promote with /gsd:review-backlog when ready)

### Phase 999.5: Owner UI polish — Phase 4 UI-REVIEW (BACKLOG)

**Goal:** Закрыть top-3 из `04-UI-REVIEW.md` (17/24): (1) badge статуса credentials на каждой строке списка агентов; (2) корректный token-gate copy на Агентах и Политиках (`common.tokenBodyAgents` / `common.tokenBodyPolicies`); (3) mobile nav без обрезки «Агенты». Опционально minors: `#fafafa` → token, accent на secondary banner links, `.actions` → `.btn-row`, loading/skeleton на list/detail.
**Requirements:** TBD
**Plans:** 0 plans
**Source:** `/gsd-ui-review 4` (2026-09-22) — не блокеры Phase 5; polish вне Runtime/Gateway scope.

Plans:

- [ ] TBD (promote with /gsd:review-backlog when ready)

### Phase 999.6: Revisit optional agent/planning tooling (BACKLOG)

**Goal:** После завершения активных фаз roadmap (через Phase 7) заново оценить, включать ли опциональные инструменты навигации/индексации для агентов и планирования — **не** как продуктовые зависимости Управы.
**Requirements:** TBD (ops/DX only)
**Plans:** 0 plans
**Source:** Owner prep Phase 5 (2026-09-23) — analysis in `05-OWNER-PREP.md` §7: Graphify/intel/CodeGraph **not mandatory** for Phase 5 DoD; revisit post-milestone.
**Trigger:** All of Phases 5–7 complete (or milestone archive); Owner asks `/gsd:review-backlog`.

**Candidate tools to re-evaluate (checklist):**

| Tool | Role | Default now |
|------|------|-------------|
| GSD Graphify (`/gsd:graphify`) | Project knowledge graph in `.planning/graphs/` | Off (`graphify.enabled` absent/false) |
| GSD intel / `map-codebase` index | JSON codebase index for agent queries | Off / unused as gate |
| Cursor CodeGraph (MCP) | IDE AST symbol graph for agent reads | Optional IDE convenience |
| Related: Context7 / doc MCP helpers | Library docs lookup for agents | Optional when researching deps |
| Explicitly **out of this backlog item** | LangGraph (product runtime — already shipped); product vector/KG DB (bootstrap forbids until proven need) | N/A |

**Decision criteria when promoting:** planning friction on large monorepo; agent token cost vs index freshness; no impact on Worker/GitLab/OpenHands acceptance.

Plans:

- [ ] TBD (promote with /gsd:review-backlog when ready)

### Phase 999.7: External partner-funded initiative type (BACKLOG)

**Goal:** Новый тип инициативы для внешнего проекта с внешним финансированием: партнёр предлагает идею и готов вложиться; в Управе создаётся проект, Owner получает долю от работы; **вся операционная обвязка** (серверы, доступы к сервисам, банки, эквайринг и т.п. — не только отдельные счета) ложится на партнёра. Управа даёт orchestration/coding kernel и учёт доли, без принятия на себя ops-стека продукта.
**Requirements:** TBD (новый `initiative_type` + модель доли/финансирования + границы «что наше / что партнёра»; не путать с `CLIENT_DELIVERY` agency и с `OWNER_SPONSORED_COMMERCIAL`)
**Plans:** 0 plans
**Source:** Owner capture (2026-09-24) — расширение портфеля режимов за пределы текущих пяти типов Phase 3.
**Distinct from:**

- `CLIENT_DELIVERY` — агентская поставка клиенту (заказ/маржа/acceptance)
- `OWNER_SPONSORED_COMMERCIAL` — коммерция на инфраструктуре/финансировании Owner
- Обычный multi-account — недостаточно: здесь изолирован весь ops-контур партнёра

Plans:

- [ ] TBD (promote with /gsd:review-backlog when ready)

## Success criteria (near-term)

1. Specs + ADR-021 + GSD planning agree on modes/kernel/costs
2. Variant A running with healthy backup/restore
3. Next schema migration can add Initiative without breaking M0 Task model

---
*Last updated: 2026-09-24 (backlog 999.7 — partner-funded external initiative type)*
