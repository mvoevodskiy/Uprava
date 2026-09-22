# Phase 5: Shared coding kernel (M4+) — Specification

**Created:** 2026-09-22
**Amended:** 2026-09-22 — forge lock **A**: GitLab CE self-hosted (supersedes discuss «GitFlic only»)
**Ambiguity score:** 0.06 (gate: ≤ 0.20)
**Requirements:** 17 locked

## Goal

Появляется shared coding kernel на trust zone Workers/Staging: Worker Controller + sandbox (без DinD) + OpenHands coding path + replaceable stub adapter + Node orch-механики (после re-review mvOrchestration), preview на LAN, pathGuard/port allocator/TTL/quotas, browser job, MR/acceptance → Core Approvals, cost worker/infra, Ansible на `uprava-workers` / `uprava-staging` / `uprava-observe` / **`uprava-git` (GitLab CE)**; статусы Task коммитит только Core через Gateway; старт coding job — из LangGraph.

## Background

Phase 4 закрыла LangGraph AgentRuntime (not SoT), LiteLLM → COST-01 (`kind=model`), Tool Gateway + OPA, Agent credentials, Owner UI на Gateway. В registry `coding.execute` и родственные tools — `NOT_IMPLEMENTED`. Каталог `workers/` — только `.gitkeep`. Ansible: `uprava_disable_workers=true`, `uprava_enable_coding_workers=false`. Inventory — только `uprava-core` / `uprava-data`. Pipeline seed уже знает `coding_kernel: shared` и `preview.ttl_hours`, но runtime/preview/pathGuard отсутствуют. Approvals (Phase 2) — фундамент для merge gates. Последующие фазы (6 Telegram, 7 commercial loop, backlog dogfood/self-mod) **потребляют** kernel и не достраивают OpenHands/orch с нуля — поэтому Phase 5 закрывает полную механику M4 DoD (§115) + CODE-01…05 + PLT-04.

## Requirements

1. **Shared kernel path (CODE-01)**: Один контур IMPLEMENTATION → QA → [PREVIEW] → ACCEPTANCE/DELIVERY для всех `initiative_type`, без отдельного coding stack на тип.
   - Current: стадии в PipelineProfile seed; нет исполнения coding/QA/preview
   - Target: один kernel capability stack; обвязка стадий может отличаться, путь разработки — общий
   - Acceptance: один и тот же Gateway/Worker coding path успешно проходит для ≥2 разных `initiative_type` (например OWNER_DIRECTED и CLIENT_DELIVERY) на фикстурных репо

2. **Replaceable coding runtime (CODE-02)**: OpenHands — полный coding path; явный Protocol/adapter; второй stub-adapter в executable set на том же job contract.
   - Current: нет coding adapter; OpenHands не подключён; `coding.execute` → NOT_IMPLEMENTED
   - Target: OpenHands выполняет coding job (workspace path-guarded → patch/commit/MR/artifact); Protocol позволяет заменить runtime; stub-adapter проходит Gateway → Worker → job lifecycle без реального LLM; Core владеет Task status (runtime не пишет `tasks.status` напрямую)
   - Acceptance: E2E OpenHands coding job → artifact/MR; E2E stub-adapter → тот же job FSM без OpenHands; прямая запись Task.status из worker/adapter отсутствует (только Gateway/Core)

3. **Node orch mechanics sidecar**: Полезные механики из mvOrchestration портируются/подключаются как sidecar под Core + Gateway (не SoT), после полного re-review репозитория.
   - Current: research 2026-09-09 устарел относительно `/home/mvoevodskiy/JSProjects/mvOrchestration`
   - Target: re-review выполнен; в Phase 5 перенесены/адаптированы как минимум pathGuard, port allocator, live preview TTL/quotas, MR/merge gate wiring, group/project onboarding mechanics для **GitLab CE**; messenger SoT orch **не** переносится
   - Acceptance: документ/артефакт re-review + в коде работают pathGuard + ports/TTL + MR→Approval path; нет SQLite/dialog orch как SoT

