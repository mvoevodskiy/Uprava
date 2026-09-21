# Phase 3: Initiative domain - Context

**Gathered:** 2026-09-19
**Status:** Ready for planning

<domain>
## Phase Boundary

Доменный слой Initiative: таблицы `initiatives` / `pipeline_profiles` / `initiative_stages` / `cost_attributions`, nullable `projects.initiative_id`, Owner Bearer CRUD API, минимальный static UI (list/create/card), ручной write path для development cost, тонкий commercial AI Cost aggregate (GET + isolation-тест). Не входит: live LiteLLM, kill/scale, coding kernel, Telegram/intake.

</domain>

<spec_lock>
## Requirements (locked via SPEC.md)

**8 requirements are locked.** See `03-SPEC.md` for full requirements, boundaries, and acceptance criteria.

Downstream agents MUST read `03-SPEC.md` before planning or implementing. Requirements are not duplicated here.

**In scope (from SPEC.md):**
- Alembic-миграция: `initiatives`, `pipeline_profiles`, `initiative_stages`, `cost_attributions`, nullable `projects.initiative_id`
- SQLAlchemy models + domain enums/валидация `initiative_type` / `client_source`
- Минимальный seed PipelineProfile (`OWNER_DIRECTED`, `CLIENT_DELIVERY`)
- Owner Bearer CRUD API: Initiatives, profile/stages, link Project, cost attributions, CLIENT_DELIVERY economics fields
- Минимальный Owner static UI: список + create + карточка
- Интеграционные тесты portfolio isolation (COST-02)
- Сохранение работоспособности M0 Task/Project/Agent CRUD после миграции

**Out of scope (from SPEC.md):**
- Live LiteLLM / runtime model accounting writers — Phase 4
- AI Cost Ratio kill/scale автоматика и CFO dashboards — Phase 7
- Coding kernel, workers, preview, pathGuard — Phase 5
- Telegram / shop intake / Tool Gateway messenger side effects — Phase 6
- Обязательный backfill существующих `projects` — отложено
- Замена Project как универсального контейнера на Initiative-only UX
- OPA-политики специально под Initiative actions — не цель фазы

</spec_lock>

<decisions>
## Implementation Decisions

### CLIENT_DELIVERY economics
- **D-01:** Order value / acceptance / rework живут на `core.projects` как commercial extension Initiative (Bootstrap 1:1), не колонки на `initiatives` и не отдельные cost kinds для order economics.
- **D-02:** Хранить `order_value_minor` (integer); **margin не хранить** — считать как `order_value_minor − sum(dev cost attributions)` для linked Initiative/Project.
- **D-03:** Acceptance = enum `none` | `pending` | `accepted` | `rejected` + опциональный timestamp. **Не** переиспользовать Approval entity Phase 2 (governance ≠ client acceptance).

### PipelineProfile + stages
- **D-04:** `pipeline_profiles.config` = JSONB по образцу Bootstrap §15A/§15B; `initiative_stages` = instance rows на Initiative.
- **D-05:** Seed только двух профилей: `OWNER_DIRECTED` и `CLIENT_DELIVERY`.
- **D-06:** Выбор/смена profile → в одной txn: delete текущих `initiative_stages` + insert из profile; то же при первом assign. Owner на карточке только **toggle** instance stages (вкл/выкл), без полного редактора порядка/глубины.
- **D-07:** Отдельного UI «только профили» нет — выбор на карточке Initiative.

### cost_attributions + money
- **D-08:** Write path: Owner Bearer API + форма на карточке; kinds минимум `model` | `worker` | `infra` (tool — по усмотрению planner если спека требует).
- **D-09:** `task_id` **обязателен** для cost attribution (dropdown Task); без Task — нельзя сохранить.
- **D-10:** Деньги только `*_minor` (integer) + `currency='RUB'` default/константа; multi-currency / FX — вне фазы.

### Portfolio isolation (COST-02)
- **D-11:** Domain-функция commercial aggregate + `GET /economics/commercial-ai-cost` (числа, без графиков); тесты вызывают ту же функцию.
- **D-12:** Commercial membership по `initiative_type` ∈ {`AUTONOMOUS_COMMERCIAL`, `OWNER_SPONSORED_COMMERCIAL`, `CLIENT_DELIVERY`}; **исключить** `OWNER_DIRECTED` и `INTERNAL_CAPABILITY`. Без per-row boolean flag.
- **D-13:** Ответ: total cost + breakdown; поле `ratio` = `null` до revenue SoT (Phase 7). Isolation-тест проверяет **exclusion**, не формулу %.

### Project ↔ Initiative lifecycle
- **D-14:** `projects.initiative_id` nullable; legacy rows остаются null; backfill не делаем.
- **D-15:** Create `CLIENT_DELIVERY` → в той же txn автосоздать linked Project 1:1 с economics-полями.
- **D-16:** Create прочих типов → Project **не** создавать автоматически; link optional позже.

### Owner UI + i18n
- **D-17:** Static pages по паттерну Approvals: `initiatives.html` (list/create/detail); nav Approvals | Policies | Initiatives; Owner token в `sessionStorage` через существующий `auth.js`.
- **D-18:** Create-форма: обязательны `name` + `initiative_type`; `client_source` виден/required только при `CLIENT_DELIVERY`; `parent_initiative_id` и profile — optional на create, донастройка на карточке.
- **D-19:** Все Owner-facing строки **строго из словарей** — **ноль** user-facing литералов в `.js` / `.html`. Словарь: `apps/web/i18n/ru.json` (ключи `nav.*`, `initiatives.*`, `approvals.*`, `enums.*`, …); HTML через `data-i18n` или boot-fill.
- **D-20:** В Phase 3 мигрировать существующие литералы Approvals / index / policies в тот же `ru.json` (единый закон).
- **D-21:** В API/БД — английские enum values; в UI — labels из `enums.initiative_type.*` / `enums.client_source.*` и т.д.

