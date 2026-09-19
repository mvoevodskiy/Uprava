# Phase 3: Initiative domain — Specification

**Created:** 2026-09-19
**Ambiguity score:** 0.15 (gate: ≤ 0.20)
**Requirements:** 8 locked

## Goal

В Postgres появляются доменные таблицы Initiative / PipelineProfile / InitiativeStage / cost_attributions; Owner через Bearer API и минимальный UI создаёт инициативы всех пяти `initiative_type` (включая `CLIENT_DELIVERY` + `client_source`), пишет development cost и выбирает профиль/stages; Owner-directed spend исключён из commercial AI Cost Ratio query; M0 Task/Project CRUD не ломается.

## Background

M0 даёт `core.projects`, `core.tasks`, `core.task_runs` без `initiative_id` и без cost-атрибуции. Phase 2 закрыла governance (OPA + Approvals). Таксономия режимов и always-on cost зафиксированы в ADR-021 / Bootstrap §8 / §15 / REQUIREMENTS INIT-* и COST-*, но в схеме и API их ещё нет. Phase 4 даст live LiteLLM accounting; Phase 5 — coding kernel; Phase 7 — kill/scale по AI Cost Ratio. Phase 3 закрывает **доменный слой и ручной/API write path**, чтобы следующая runtime-фаза писала costs в уже существующую модель.

## Requirements

1. **Initiative schema**: Таблица `core.initiatives` хранит верхнеуровневую работу с полным набором `initiative_type`.
   - Current: таблицы `initiatives` нет; работа живёт только в `projects`/`tasks`
   - Target: `core.initiatives` с полями как минимум `id`, `name`, `initiative_type` ∈ {`OWNER_DIRECTED`, `OWNER_SPONSORED_COMMERCIAL`, `AUTONOMOUS_COMMERCIAL`, `CLIENT_DELIVERY`, `INTERNAL_CAPABILITY`}, `pipeline_profile_id`, `client_source`, `parent_initiative_id`, `status`, `approved_budget`, `spent`, timestamps; миграция применяется через `alembic upgrade head` без поломки существующих M0-таблиц
   - Acceptance: после upgrade таблица существует; INSERT с каждым из 5 типов проходит; INSERT с неизвестным `initiative_type` отклоняется constraint/валидацией

2. **client_source**: Для инициатив с внешним заказчиком задаётся источник клиента; иначе null.
   - Current: поля нет
   - Target: `client_source` ∈ {`owner_provided`, `trusted_referral`, `inbound`, `autonomous_pipeline`} или null; для `CLIENT_DELIVERY` значение обязательно при create/update через API
   - Acceptance: create `CLIENT_DELIVERY` без `client_source` → 4xx; create с допустимым значением → 201; create `OWNER_DIRECTED` с `client_source=null` → 201

3. **Смешанные связи (INIT-04)**: Смешанная работа выражается через `parent_initiative_id` и/или PipelineProfile — без тихого смешения P&L.
   - Current: иерархии инициатив нет
   - Target: nullable self-FK `parent_initiative_id`; дочерняя Initiative ссылается на родителя; costs дочерней не переписываются на родителя автоматически
   - Acceptance: можно создать child `CLIENT_DELIVERY` с `parent_initiative_id` = autonomous parent; cost, записанный на child, не появляется в агрегате parent без явного join; isolation-тест зелёный

4. **PipelineProfile + InitiativeStage**: Динамические stages через профиль, не hardcoded по типу.
   - Current: таблиц нет
   - Target: `core.pipeline_profiles` + `core.initiative_stages` (или эквивалент библиотеки stages); FK Initiative → profile; минимальный seed минимум для `OWNER_DIRECTED` и `CLIENT_DELIVERY`; на карточке Initiative Owner выбирает profile и видит/назначает stages; отдельного UI «только профили» нет
   - Acceptance: после seed ≥2 профиля; API/UI позволяет привязать профиль к Initiative; stages инициативы читаются после привязки