4. **Worker Controller + leases + sandbox (§115 / PLT-04)**: Отдельный worker-controller на `uprava-workers`; ephemeral sandbox с CPU/RAM/time limits; job без Docker socket; **без DinD**.
   - Current: нет worker-controller; нет sandbox jobs
   - Target: API минимум POST/GET/cancel/heartbeat/health; lease + heartbeat; orphan → ORPHANED/failed по политике; cleanup после failure; Controller один владеет container runtime; job env без prod DB credentials и без global secret store
   - Acceptance: coding и browser job в ephemeral container с limits; тест «нет Docker socket у job»; cancel/orphan убивает контейнер; orphan lease recovery покрыт тестом

5. **Browser job**: Реальный controlled browser/smoke job в sandbox (не stub).
   - Current: отсутствует
   - Target: минимум один browser profile job (headless) через Worker Controller с теми же lease/limits/cleanup
   - Acceptance: интеграционный тест: browser job start → result/artifact или явный pass/fail отчёта → cleanup; NOT_IMPLEMENTED недопустим для заявленного browser tool

6. **Preview + pathGuard + ports (CODE-03)**: Live preview на `uprava-staging` / workers trust zone; pathGuard; port allocator; TTL/quotas; **только LAN** (без обязательного EDGE hostname).
   - Current: seed `preview.ttl_hours`; нет allocator/TTL enforce/pathGuard
   - Target: preview URL доступен из LAN; TTL истекает → ресурс освобождён; quota превышена → deny; pathGuard блокирует выход за разрешённые workspace paths
   - Acceptance: тесты TTL expiry освобождает порт; quota deny; path escape → deny; preview reachable по LAN URL; EDGE public staging URL **не** требуется

7. **MR / acceptance → Core Approvals (CODE-04)**: Human merge/acceptance gates — Core Approval SoT; messenger не SoT.
   - Current: Approvals есть; coding merge gates нет
   - Target: IMPLEMENTATION / feature-branch — auto-режим допустим по политике; ACCEPTANCE / DELIVERY / protected prod merge — **обязателен** Owner Approval через Core; без Approval Task не переходит в SUCCEEDED на acceptance/delivery
   - Acceptance: auto path на IMPLEMENTATION без Approval проходит; prod/acceptance merge без Approval → blocked; с Approval → переход разрешён; нет пути «messenger-only = merged»

8. **GitLab CE forge + credentials (CODE-05)**: Primary forge = **self-hosted GitLab CE** on LAN (`uprava-git`); onboarding/repo credentials via integrations + Secret refs; **no shared account** for agents.
   - Current: нет Secret refs / forge integration для coding; discuss initially said GitFlic only — **superseded** Owner lock A (2026-09-22)
   - Target: GitLab CE Omnibus on `uprava-git`; Worker/job получает только scoped Secret refs (Project/Deploy Access Token per Task/job); `uprava-bot` service user for create project/MR only; humans = personal users; нет prod SSH/global store в job; group/project onboarding на GitLab
   - Acceptance: coding job клонирует/пушит в fixture project на self-hosted GitLab с Secret ref; без ref → fail closed; две разные job identity не делят один long-lived PAT; GitFlic SaaS **не** обязателен для Phase 5 coding path (product `origin` на GitFlic может остаться human-only)

9. **Topology: четыре новых хоста + стыковка**: Ansible/inventory для `uprava-workers` (14c/16GB/160GB), `uprava-staging` (6c/8GB/50GB), `uprava-observe` (4c/6GB/50GB), **`uprava-git` (4–8c / 16GB / ≥100GB)**; все узлы корректно работают с core/data.
   - Current: inventory только core/data
   - Target: четыре хоста в inventory + roles/playbooks; workers ↛ Data; observe scrape/health с core/workers/staging/git; GitLab не на workers/data/staging/observe
   - Acceptance: deploy playbooks; health ready на новых хостах; worker ↛ prod Postgres/Redis; observe scrape OK; GitLab CE `/` or health endpoint reachable from Core/Workers on LAN; job-specific dashboards **не** обязательны