### Claude's Discretion
- Точные имена колонок economics на `projects` (`order_value_minor`, `acceptance_status`, `acceptance_at`, `rework_cost_minor`, …) — researcher/planner по Tech Spec / data-model.
- Нужен ли kind `tool` в cost_attributions в Phase 3 — да, если Bootstrap §15.0 явно требует и это дёшево; иначе model/worker/infra достаточно.
- Структура JSONB profile config — следовать §15A/§15B; точный JSON Schema на усмотрение planner.
- Пакетная раскладка `domain/initiatives/` vs расширение существующих packages — по аналогии Phase 2.

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Locked phase artifacts
- `.planning/phases/03-initiative-domain/03-SPEC.md` — Locked requirements — MUST read before planning
- `.planning/REQUIREMENTS.md` — INIT-01..04, COST-01..03
- `.planning/ROADMAP.md` — Phase 3 goal / success criteria
- `.planning/PROJECT.md` — режимы, P&L isolation, **interaction language = Russian only**

### ADR & data model
- `docs/adr/021-initiative-modes-coding-kernel.md` — taxonomy, always-on cost, shared kernel boundary
- `docs/data-model.md` — planned tables: initiatives, pipeline_profiles, initiative_stages, cost_attributions

### Specs
- `spec/Uprava_v0.2_Bootstrap_Specification.md` §8 Initiative / Project / PipelineProfile / stages
- `spec/Uprava_v0.2_Bootstrap_Specification.md` §10 Initiative pipelines / lifecycle / client_source
- `spec/Uprava_v0.2_Bootstrap_Specification.md` §15 portfolio isolation + §15.0 development cost always
- `spec/Uprava_v0.2_Bootstrap_Specification.md` §15A / §15B — PipelineProfile YAML examples (seed shape)
- `spec/Uprava_TECHNICAL_SPEC_v0.2.md` §13 / tables list — `core.initiatives`, `cost_attributions`, …
- `spec/Управа — настройки проекта.md` — продуктовые режимы / Initiative narrative

### Prior phase patterns
- `.planning/phases/02-governance-kernel-m1/02-CONTEXT.md` — Owner Bearer + static `/ui` + Approvals card pattern

### Existing code
- `storage/db/models.py` — M0 Project/Task/TaskRun; extend with Initiative + FKs
- `storage/migrations/versions/` — alembic pattern (`0001`, `0002`)
- `apps/api/routes/api.py` — Owner CRUD pattern for projects/tasks
- `apps/web/` — `approvals.html`, `auth.js`, StaticFiles `/ui`

</canonical_refs>

<code_context>
## Existing Code Insights

### Reusable Assets
- `apps/web/js/auth.js` — sessionStorage Bearer + `apiFetch` для нового Initiatives UI
- Approvals list/detail static pattern (`approvals.html` + `approvals.js` + CSS) — зеркало для Initiatives
- Alembic `0002_m1_governance.py` — образец schema/table creation в `core` / соседних schemas
- Owner Bearer auth на API routes — тот же dependency для initiatives/economics/costs

### Established Patterns
- Modular monolith: models in `storage/db/models.py`, domain services in `domain/*`, routes in `apps/api/routes/`
- Static UI under `/ui` via FastAPI StaticFiles; non-protected path registry includes `/ui`
- Money doctrine: Decimal/minor units, not float (Bootstrap §15 / SPEC Constraints)
- Phase 2: fail-closed governance; Phase 3 Initiative CRUD остаётся Owner Bearer (OPA на Initiative actions не цель)

### Integration Points
- Nullable FK `projects.initiative_id` → не ломать M0 project/task CRUD
- Auto-create Project only on `CLIENT_DELIVERY` create path
- `GET /economics/commercial-ai-cost` рядом с существующими routers
- i18n: новый `apps/web/i18n/ru.json` + рефактор литералов в `approvals.html` / `policies.html` / `index.html`

</code_context>

<specifics>
## Specific Ideas

- «Все строки должны быть строго в словарях. Никаких пользовательских строк в коде» — жёсткое правило Phase 3 для всего Owner UI, включая legacy Approvals.
- Seed профилей буквально опирается на Bootstrap §15A (OWNER_DIRECTED) и §15B (CLIENT_DELIVERY).
- Commercial ratio в Phase 3 = exclusion + cost totals, не настоящий AI Cost Ratio %.

</specifics>

<deferred>
## Deferred Ideas

- Полный редактор порядка/глубины stages PipelineProfile
- Seed профилей AUTONOMOUS / INTERNAL / SPONSORED
- Multi-currency / FX
- AI Cost Ratio % с revenue SoT + kill/scale — Phase 7
- CFO dashboard UI — Phase 7
- Live LiteLLM cost writers — Phase 4
- Coding kernel / workers / preview — Phase 5
- Telegram / shop intake — Phase 6
- Постраничный список инициатив + фильтр — backlog **999.4** (не Phase 3)

</deferred>

---

*Phase: 03-initiative-domain*
*Context gathered: 2026-09-19*
*Next: /gsd:plan-phase 3*