5. **Project ↔ Initiative link**: Существующие Projects не требуют немедленного backfill.
   - Current: `projects` без связи с Initiative
   - Target: nullable `core.projects.initiative_id` FK → `core.initiatives`; legacy rows остаются null; новые Projects могут быть привязаны
   - Acceptance: upgrade не падает на непустой `projects`; SELECT legacy project → `initiative_id IS NULL`; PATCH/API link project→initiative обновляет FK

6. **cost_attributions + write path (COST-01)**: Development cost атрибутируется на Initiative + Task (+ Project при наличии).
   - Current: таблицы и API записи cost нет
   - Target: `core.cost_attributions` с видами model / worker / infra (и при необходимости tool); Owner Bearer API (и форма на карточке Initiative) создаёт запись с суммой, currency/minor units, ссылками `initiative_id` + `task_id` (project опционально); live LiteLLM не требуется
   - Acceptance: POST cost attribution для Initiative+Task всех типов (включая `OWNER_DIRECTED`) создаёт строку; GET/list по initiative возвращает записанные суммы

7. **Portfolio isolation (COST-02)**: Owner-directed spend исключён из commercial AI Cost Ratio сигналов/агрегатов.
   - Current: ratio query нет; изоляция только в доктрине
   - Target: query/сервис агрегата commercial AI Cost Ratio (или эквивалентный filter) **не включает** costs инициатив `OWNER_DIRECTED` (и явно помеченный owner-directed spend); kill/scale автоматика Phase 7 не реализуется
   - Acceptance: интеграционный тест: записаны costs на `OWNER_DIRECTED` и на `AUTONOMOUS_COMMERCIAL`/`CLIENT_DELIVERY`; commercial ratio/aggregate query содержит только commercial; Owner-directed отсутствует в numerator/denominator

8. **CLIENT_DELIVERY economics hooks (COST-03)**: Заказ отслеживает маржу / acceptance / rework cost без CFO dashboard.
   - Current: полей нет
   - Target: на Initiative `CLIENT_DELIVERY` (или связанной commercial extension) доступны записываемые поля/атрибуции для order value/margin, acceptance status, rework cost; UI/API позволяют задать и прочитать
   - Acceptance: для `CLIENT_DELIVERY` можно записать order value + rework cost + acceptance; для `OWNER_DIRECTED` эти commercial order-поля не обязательны / не требуются

## Boundaries

**In scope:**
- Alembic-миграция: `initiatives`, `pipeline_profiles`, `initiative_stages`, `cost_attributions`, nullable `projects.initiative_id`
- SQLAlchemy models + domain enums/валидация `initiative_type` / `client_source`
- Минимальный seed PipelineProfile (`OWNER_DIRECTED`, `CLIENT_DELIVERY`)
- Owner Bearer CRUD API: Initiatives (create/list/get/update), привязка profile/stages, link Project, create/list cost attributions, CLIENT_DELIVERY economics fields
- Минимальный Owner static UI: список + create + карточка (профиль/stages + форма cost + commercial hooks для CLIENT_DELIVERY)
- Интеграционные тесты portfolio isolation (COST-02)
- Сохранение работоспособности M0 Task/Project/Agent CRUD после миграции

**Out of scope:**
- Live LiteLLM / runtime model accounting writers — Phase 4 (в Phase 3 только ручной/API write)
- AI Cost Ratio kill/scale автоматика и CFO dashboards — Phase 7 (в Phase 3 только exclusion query + тест)
- Coding kernel, workers, preview, pathGuard — Phase 5
- Telegram / shop intake / Tool Gateway messenger side effects — Phase 6
- Обязательный backfill существующих `projects` на Initiatives — отложено (nullable FK)
- Замена Project как универсального контейнера на Initiative-only UX — bootstrap 1:1 extension позже при необходимости
- OPA-политики специально под Initiative actions (если не потребуются для существующих protected actions) — не цель фазы