10. **Failure / orphan semantics**: Cancel и потеря heartbeat не оставляют мусор и не коммитят успех Task.
    - Current: N/A
    - Target: job → ORPHANED/failed; sandbox удалён; preview port освобождён; частичный artifact **не** переводит Task в SUCCEEDED
    - Acceptance: симуляция kill mid-job и heartbeat loss — контейнера нет, порт свободен, Task.status ≠ SUCCEEDED без явного успешного completion path

11. **COST-01 worker/infra**: Coding/sandbox/preview jobs атрибутируют cost.
    - Current: live writer только `kind=model` (Phase 4)
    - Target: на завершённый (или тарифицируемый) worker/sandbox/preview job — `cost_attributions` с `kind=worker` и/или infra; привязка task/initiative (+ project если linked); best-effort относительно успеха учёта не блокирует политику изоляции (fail учёта ≠ silent SUCCEEDED без правил фазы — учёт пишется на успешных/завершённых jobs по контракту)
    - Acceptance: N coding/browser/preview runs → N соответствующих worker/infra attributions (при настроенных rates); initiative_id/task_id заполнены

12. **LangGraph start path**: Основной happy path — Runtime LangGraph запрашивает coding через Gateway (не прямой Owner-only обход как единственный путь).
    - Current: OWNER_DIRECTED graph без coding nodes
    - Target: graph на стадии IMPLEMENTATION (или эквивалент) вызывает Gateway coding tool → Worker job; Task transitions только через Gateway/Core
    - Acceptance: E2E: start TaskRun → LangGraph → Gateway coding.execute → Worker → artifact/MR; Runtime не пишет Task.status сам

13. **Gateway coding tools executable**: `coding.execute` (и необходимые coding/browser/preview tools) перестают быть NOT_IMPLEMENTED.
    - Current: stubs NOT_IMPLEMENTED
    - Target: enabled tools исполняют side effects только через Gateway + OPA + idempotency
    - Acceptance: вызов coding/browser tool при allow → side effect; deny → нет job; без Gateway обхода нет успешного sandbox

14. **Minimal Owner UI**: UI для статуса coding job, preview URL (LAN), Approve merge/acceptance.
    - Current: Approvals UI есть; coding/preview UI нет
    - Target: минимальные страницы/виджеты на существующем Owner UI + Gateway; русский copy
    - Acceptance: UAT/ручной: увидеть job status, открыть LAN preview URL, Approve merge через UI → Core Approval отражается в gate

15. **Kill switches / flags**: Coding workers включаются явно; default-deny сохранён.
    - Current: `DISABLE_WORKERS` / `ENABLE_CODING_WORKERS` выключены
    - Target: production-safe defaults; включение coding workers документировано; hard-kill/disable останавливает новые jobs
    - Acceptance: при disable — новый coding.execute → deny/disabled без контейнера; при enable — happy path работает

16. **mvOrchestration re-review gate**: Перед портом механик — полный повторный обзор текущего mvOrchestration.
    - Current: SUMMARY от 2026-09-09
    - Target: актуальный inventory capabilities → что портируем в Phase 5 vs backlog
    - Acceptance: re-review артефакт в `.planning/phases/05-…` (или RESEARCH) существует до execute волн порта; список портируемых модулей согласован со SPEC req 3

17. **GitLab identity model**: Per-principal access — humans and agents must not share one forge login.
    - Current: N/A
    - Target: personal GitLab users for humans; ephemeral Project/Deploy tokens (or equivalent) minted by trusted adapter for coding jobs; service `uprava-bot` never used as sandbox git identity
    - Acceptance: тест/дока: два concurrent jobs → два разных token/principal; revoke/expiry job token → subsequent git ops fail; bot token absent from job env

## Boundaries

