# Phase 4: Runtime & Gateway (M2–M3) — Specification

**Created:** 2026-09-21
**Ambiguity score:** 0.04 (gate: ≤ 0.20)
**Requirements:** 12 locked

## Goal

Появляется рабочий LangGraph AgentRuntime (не SoT): OWNER_DIRECTED TaskRun с model-вызовами через LiteLLM (best-effort COST-01), Tool Gateway как единственная точка доменного JSON и side effects (OPA + idempotency), Owner Web UI на Gateway; прямые Owner CRUD и `POST /actions/request` уходят в 410 Gone.

## Background

Phase 1–3 дали spine (`projects`/`tasks`/`task_runs`), OPA PEP (`POST /actions/request` + Approvals), Initiative domain и ручной/API write в `cost_attributions`. В коде **нет** LiteLLM, LangGraph runtime, Tool Gateway, tool registry, Agent credentials. Owner UI и Bearer CRUD (`/initiatives`, `/projects`, `/tasks`, …) ходят мимо Gateway; M1 явно отложил OPA на CRUD до Phase 4 (PLT-03). Phase 5 — coding kernel; Phase 6 — Telegram/intake; полный Tech Spec §110 E2E — вне этой фазы.

## Requirements

1. **AgentRuntime (LangGraph, not SoT)**: Runtime ведёт исполнение TaskRun и **не** является источником истины для статусов Task/Initiative.
   - Current: нет пакета/сервиса AgentRuntime; Task status меняется только Core/API
   - Target: интерфейс start / resume / cancel / inspect; одна реализованная LangGraph-программа для `OWNER_DIRECTED`; Runtime **не** пишет `Task.status` / Initiative status напрямую — только Core (через Gateway-approved transitions)
   - Acceptance: интеграционный тест: start TaskRun → inspect показывает running/completed; прямой вызов Runtime API не меняет `tasks.status` без прохождения Core/Gateway; cancel останавливает run и отражается в inspect

2. **OWNER_DIRECTED happy path**: Минимальный «done» flow без coding/Telegram.
   - Current: нет graph-flow
   - Target: start TaskRun → ≥1 model call через LiteLLM → опционально один external read tool через Gateway → resume / cancel / inspect; для прочих `initiative_type` тот же контракт start/resume/cancel/inspect отвечает явным `unsupported` (не silent no-op)
   - Acceptance: E2E/integration: OWNER_DIRECTED проходит start→model→(optional read)→inspect; start для non-OWNER_DIRECTED → документированный unsupported/4xx; §110 полный E2E (coding/Telegram/self-mod) не требуется

3. **LiteLLM → COST-01 (best-effort)**: Каждый успешный model completion атрибутируется в `cost_attributions`.
   - Current: только ручной/API POST costs; live writer нет
   - Target: на каждый успешный completion — одна строка `kind=model` с `task_id` + `initiative_id` (+ `project_id` если linked); `amount_minor` = usage × configured price table; нет цены для model → skip write + metric/log (вызов модели **не** блокируется); сбой учёта ≠ fail model call
   - Acceptance: тест: N completions → N model attributions (при наличии price); без price → completions успешны, attributions не обязаны появиться, есть наблюдаемый skip signal; падение writer не роняет successful completion

4. **Tool Gateway mandatory boundary (PLT-03)**: Единая точка доменного JSON и внешних side effects.
   - Current: Owner CRUD без OPA; PEP только `/actions/request`
   - Target: все доменные reads/writes (initiative/project/task/cost/approvals/policies/§22/…) исполняются только как Gateway tool-actions → schema → identity → OPA → … → executor; агентские side effects не обходят Gateway
   - Acceptance: интеграционный тест: успешная доменная мутация через Gateway+OPA allow; вызов без Gateway/с deny → нет изменения SoT; Agent не может выполнить EXTERNAL_WRITE мимо Gateway