## Constraints

- Стек и SoT: Python ≥3.12, FastAPI, PostgreSQL; деньги — Decimal/minor units, не float
- Миграция не ломает M0 Task model и существующие governance-таблицы Phase 2
- Auth: Owner Bearer (как M0/M1)
- Interaction language: planning/UI copy для Owner — русский; идентификаторы кода/API — английский (PROJECT.md)
- Cost write в этой фазе не зависит от наличия AgentRuntime / LiteLLM

## Acceptance Criteria

- [ ] `alembic upgrade head` создаёт `core.initiatives`, `core.pipeline_profiles`, `core.initiative_stages`, `core.cost_attributions` и nullable `core.projects.initiative_id`
- [ ] Можно создать Initiative каждого из 5 `initiative_type` через API
- [ ] `CLIENT_DELIVERY` требует `client_source` из допустимого enum; прочие типы допускают null
- [ ] Seed содержит профили минимум для `OWNER_DIRECTED` и `CLIENT_DELIVERY`; карточке Initiative можно назначить profile/stages
- [ ] Legacy `projects` после миграции имеют `initiative_id IS NULL`; link project→initiative работает
- [ ] POST cost attribution пишет model/worker/infra cost на Initiative+Task; UI-форма на карточке это умеет
- [ ] Интеграционный тест: Owner-directed costs отсутствуют в commercial AI Cost Ratio aggregate/query
- [ ] Для `CLIENT_DELIVERY` записываются/читаются order margin (или order value + costs), acceptance, rework cost
- [ ] Существующий M0 CRUD `/projects`, `/tasks`, `/tasks/.../runs` проходит после upgrade
- [ ] Минимальный Owner UI: список Initiatives, create, карточка с профилем/stages и cost-формой доступны под Owner Bearer

## Ambiguity Report

| Dimension           | Score | Min  | Status | Notes |
|---------------------|-------|------|--------|-------|
| Goal Clarity        | 0.92  | 0.75 | ✓      | Schema + API + UI + cost write + isolation tests |
| Boundary Clarity    | 0.88  | 0.70 | ✓      | LiteLLM / kill-scale / coding / Telegram out |
| Constraint Clarity  | 0.72  | 0.65 | ✓      | Nullable FK; Decimal; Bearer; RU interaction |
| Acceptance Criteria | 0.82  | 0.70 | ✓      | Pass/fail inkl. isolation test |
| **Ambiguity**       | 0.15  | ≤0.20| ✓      | Gate passed after round 3 |

## Interview Log

| Round | Perspective     | Question summary | Decision locked |
|-------|-----------------|------------------|-----------------|
| 0     | —               | Язык взаимодействия | Только русский; `response_language: ru` + PROJECT.md |
| 1     | Researcher      | Deliverable Phase 3? | Schema + Owner Bearer CRUD API + минимальный Owner UI |
| 1     | Researcher      | Project ↔ Initiative? | Nullable `initiative_id`; без обязательного backfill |
| 1     | Researcher      | COST-01 к концу фазы? | Таблица + write path (не только DDL) |
| 2     | Simplifier      | Минимальный UI? | Список + create + карточка (profile/stages + cost) |
| 2     | Simplifier      | Irreducible core? | Schema+API+UI+cost write — не режем, только упрощаем UI |
| 3     | Boundary Keeper | PipelineProfile depth? | Таблицы + FK + минимальный seed; выбор на карточке; без UI «только профили» |
| 3     | Boundary Keeper | Явный out of scope? | Live LiteLLM; kill/scale+CFO dashboards; coding kernel; Telegram/intake |
| 3     | Boundary Keeper | Done = ? | (1) + интеграционные тесты portfolio isolation |

---

*Phase: 03-initiative-domain*
*Spec created: 2026-09-19*
*Next step: /gsd:discuss-phase 3 — implementation decisions (how to build what's specified above)*