**In scope:**
- Worker Controller, leases, heartbeat, orphan recovery, sandbox profiles (no DinD, no job Docker socket)
- OpenHands coding adapter + Protocol + stub replaceable adapter
- Node orch mechanics (pathGuard, ports, preview TTL/quotas, MR gates, GitLab onboarding) после re-review
- Browser job (real)
- Preview LAN-only on staging/workers
- CODE-01…05, PLT-04, Tech Spec §115 Worker DoD
- Ansible/inventory: `uprava-workers`, `uprava-staging`, `uprava-observe`, `uprava-git` (GitLab CE) + inter-host health/scrape
- COST-01 `kind=worker`/infra for coding/sandbox/preview
- LangGraph → Gateway → Worker happy path
- Minimal Owner UI: job status, preview URL, Approve merge
- Network enforce: workers ↛ data plane
- Per-principal GitLab identities (no shared agent account)

**Out of scope:**
- Telegram / VK / shop intake (CHAT-*) — Phase 6
- Autonomous commercial loop / AI Cost Ratio kill-scale — Phase 7
- Self-mod promote/rollback (Tech Spec M6) — отдельный контур
- Dogfood Управа self-mod (backlog 999.2)
- Второй worker-host / horizontal scale workers
- Public EDGE preview hostname (LAN достаточно)
- Job-specific observe dashboards/alerts (достаточно scrape/health)
- GitHub.com / GitFlic SaaS as Phase 5 coding forge (GitFlic may remain human origin only)
- Migrate product `uprava` repo off GitFlic (optional later)
- Full GitLab Runner CI fleet (optional; MR API sufficient for Phase 5 DoD)
- DinD / Docker socket внутри job
- Messenger/SQLite orch как SoT
- Полный §110 E2E включая Telegram approve (Telegram вне фазы)

## Constraints

- SoT: Postgres + Core; coding runtime и orch sidecar ≠ SoT для Task/Initiative status
- Authz: OPA default-deny; все side effects через Tool Gateway
- Trust: workers untrusted; no prod DB; no prod secrets in job; Secret refs scoped (GitLab CE)
- Forge: GitLab CE self-hosted on `uprava-git` (4–8c/16GB/≥100GB); no shared agent forge account
- Preview: LAN only
- Merge policy: IMPLEMENTATION auto allowed; ACCEPTANCE/DELIVERY/prod merge → Owner Approval required
- Host sizing (стартовые): workers 14c/16GB/160GB; staging 6c/8GB/50GB; observe 4c/6GB/50GB; git 4–8c/16GB/≥100GB
- Sandbox: без DinD; container runtime только у Worker Controller
- Interaction language: Owner UI — русский; tool ids / API — английский
- Донор: `/home/mvoevodskiy/JSProjects/mvOrchestration` — re-review обязателен перед портом
- Platform: совместимо с Variant A (core+data уже есть); Python Core + optional Node sidecar

## Acceptance Criteria

- [ ] §115: ephemeral container + CPU/RAM/time limits для coding и browser jobs
- [ ] Job без Docker socket; DinD отсутствует в default path
- [ ] Worker не достигает prod Postgres/Redis (тест + сетевой enforce)
- [ ] Orphan/cancel: контейнер удалён, preview port свободен, Task ≠ SUCCEEDED на частичном artifact
- [ ] OpenHands coding job → artifact/MR; stub-adapter проходит тот же Gateway→Worker contract
- [ ] pathGuard deny на path escape; port allocator + TTL expiry + quota deny
- [ ] Preview URL доступен по LAN; EDGE public staging не обязателен
- [ ] IMPLEMENTATION auto-merge path работает без Owner Approval (по политике)
- [ ] ACCEPTANCE/DELIVERY/prod merge без Approval → blocked; с Approval → allowed
- [ ] GitLab CE Secret ref path works; без credentials → fail closed; no shared agent PAT
- [ ] `uprava-git` in inventory; GitLab health reachable from Core/Workers on LAN
- [ ] Two concurrent jobs use distinct forge principals/tokens
- [ ] `cost_attributions` kind=worker/infra пишутся для coding/sandbox/preview jobs
- [ ] LangGraph → Gateway `coding.execute` → Worker E2E; Runtime не пишет Task.status сам
- [ ] `coding.execute` / browser tools не NOT_IMPLEMENTED при enable
- [ ] Ansible: workers + staging + observe + git в inventory; health ready; observe scrape/health OK
- [ ] Minimal Owner UI: job status + preview URL + Approve merge
- [ ] disable coding workers → новые jobs не стартуют
- [ ] mvOrchestration re-review артефакт существует до порта механик
- [ ] Один coding path для ≥2 initiative_type