5. **Прямые Owner JSON-маршруты → 410 Gone**: Ломающий переход на Gateway-only clients.
   - Current: `POST/GET/PATCH /initiatives`, `/projects`, `/tasks`, costs, … живы
   - Target: эти доменные REST-мутации и доменные JSON GET **удалены или отвечают 410 Gone**; клиенты (включая Web UI) используют только Gateway
   - Acceptance: прямой `POST /initiatives` (и аналоги из прежнего Owner CRUD surface) → 410/404; тот же use-case через Gateway → success при allow

6. **Allowlist вне Gateway**: Ops и статика не запираются в Gateway.
   - Current: `/health/*`, `/version`, `/ui/*` non-protected
   - Target: остаются прямыми: `GET /health/live`, `GET /health/ready`, `GET /version`, static `GET /ui/*`, auth bootstrap; **не** являются обходом для доменных данных
   - Acceptance: health/version/ui assets доступны без Gateway tool call; доменный JSON list/get без Gateway недоступен (410 или deny)

7. **`POST /actions/request` → 410 Gone**: Один PEP path = Gateway.
   - Current: M1 PEP entry
   - Target: жёстко 410 Gone (не thin proxy dual-run); §22 / approval-gated действия — только Gateway tools
   - Acceptance: `POST /actions/request` → 410; эквивалентный §22 action через Gateway проходит тот же OPA/approval контур

8. **Tool Registry + executable set**: Каркас registry; execute только Phase-4 набор.
   - Current: есть §22 `ACTION_TYPES` в code registry; нет Tool Gateway registry/executors
   - Target: registry metadata API/модель; **executable**: (a) domain CRUD-эквиваленты бывшего Owner API (initiative/project/task/cost/link/economics/…), (b) runtime start/resume/cancel/inspect, (c) один safe external read tool (allowlisted HTTP GET или fixture adapter), (d) все §22 `action_type` как отдельные Gateway tools; coding/Telegram/docker/git-write → stub `NOT_IMPLEMENTED` или отсутствуют в enabled set
   - Acceptance: вызов enabled Phase-4 tool → execute; вызов coding/Telegram tool → `NOT_IMPLEMENTED`/disabled без side effect; список §22 types из `ACTION_TYPES` покрыт Gateway tool ids

9. **Idempotency**: Writes по Tech Spec §41; reads — ключ обязателен, семантика упрощена.
   - Current: нет idempotency store для Gateway
   - Target: mutating/side-effect Gateway commands: `idempotency_key` обязателен; same key+payload → prior result; same key+different payload → `409 Conflict`; хранение key/hash/status/result. Чистые reads: `idempotency_key` обязателен (иначе 400), результат **всегда fresh**, ключ аудируется; не применять жёсткий 409 replay-cache как у writes
   - Acceptance: тест write replay; тест write key conflict → 409; read без key → 400; два read с одним key возвращают актуальные данные (не обязательно cached body)

10. **Identities: Owner + Agent**: OPA различает principals; Agent credentials persist.
    - Current: только Owner Bearer
    - Target: Gateway/OPA input содержит `subject.type` ∈ {owner, agent} (+ `agent_id` / `task_run_id`); persisted Agent credentials в DB; Runtime предъявляет Agent credential; Owner API/UI выпускает и отзывает credential; revoke → последующие Agent вызовы deny; Owner Bearer ≠ Agent credential
    - Acceptance: тест: Agent deny на Owner-only tool; Owner allow; после revoke Agent → deny; issue credential через Owner API/UI создаёт usable credential

11. **Owner Web UI на Gateway**: UI обязан работать после снятия прямых CRUD.
    - Current: `apps/web` → прямые REST (`apiFetch` на `/initiatives` и т.д.)
    - Target: Initiatives/Approvals/прочий Owner UI вызывает только Gateway (плюс allowlisted static/auth); сценарии Phase 3 (list/create/card/costs/link) проходят через Gateway
    - Acceptance: ручной/UAT или e2e: создать initiative + cost + link project из UI после 410 на старых REST; approvals approve/reject через Gateway tools

12. **External read tool (M3)**: Один безопасный external read в executable set.
    - Current: нет
    - Target: один tool (allowlisted HTTP GET или fixture adapter), путь только через Gateway+OPA; UNKNOWN handling для оборванного внешнего вызова по state machine Tech Spec
    - Acceptance: allow → результат в run/audit; deny → нет внешнего вызова; симулированный break → статус UNKNOWN (или эквивалент), без тихого SUCCESS

## Boundaries

**In scope:**
- LangGraph AgentRuntime: start/resume/cancel/inspect; OWNER_DIRECTED graph; not-SoT для Task status
- LiteLLM integration + best-effort per-completion `cost_attributions` (kind=model) + price table config
- Tool Gateway pipeline (validate → identity → OPA → approval lookup → idempotency → audit → execute)
- Tool registry + Phase-4 executable tools (domain CRUD equivalents, runtime, one external read, all §22 action_types)
- 410 Gone на бывшие доменные Owner JSON routes и на `POST /actions/request`
- Allowlist: health, version, static `/ui/*`, auth bootstrap
- Agent credential persistence + Owner issue/revoke API/UI
- Миграция Owner Web UI на Gateway
- Интеграционные тесты трёх столпов + 410 + idempotency + identity deny

**Out of scope:**
- Coding kernel / workers / sandbox / preview ports / pathGuard — Phase 5
- Telegram / VK / shop intake / messenger side effects — Phase 6 (CHAT-*); tools stub only
- AI Cost Ratio kill/scale автоматика и CFO dashboards — Phase 7
- Полный Tech Spec §110 E2E (coding job, candidate/staging/self-mod, Telegram approve) — вне Phase 4
- Реализация всех tools каталога §37 (git PR, docker, …) — только registry stubs / NOT_IMPLEMENTED
- Fail-closed model calls при сбое accounting — отвергнуто (best-effort)
- Thin-proxy dual-run для `/actions/request` или старых CRUD — отвергнуто (410)

## Constraints

- SoT остаётся Postgres + Core; LangGraph = runtime only
- Authz: OPA default-deny; Gateway не обходится MCP/adapters
- Деньги: Decimal/minor units; pricing из конфига price table
- Interaction language: Owner UI copy — русский; API/tool ids — английский
- Idempotency store обязателен для mutating Gateway commands
- Platform: Python ≥3.12, FastAPI, PostgreSQL (совместимо с Variant A)

## Acceptance Criteria

- [ ] OWNER_DIRECTED: start TaskRun → ≥1 LiteLLM completion → inspect; optional external read через Gateway
- [ ] Runtime не коммитит `Task.status` сам; статус меняется только Core/Gateway-approved path
- [ ] Non-OWNER_DIRECTED start → явный `unsupported`/4xx
- [ ] N successful completions при наличии price → N `cost_attributions` kind=model; без price → skip+metric, model не падает
- [ ] Доменный JSON только через Gateway; прямые `/initiatives|/projects|/tasks|…` → 410
- [ ] `POST /actions/request` → 410; §22 actions доступны как Gateway tools
- [ ] `/health/*`, `/version`, static `/ui/*`, auth bootstrap работают без Gateway
- [ ] Coding/Telegram tools → NOT_IMPLEMENTED/disabled без side effect
- [ ] Mutating idempotency: replay + 409 on payload conflict; reads требуют key, всегда fresh
- [ ] Owner vs Agent OPA; persisted credentials; issue/revoke через Owner API/UI; после revoke Agent → deny
- [ ] Owner Web UI: initiative create/list/card/costs/link и approvals через Gateway
- [ ] Один external read tool: allow/deny/UNKNOWN покрыты тестами
- [ ] PLT-03: нет успешного EXTERNAL_WRITE / доменной мутации мимо Gateway

## Ambiguity Report