## Ambiguity Report

| Dimension          | Score | Min   | Status | Notes |
|--------------------|-------|-------|--------|-------|
| Goal Clarity       | 0.95  | 0.75  | ✓      | Full M4 DoD + CODE + hosts + UI |
| Boundary Clarity   | 0.94  | 0.70  | ✓      | P6/P7/M6/dogfood/EDGE/DinD out |
| Constraint Clarity | 0.93  | 0.65  | ✓      | LAN preview; GitLab CE; no DinD; sizing |
| Acceptance Criteria| 0.93  | 0.70  | ✓      | §115 + isolation + E2E + UI |
| **Ambiguity**      | 0.06  | ≤0.20 | ✓      | Gate passed after round 6 |

## Interview Log

| Round | Perspective     | Question summary | Decision locked |
|-------|-----------------|------------------|-----------------|
| 1     | Researcher      | MVP vs полный M4 DoD? | Полный §115 + CODE-01…05 + PLT-04 |
| 1     | Researcher      | OpenHands vs orch? | Полнообъёмной достройки в P6/P7 нет → OpenHands полная механика + Node orch сейчас после re-review mvOrchestration |
| 1     | Researcher      | Hosts? | Реальные VPS; рекомендованы workers+staging (+observe обсуждён R2) |
| 2     | Simplifier      | Какие hosts? | Все 3: workers + staging + observe |
| 2     | Boundary Keeper | Out of scope? | Telegram, commercial loop, self-mod M6, dogfood, 2nd worker — out |
| 2     | Boundary Keeper | CODE-05 forge? | GitFlic only (superseded 2026-09-22 lock A → GitLab CE) |
| —     | Owner prep      | Forge A/B/C? | **A** GitLab CE primary + `uprava-git` VM |
| 3     | Boundary Keeper | Done bar? | §115 + CODE + PLT-04 + Ansible 3 hosts + E2E coding→Approval→transition |
| 3     | Boundary Keeper | Preview exposure? | LAN only |
| 3     | Boundary Keeper | Merge gates? | Prod/acceptance: Owner Approval; IMPLEMENTATION auto OK |
| 4     | Failure Analyst | Isolation depth? | Все узлы стыкуются; workers↛data enforce |
| 4     | Failure Analyst | Orphan/cancel? | Full FSM + cleanup + no SUCCEEDED on partial |
| 4     | Failure Analyst | Replaceability? | OpenHands + Protocol + stub adapter (max) |
| 5     | Seed Closer     | Observe minimum? | Stack + scrape/health; без job alerts |
| 5     | Seed Closer     | Worker cost? | Писать cost_attributions worker/infra |
| 5     | Seed Closer     | DinD? | Нет; job без Docker socket |
| 6     | Seed Closer     | Owner UI? | Минимальный: status + preview URL + Approve |
| 6     | Seed Closer     | Browser job? | Нужен (real) |
| 6     | Seed Closer     | Start path? | Из LangGraph через Gateway |
| —     | Gate            | Write SPEC? | Yes (option 1) |

---

*Phase: 05-shared-coding-kernel-m4*
*Spec created: 2026-09-22*
*Amended: 2026-09-22 forge lock A (GitLab CE)*
*Next step: /gsd:plan-phase 5 — research + plans from SPEC + CONTEXT + UI-SPEC*