| Dimension            | Score | Min   | Status | Notes |
|----------------------|-------|-------|--------|-------|
| Goal Clarity         | 0.98  | 0.75  | ✓      | Три столпа + 410 + UI + identities |
| Boundary Clarity     | 0.96  | 0.70  | ✓      | Coding/Telegram/§110/kill-scale out |
| Constraint Clarity   | 0.95  | 0.65  | ✓      | Best-effort cost; §41 writes; read keys |
| Acceptance Criteria  | 0.95  | 0.70  | ✓      | Pass/fail на runtime/Gateway/cost/UI |
| **Ambiguity**        | 0.04  | ≤0.20 | ✓      | Gate passed (round 9 + flow lock) |

## Interview Log

| Round | Perspective      | Question summary | Decision locked |
|-------|------------------|------------------|-----------------|
| 1     | Researcher       | MVP объём? | Все три столпа: Runtime + LiteLLM + Gateway (без coding/Telegram) |
| 1     | Researcher       | LangGraph deliverable? | Рабочий min runtime → TaskRun; Task status только Core |
| 1     | Researcher       | «All side effects»? | Жёстко: любые мутации включая Owner CRUD через Gateway |
| 2     | Simplifier       | Owner CRUD meaning? | Только Gateway API; прямые мутации убираются |
| 2     | Simplifier       | Cut 50% Gateway? | Не режем |
| 2     | Simplifier       | LiteLLM must-write? | Best-effort (не fail-closed) |
| 3     | Boundary Keeper  | Out of scope + UI? | Coding/Telegram/kill-scale out; UI обязан на Gateway |
| 3     | Boundary Keeper  | Reads через Gateway? | Сначала «всё»; уточнено в R4 |
| 3     | Boundary Keeper  | Done package? | Столпы + idempotency + registry (уточнено R4–R5) |
| 4     | Failure Analyst  | Full tool catalog? | Registry + execute только Phase-4; coding/Telegram stub |
| 4     | Failure Analyst  | Lockout exceptions? | Allowlist health/version/static UI/auth; доменный JSON → Gateway |
| 4     | Failure Analyst  | Idempotency scope? | Сначала все calls; уточнено R5 |
| 5     | Seed Closer      | Судьба REST? | 410 Gone; UI только Gateway |
| 5     | Seed Closer      | Idempotency reads? | Key обязателен; fresh+audit; не §41 cache/409 |
| 5     | Seed Closer      | Ещё в SPEC? | Runtime ≠ Task.status; закрытый tool list |
| 6     | Seed Closer      | Identity? | Owner Bearer + Agent principal в OPA |
| 6     | Seed Closer      | `/actions/request`? | Слить в Gateway (позже: 410) |
| 6     | Seed Closer      | §110 E2E? | Вне Phase 4 |
| 7     | Seed Closer      | Min flow? | OWNER_DIRECTED: N model + optional external read + resume/cancel/inspect |
| 7     | Seed Closer      | Agent principal depth? | OPA claims + persisted credentials в DB |
| 7     | Seed Closer      | External read? | Один safe read (M3) |
| 8     | Seed Closer      | Cost grain? | 1 attribution / successful completion |
| 8     | Seed Closer      | Credentials UX? | Issue/revoke Owner API/UI |
| 8     | Seed Closer      | Tool list? | Domain + runtime + 1 read + все §22 action_types |
| 9     | Seed Closer      | `/actions/request` final? | 410 Gone |
| 9     | Seed Closer      | Pricing? | usage × price table; no price → skip+metric |
| 9     | Seed Closer      | Other initiative types? | Контракт общий; реализован только OWNER_DIRECTED → unsupported |
| —     | Gate             | Positive flow lock | OWNER_DIRECTED path (после исключения §110) |

---

*Phase: 04-runtime-gateway-m2-m3*
*Spec created: 2026-09-21*
*Next step: /gsd:discuss-phase 4 — implementation decisions (how to build what's specified above)*
