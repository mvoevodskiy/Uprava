# Phase 3: Initiative domain - Research

**Researched:** 2026-09-19
**Domain:** Postgres domain schema + Owner Bearer CRUD + static Owner UI for Initiatives / PipelineProfile / cost attributions / commercial portfolio isolation
**Confidence:** HIGH

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

#### CLIENT_DELIVERY economics
- **D-01:** Order value / acceptance / rework живут на `core.projects` как commercial extension Initiative (Bootstrap 1:1), не колонки на `initiatives` и не отдельные cost kinds для order economics.
- **D-02:** Хранить `order_value_minor` (integer); **margin не хранить** — считать как `order_value_minor − sum(dev cost attributions)` для linked Initiative/Project.
- **D-03:** Acceptance = enum `none` | `pending` | `accepted` | `rejected` + опциональный timestamp. **Не** переиспользовать Approval entity Phase 2 (governance ≠ client acceptance).

#### PipelineProfile + stages
- **D-04:** `pipeline_profiles.config` = JSONB по образцу Bootstrap §15A/§15B; `initiative_stages` = instance rows на Initiative.
- **D-05:** Seed только двух профилей: `OWNER_DIRECTED` и `CLIENT_DELIVERY`.
- **D-06:** Выбор/смена profile → в одной txn: delete текущих `initiative_stages` + insert из profile; то же при первом assign. Owner на карточке только **toggle** instance stages (вкл/выкл), без полного редактора порядка/глубины.
- **D-07:** Отдельного UI «только профили» нет — выбор на карточке Initiative.

#### cost_attributions + money
- **D-08:** Write path: Owner Bearer API + форма на карточке; kinds минимум `model` | `worker` | `infra` (tool — по усмотрению planner если спека требует).
- **D-09:** `task_id` **обязателен** для cost attribution (dropdown Task); без Task — нельзя сохранить.
- **D-10:** Деньги только `*_minor` (integer) + `currency='RUB'` default/константа; multi-currency / FX — вне фазы.

#### Portfolio isolation (COST-02)
- **D-11:** Domain-функция commercial aggregate + `GET /economics/commercial-ai-cost` (числа, без графиков); тесты вызывают ту же функцию.
- **D-12:** Commercial membership по `initiative_type` ∈ {`AUTONOMOUS_COMMERCIAL`, `OWNER_SPONSORED_COMMERCIAL`, `CLIENT_DELIVERY`}; **исключить** `OWNER_DIRECTED` и `INTERNAL_CAPABILITY`. Без per-row boolean flag.
- **D-13:** Ответ: total cost + breakdown; поле `ratio` = `null` до revenue SoT (Phase 7). Isolation-тест проверяет **exclusion**, не формулу %.

#### Project ↔ Initiative lifecycle
- **D-14:** `projects.initiative_id` nullable; legacy rows остаются null; backfill не делаем.
- **D-15:** Create `CLIENT_DELIVERY` → в той же txn автосоздать linked Project 1:1 с economics-полями.
- **D-16:** Create прочих типов → Project **не** создавать автоматически; link optional позже.

#### Owner UI + i18n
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

### Deferred Ideas (OUT OF SCOPE)
- Полный редактор порядка/глубины stages PipelineProfile
- Seed профилей AUTONOMOUS / INTERNAL / SPONSORED
- Multi-currency / FX
- AI Cost Ratio % с revenue SoT + kill/scale — Phase 7
- CFO dashboard UI — Phase 7
- Live LiteLLM cost writers — Phase 4
- Coding kernel / workers / preview — Phase 5
- Telegram / shop intake — Phase 6
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| INIT-01 | Domain supports product modes 1–4 (autonomous, Owner/trusted, external client, mixed) | Schema `initiative_type` 5 values; parent FK + PipelineProfile; Architecture Patterns create/link |
| INIT-02 | `initiative_type` includes `CLIENT_DELIVERY` | Enum CHECK + Pydantic; D-15 auto-Project; UI enums |
| INIT-03 | `client_source` ∈ {owner_provided, trusted_referral, inbound, autonomous_pipeline} | Nullable CHECK; API requires when CLIENT_DELIVERY |
| INIT-04 | Mixed work via `parent_initiative_id` and/or PipelineProfile — no silent P&L blend | Self-FK; costs stay on child; isolation tests assert no auto-rollup |
| COST-01 | Development cost (model + worker + infra [+ tool]) on Initiative+Task | `cost_attributions` + Owner POST; task_id required |
| COST-02 | Owner-directed spend excluded from commercial AI Cost Ratio signals | Domain aggregate + GET; membership D-12; exclusion test |
| COST-03 | CLIENT_DELIVERY tracks order margin / acceptance / rework | Project economics columns; margin computed; UI block |
</phase_requirements>

## Summary

Phase 3 adds the **Initiative domain layer** on the existing modular monolith without new runtime services or Python packages. Postgres gains `core.initiatives`, `core.pipeline_profiles`, `core.initiative_stages`, `core.cost_attributions`, plus nullable `projects.initiative_id` and CLIENT_DELIVERY economics columns on `projects`. Owner Bearer APIs (same auth as M0/M1 CRUD — **not** OPA-gated) create Initiatives of all five types, assign PipelineProfiles (materializing stage instance rows), write development costs, and expose a thin commercial cost aggregate that **excludes** `OWNER_DIRECTED` and `INTERNAL_CAPABILITY`. Static Owner UI mirrors Approvals and introduces a mandatory `ru.json` i18n dictionary. [VERIFIED: codebase + CONTEXT/SPEC]

Bootstrap §15.0 explicitly lists tool-call cost alongside model and worker/infra; include `kind=tool` in Phase 3 — one CHECK value, negligible cost. [CITED: Bootstrap §15.0]

**Primary recommendation:** Ship additive Alembic `0003_*` (expand-only), `domain/initiatives/` service package (create + assign_profile + commercial_aggregate), router `apps/api/routes/initiatives.py` + economics GET, zero new deps, static UI + `ru.json` per UI-SPEC — then Wave 0 integration tests for isolation before UI polish.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Initiative / profile / stage / cost DDL | Database / Storage | — | SoT in Postgres; ADR-020 expand |
| Enum / money / client_source validation | API / Backend | Database CHECKs | Pydantic + CHECK; fail closed at both layers |
| CLIENT_DELIVERY auto-Project 1:1 | API / Backend | Database / Storage | Same txn as create (D-15) |
| Profile → stage materialization | API / Backend | Database / Storage | Domain service; single txn replace (D-06) |
| Cost attribution write | API / Backend | Database / Storage | Owner Bearer; task_id required (D-09) |
| Commercial AI Cost aggregate | API / Backend | Database / Storage | Pure domain function + GET (D-11); no charts |
| Portfolio membership filter | API / Backend | — | Type-set rule D-12; no per-row flag |
| Margin computation | API / Backend | Browser display | Never stored (D-02); server may return computed field |
| Owner Initiatives UI | Browser / Client (static) | Frontend Server (StaticFiles) | Same `/ui` mount as Approvals (D-17) |
| i18n dictionaries | CDN / Static (`apps/web/i18n`) | Browser | D-19/D-20; zero user-facing literals in JS/HTML |
| Auth | API / Backend | Browser sessionStorage | Existing `require_owner` + `auth.js` |
| OPA / Approval gates | — | — | Out of scope for Initiative actions (SPEC) |

## Standard Stack

### Core

| Library / Component | Version | Purpose | Why Standard |
|---------------------|---------|---------|--------------|
| FastAPI | **0.141.1** | Owner CRUD + StaticFiles `/ui` | Existing control plane [VERIFIED: local `.venv`] |
| SQLAlchemy async | **2.0.54** | Models + async session | M0/M1 pattern [VERIFIED: local `.venv`] |
| Alembic | **1.20.0** | Expand migration `0003_*` | ADR-020 [VERIFIED: local `.venv`] |
| Pydantic | **2.13.5** | Request/response + Literal enums | Existing schemas [VERIFIED: local `.venv`] |
| PostgreSQL | **16** (compose.dev) | SoT tables + JSONB + CHECK | Variant A / compose [VERIFIED: `compose.dev.yml`] |
| httpx + ASGITransport | **0.28.1** | Integration tests | Existing M0/M1 tests [VERIFIED: codebase] |
| pytest / pytest-asyncio | **9.1.1 / 1.4.0** | Unit + integration | `pyproject.toml` [VERIFIED: local `.venv`] |

### Supporting

| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| asyncpg / psycopg | existing | Async engine / Alembic sync URL | Already required |
| Vanilla JS + CSS | — | Owner UI (no React) | Locked UI-SPEC / D-17 |

### Alternatives Considered

| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| `TEXT` + named `CHECK` for enums | PostgreSQL native `ENUM` | Native ENUM harder to extend (ADR-020); project already uses `String` for Task/Approval status — **prefer CHECK** [CITED: docs.sqlalchemy.org Enum; Crunchy Data CHECK vs ENUM] |
| Economics on `initiatives` | Columns on `projects` | Violates D-01 / Bootstrap Project-as-1:1-extension |
| New money library | Integer minor units | Overkill; doctrine is minor integers (D-10) |
| Jinja2 templates | Static HTML+JS | Phase 2 already shipped static Approvals; UI-SPEC locks zero-dep static |

**Installation:**

```bash
# No new Python packages for Phase 3.
# Ensure compose.dev Postgres is up for integration tests:
docker compose -f compose.dev.yml up -d postgres
```

**Version verification:** FastAPI 0.141.1, SQLAlchemy 2.0.54, Alembic 1.20.0, Pydantic 2.13.5, pytest 9.1.1 — local `.venv` on 2026-09-19. [VERIFIED: local venv]

## Package Legitimacy Audit

> Phase 3 recommends **zero new installs**. Existing stack packages scanned with `slopcheck` (available).

| Package | Registry | Age | Downloads | Source Repo | slopcheck | Disposition |
|---------|----------|-----|-----------|-------------|-----------|-------------|
| fastapi | PyPI (existing) | mature | high | tiangolo/fastapi | [OK] | Approved — no install |
| sqlalchemy | PyPI (existing) | mature | high | sqlalchemy/sqlalchemy | [OK] | Approved — no install |
| alembic | PyPI (existing) | mature | high | sqlalchemy/alembic | [OK] | Approved — no install |
| pydantic | PyPI (existing) | mature | high | pydantic/pydantic | [OK] | Approved — no install |
| httpx | PyPI (existing) | mature | high | encode/httpx | [OK] | Approved — no install |
| pytest | PyPI (existing) | mature | high | pytest-dev/pytest | [OK] | Approved — no install |

**Packages removed due to slopcheck [SLOP] verdict:** none  
**Packages flagged as suspicious [SUS]:** none  
**New packages to install:** none — planner must not add deps without a new research pass.

## Architecture Patterns

### System Architecture Diagram

```text
Owner (Browser /ui/initiatives.html)
        │ Bearer sessionStorage (auth.js)
        ▼
┌──────────────── uprava-core (FastAPI) ────────────────┐
│  StaticFiles /ui  (non-protected path)                 │
│  require_owner on /initiatives|costs|economics APIs    │
│                                                        │
│  routes/initiatives.py                                 │
│    POST/GET/PATCH /initiatives                         │
│    POST /initiatives/{id}/profile  ──► assign_profile  │
│    PATCH /initiatives/{id}/stages/{stage_id}           │
│    POST/GET /initiatives/{id}/costs                    │
│    PATCH /projects/{id}/economics  (CLIENT_DELIVERY)   │
│    POST /projects/{id}/link-initiative                 │
│  GET /economics/commercial-ai-cost                     │
│         │                                              │
│         ▼                                              │
│  domain/initiatives/                                   │
│    create_initiative (+ auto Project if CLIENT_DELIVERY)│
│    assign_pipeline_profile (delete+insert stages txn)  │
│    create_cost_attribution (task required)             │
│    commercial_ai_cost_aggregate (type ∈ commercial set)│
│    compute_margin(order_value_minor - sum(costs))      │
└──────────────────────────┬─────────────────────────────┘
                           │ SQL (async)
                           ▼
                    uprava-data Postgres
         core.initiatives ◄── parent_initiative_id (self)
              │ FK pipeline_profile_id
              ▼
         core.pipeline_profiles (seed §15A/§15B JSONB)
         core.initiative_stages (instance rows)
         core.cost_attributions → initiative + task (+ project?)
         core.projects.initiative_id + economics columns
```

### Recommended Project Structure

```text
domain/initiatives/
├── __init__.py
├── enums.py              # InitiativeType, ClientSource, CostKind, AcceptanceStatus, COMMERCIAL_TYPES
├── service.py            # create, assign_profile, toggle_stage, create_cost, commercial_aggregate, margin
└── seed_profiles.py      # §15A/§15B config dicts + stages[] materialization helpers

storage/
├── db/models.py          # + Initiative, PipelineProfile, InitiativeStage, CostAttribution; Project columns
├── migrations/versions/
│   └── 0003_initiative_domain.py
└── repositories/
    └── initiatives.py    # CRUD queries (mirror approvals.py)

apps/api/
├── schemas.py            # Initiative*/Cost*/Economics*/CommercialAiCostOut
├── routes/initiatives.py # prefix /initiatives (+ economics router or same file)
└── main.py               # include_router

apps/web/
├── initiatives.html
├── js/initiatives.js
├── js/i18n.js
├── i18n/ru.json
├── approvals.html / policies.html / index.html  # migrate strings + nav
└── js/approvals.js       # COPY → t()

tests/
├── unit/test_initiative_enums.py
├── unit/test_commercial_aggregate.py
├── unit/test_profile_materialize.py
└── integration/test_initiatives_m2.py   # CRUD + isolation + M0 smoke regression
```

### Pattern 1: Text + named CHECK enums (not PG ENUM)

**What:** Store `initiative_type`, `client_source`, `cost.kind`, `acceptance_status` as `Text`/`String` with named `CheckConstraint`, plus Pydantic `Literal` on the API.  
**When to use:** Always for Phase 3 domain enums — matches existing Task/Approval string statuses and ADR-020 expand/contract.  
**Example:**

```python
# Source: SQLAlchemy CheckConstraint docs + project models.py String status pattern
from sqlalchemy import CheckConstraint, String, Text
from sqlalchemy.orm import Mapped, mapped_column

initiative_type: Mapped[str] = mapped_column(String(64), nullable=False)
# __table_args__ includes:
# CheckConstraint(
#   "initiative_type IN ('OWNER_DIRECTED','OWNER_SPONSORED_COMMERCIAL',"
#   "'AUTONOMOUS_COMMERCIAL','CLIENT_DELIVERY','INTERNAL_CAPABILITY')",
#   name="ck_initiatives_initiative_type",
# )
```

### Pattern 2: Profile assign = replace stages in one transaction

**What:** On assign/change profile: `DELETE FROM initiative_stages WHERE initiative_id=…` then `INSERT` rows from `pipeline_profiles.config["stages"]` (or derived list); set `initiatives.pipeline_profile_id`.  
**When to use:** First assign and every change (D-06).  
**Anti-pattern:** Patching stages in place across profile changes (orphans / wrong order).

### Pattern 3: Commercial aggregate as pure domain function

**What:** `commercial_ai_cost_aggregate(session) -> {total_minor, currency, by_kind, by_initiative_type, ratio: None}` summing `cost_attributions` joined to initiatives where `initiative_type IN COMMERCIAL_TYPES`.  
**When to use:** HTTP GET **and** isolation tests call the **same** function (D-11).  
**Do not** reimplement filter logic in SQL-only test helpers that diverge from production.

### Pattern 4: CLIENT_DELIVERY create path

**What:** Validate `client_source` required → insert Initiative → insert Project(`name` derived, `initiative_id`, economics defaults `acceptance_status='none'`, money nulls) in one commit.  
**When to use:** Only `CLIENT_DELIVERY` (D-15); other types skip Project (D-16).

### Anti-Patterns to Avoid

- **Storing margin:** Violates D-02; compute on read.
- **Reusing `core.approvals` for client acceptance:** Violates D-03.
- **Per-row `is_commercial` flag:** Violates D-12; membership is type-set only.
- **Float money in API/DB:** Violates D-10 / Bootstrap LedgerEntry doctrine.
- **Hardcoding user-facing Russian/English strings in JS/HTML:** Violates D-19/D-20.
- **OPA-protecting Initiative CRUD in Phase 3:** SPEC says not a goal; keep Owner Bearer like M0 projects.
- **Silent parent cost rollup:** INIT-04 — child costs never auto-appear on parent aggregates.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Money math / FX | Custom Decimal FX engine | Integer `*_minor` + fixed `RUB` | D-10; FX deferred |
| Auth for Owner UI | New cookie/session system | `auth.js` + `require_owner` | Already proven in Phase 2 |
| UI component framework | React/Vite/shadcn | Static HTML/CSS/JS | UI-SPEC locked |
| i18n framework | i18next / gettext | `ru.json` + `data-i18n` + `t()` | D-19; zero-dep |
| Commercial % ratio | Kill/scale formula | `ratio: null` + exclusion test | D-13 / Phase 7 |
| Stage library editor | Full profile admin | Seed JSONB + toggle-only UI | D-06/D-07 deferred |

**Key insight:** Phase 3 is **schema + write path + isolation query**. Anything that smells like runtime accounting, dashboards, or coding kernel belongs later — resist scope creep.

## Recommended DDL (planner-ready)

> Discretion filled from Bootstrap §8 / §15 / D-01..D-10. Names are normative recommendations.

### `core.pipeline_profiles`

| Column | Type | Notes |
|--------|------|-------|
| `id` | UUID PK | |
| `code` | TEXT UNIQUE NOT NULL | `OWNER_DIRECTED` \| `CLIENT_DELIVERY` |
| `name` | TEXT NOT NULL | Human label (EN ok in DB) |
| `config` | JSONB NOT NULL | §15A/§15B fields **plus** `stages: [{code, sort_order, enabled}]` |
| `created_at` | timestamptz | |

**Seed:** two rows; `config` mirrors Bootstrap YAML; add explicit `stages` array for deterministic materialization (library codes from §8 StageDefinition). [CITED: Bootstrap §15A/§15B]

Suggested stage seeds (minimum coding-kernel path):

- **OWNER_DIRECTED:** SOLUTION_RESEARCH, ARCHITECTURE, IMPLEMENTATION, QA, SECURITY, DEPLOYMENT, MEASUREMENT (enabled flags aligned to §15A).
- **CLIENT_DELIVERY:** ARCHITECTURE, IMPLEMENTATION, QA, DELIVERY, SUPPORT (+ optional PREVIEW as stage code if listed in config; acceptance is economics field, not necessarily a stage row).

### `core.initiatives`

| Column | Type | Notes |
|--------|------|-------|
| `id` | UUID PK | |
| `name` | TEXT/String(200) NOT NULL | |
| `initiative_type` | TEXT NOT NULL + CHECK | 5 values |
| `pipeline_profile_id` | UUID FK nullable | → pipeline_profiles |
| `client_source` | TEXT nullable + CHECK | 4 values; API-required if CLIENT_DELIVERY |
| `parent_initiative_id` | UUID FK nullable | self → initiatives.id |
| `status` | TEXT NOT NULL default `active` | keep simple string set |
| `approved_budget_minor` | BIGINT/INT nullable | minor units; default currency RUB |
| `spent_minor` | BIGINT/INT NOT NULL default 0 | may stay 0 until later writers |
| `created_at` / `updated_at` | timestamptz | |

Optional Phase 3: omit `owner_agent` / `objective*` from Bootstrap list if unused by API — can add later expand. Prefer **include nullable stubs** only if cheap; otherwise stay SPEC-minimal.

### `core.initiative_stages`

| Column | Type | Notes |
|--------|------|-------|
| `id` | UUID PK | |
| `initiative_id` | UUID FK NOT NULL | ON DELETE CASCADE |
| `stage_code` | TEXT NOT NULL | library code |
| `sort_order` | INT NOT NULL | |
| `enabled` | BOOLEAN NOT NULL | toggle target (D-06) |
| UNIQUE(`initiative_id`, `stage_code`) | | |

### `core.cost_attributions`

| Column | Type | Notes |
|--------|------|-------|
| `id` | UUID PK | |
| `initiative_id` | UUID FK NOT NULL | |
| `task_id` | UUID FK NOT NULL | D-09 |
| `project_id` | UUID FK nullable | denormalize from task.project_id on write |
| `kind` | TEXT NOT NULL + CHECK | `model`\|`worker`\|`infra`\|`tool` |
| `amount_minor` | BIGINT NOT NULL | ≥ 0 CHECK recommended |
| `currency` | TEXT NOT NULL default `'RUB'` | |
| `created_at` | timestamptz | |
| `actor_id` | TEXT nullable | Owner id from Bearer |

**Include `tool`:** Bootstrap §15.0 lists tool call cost; cheap CHECK extension — **include in Phase 3**. [CITED: Bootstrap §15.0]

### `core.projects` expand

| Column | Type | Notes |
|--------|------|-------|
| `initiative_id` | UUID FK nullable | D-14 |
| `order_value_minor` | BIGINT nullable | D-01/D-02 |
| `acceptance_status` | TEXT NOT NULL default `'none'` + CHECK | D-03 |
| `acceptance_at` | timestamptz nullable | set when accepted/rejected |
| `rework_cost_minor` | BIGINT nullable | D-01 |

Update `ProjectOut` / create schemas to expose `initiative_id` and economics when present.

## API surface (prescriptive)

| Method | Path | Behavior |
|--------|------|----------|
| `POST` | `/initiatives` | Create; CLIENT_DELIVERY requires `client_source` + auto Project |
| `GET` | `/initiatives` | List |
| `GET` | `/initiatives/{id}` | Detail incl. stages + linked project summary |
| `PATCH` | `/initiatives/{id}` | Update name/status/parent/client_source (rules) |
| `POST` | `/initiatives/{id}/profile` | Body `{pipeline_profile_id}`; replace stages txn |
| `PATCH` | `/initiatives/{id}/stages/{stage_id}` | `{enabled: bool}` only |
| `POST` | `/initiatives/{id}/costs` | `{task_id, kind, amount_minor, currency?}` |
| `GET` | `/initiatives/{id}/costs` | List attributions |
| `GET` | `/initiatives/{id}/tasks` | Tasks for linked project(s) — feeds cost dropdown |
| `PATCH` | `/projects/{id}/link-initiative` | `{initiative_id}` nullable link |
| `PATCH` | `/projects/{id}/economics` | order/acceptance/rework; only if linked CLIENT_DELIVERY |
| `GET` | `/economics/commercial-ai-cost` | Aggregate; `ratio: null` |

Auth: `Depends(require_owner)` on all above. Register routes in `main.py` like approvals/policies.

## Common Pitfalls

### Pitfall 1: Cost form blocked without Project/Tasks
**What goes wrong:** OWNER_DIRECTED create has no Project → no Tasks → cost POST always 4xx.  
**Why:** D-09 requires `task_id`; D-16 does not auto-create Project.  
**How to avoid:** Document in UI helper; provide link-project API; integration tests create Project+Task before cost for non-delivery types; CLIENT_DELIVERY path creates Project but still needs Task before cost.  
**Warning signs:** UI cost dropdown empty; acceptance criteria “POST cost for all types” fails without fixture setup.

### Pitfall 2: Commercial filter drift
**What goes wrong:** Tests exclude only `OWNER_DIRECTED` but forget `INTERNAL_CAPABILITY`, or include sponsored incorrectly.  
**Why:** Ad-hoc SQL in tests ≠ D-12 set.  
**How to avoid:** Single `COMMERCIAL_TYPES` frozenset in `domain/initiatives/enums.py`; tests import it.  
**Warning signs:** Isolation test green but INTERNAL costs leak into GET.

### Pitfall 3: Parent/child P&L blend
**What goes wrong:** Aggregate or UI sums child costs into parent.  
**Why:** Convenience join on `parent_initiative_id`.  
**How to avoid:** Aggregates always group by the attribution’s `initiative_id` only; INIT-04 test asserts child cost absent from parent-only sum.  
**Warning signs:** Mixed-mode demo “looks right” financially but fails doctrine.

### Pitfall 4: Breaking M0 ProjectOut / migration on non-empty projects
**What goes wrong:** NOT NULL economics columns without defaults; API clients break.  
**Why:** Additive migration forgot defaults.  
**How to avoid:** nullable money; `acceptance_status` default `'none'`; `initiative_id` nullable; re-run `test_api_m0.py` after upgrade.  
**Warning signs:** alembic upgrade fails or M0 integration 500s.

### Pitfall 5: i18n half-migration
**What goes wrong:** Initiatives use `t()` but Approvals keep English `COPY` literals.  
**Why:** D-20 is easy to defer.  
**How to avoid:** One plan wave dedicated to `ru.json` + Approvals/Policies/index migration; grep gate for user-facing literals.  
**Warning signs:** English strings remain in `approvals.js` `COPY` object.

### Pitfall 6: Profile config without `stages[]`
**What goes wrong:** §15A YAML flags alone — ambiguous materialization.  
**Why:** Bootstrap examples are feature flags, not ordered stage lists.  
**How to avoid:** Seed embeds explicit `stages` array; materializer reads only that array (flags remain for future depth).  
**Warning signs:** Empty stages after assign.

## Code Examples

### Commercial membership + aggregate

```python
# Source: CONTEXT D-11/D-12/D-13; Bootstrap §15.1–§15.2
COMMERCIAL_TYPES = frozenset({
    "AUTONOMOUS_COMMERCIAL",
    "OWNER_SPONSORED_COMMERCIAL",
    "CLIENT_DELIVERY",
})
# Exclude: OWNER_DIRECTED, INTERNAL_CAPABILITY

async def commercial_ai_cost_aggregate(session: AsyncSession) -> dict:
    # SELECT kind, SUM(amount_minor) FROM cost_attributions ca
    # JOIN initiatives i ON i.id = ca.initiative_id
    # WHERE i.initiative_type IN COMMERCIAL_TYPES
    # GROUP BY kind
    return {
        "currency": "RUB",
        "total_minor": total,
        "by_kind": by_kind,
        "ratio": None,  # Phase 7 revenue SoT
    }
```

### CLIENT_DELIVERY create (same txn)

```python
# Source: CONTEXT D-15, D-01, D-03
async def create_initiative(...):
    if initiative_type == "CLIENT_DELIVERY" and not client_source:
        raise ValueError("client_source_required")
    initiative = Initiative(...)
    session.add(initiative)
    await session.flush()
    if initiative_type == "CLIENT_DELIVERY":
        session.add(Project(
            name=name,
            initiative_id=initiative.id,
            acceptance_status="none",
            order_value_minor=None,
            rework_cost_minor=None,
        ))
    await session.commit()
```

### Rubles UI → minor units

```javascript
// Source: 03-UI-SPEC money display; D-10
// Owner types "1234,56" or "1234.56" → amount_minor = 123456
function rublesToMinor(input) {
  var n = Number(String(input).replace(",", ".").replace(/\s/g, ""));
  if (!Number.isFinite(n) || n < 0) throw new Error("invalid");
  return Math.round(n * 100);
}
```

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| Work only as `projects`/`tasks` | Initiative as top-level; Project = commercial extension | ADR-021 / Phase 3 | Nullable link; no forced backfill |
| Implicit P&L | Type-scoped commercial aggregate | Bootstrap §15 | Isolation tests mandatory |
| English literals in Approvals JS | Single `ru.json` dictionary | Phase 3 D-19/D-20 | Owner interaction language RU |

**Deprecated/outdated:**
- Treating Project as universal container for all work modes — Bootstrap §8 now scopes Project as commercial 1:1 extension (legacy M0 rows remain until linked).

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | Embed `stages[]` inside `pipeline_profiles.config` JSONB (alongside §15A/§15B keys) | DDL / Pattern 2 | Planner may prefer separate `stage_template` JSONB column — both fine if materializer single-sourced |
| A2 | `approved_budget_minor` / `spent_minor` naming (vs Bootstrap `approved_budget`/`spent`) | DDL | Rename cheap if Owner prefers exact Bootstrap names without `_minor` — still store integers |
| A3 | `GET /initiatives/{id}/tasks` helper endpoint for cost dropdown | API surface | UI could list tasks via existing APIs + client filter; helper reduces UI complexity |
| A4 | Default initiative `status='active'` string set without rich lifecycle enum | DDL | Later phases may add lifecycle states — expand CHECK then |
| A5 | Redis not required for Phase 3 domain tests beyond existing M0 outbox fixtures | Environment | If create paths write audit+outbox like projects, keep Redis up for full M0 parity tests |

**If this table is empty:** N/A — assumptions listed above for planner confirmation only where discretionary.

## Open Questions

1. **Should non-CLIENT_DELIVERY Initiatives offer “create linked Project” shortcut in Phase 3 UI?**
   - What we know: D-16 forbids auto-create; cost needs Tasks under a Project (D-09).
   - What's unclear: Whether Phase 3 UI must include link/create Project controls or only API.
   - Recommendation: API `PATCH .../link-initiative` + optional minimal “привязать проект” on card if time; otherwise document Owner uses existing `/projects` + link API. Prefer **link existing Project** over second create path to avoid scope creep.

2. **`spent_minor` maintenance**
   - What we know: SPEC lists `spent` on Initiative.
   - What's unclear: Whether Phase 3 updates `spent_minor` on each cost POST or leaves 0 until reporting phase.
   - Recommendation: **Increment `spent_minor` on cost create** (same txn) — cheap consistency; or leave unused and compute from attributions only. Prefer **compute from attributions** as SoT and keep `spent_minor` nullable/0 unused to avoid dual-write — flag for planner pick (single SoT).

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Python | Core | ✓ | 3.13.7 | Project requires ≥3.12 |
| FastAPI / SQLAlchemy / Alembic / pytest | Implementation + tests | ✓ | see Standard Stack | — |
| Docker | compose.dev Postgres | ✓ | 29.4.0 | — |
| Postgres (compose.dev :5434) | Migrations + integration | ✓ (healthy at research) | 16-alpine | `docker compose -f compose.dev.yml up -d postgres` |
| Redis (:6381) | M0 outbox smoke if exercised | ✗ / not probed healthy | — | Start with compose.dev redis; domain isolation tests can avoid outbox |
| Host `psql` socket | local default peer | ✗ (`pg_isready` no response) | — | Use compose port 5434, not host socket |
| New pip packages | — | N/A | — | None required |
| Graphify | Cross-doc graph | disabled | — | Skip; use canonical refs |

**Missing dependencies with no fallback:** none for planning Phase 3 domain work.

**Missing dependencies with fallback:** Redis for full M0 path → start compose service; host psql → use Docker Postgres.

## Validation Architecture

> `workflow.nyquist_validation` absent in `.planning/config.json` → treated as **enabled**.

### Test Framework

| Property | Value |
|----------|-------|
| Framework | pytest 9.1.1 + pytest-asyncio 1.4.0 |
| Config file | `pyproject.toml` `[tool.pytest.ini_options]` |
| Quick run command | `pytest tests/unit -q` |
| Full suite command | `pytest tests -q` (Postgres on `DATABASE_URL` :5434) |

### Critical paths (Nyquist)

1. **Migration expand** — `alembic upgrade head` creates four tables + project columns; legacy projects `initiative_id IS NULL`.
2. **Initiative taxonomy** — all 5 types creatable; invalid type rejected; CLIENT_DELIVERY requires `client_source`.
3. **Profile materialization** — assign seed profile → stages present; re-assign replaces rows.
4. **Cost write** — POST with task_id for OWNER_DIRECTED and commercial types; reject without task_id.
5. **Portfolio isolation** — OWNER_DIRECTED (+ INTERNAL) costs absent from commercial aggregate; commercial types present.
6. **CLIENT_DELIVERY economics** — order/acceptance/rework on Project; margin computed not stored.
7. **M0 regression** — `/projects`, `/tasks`, runs still green.
8. **i18n law** — static check or smoke: no English `COPY` literals left in Approvals; Initiatives page loads dictionary keys.

### Phase Requirements → Test Map

| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| INIT-01 | Create all mode types + parent/child | integration | `pytest tests/integration/test_initiatives_m2.py -q -k type_or_parent` | ❌ Wave 0 |
| INIT-02 | `CLIENT_DELIVERY` accepted + auto Project | integration | `pytest tests/integration/test_initiatives_m2.py -q -k client_delivery` | ❌ Wave 0 |
| INIT-03 | `client_source` required/optional rules | unit + integration | `pytest tests/unit/test_initiative_enums.py tests/integration/test_initiatives_m2.py -q -k client_source` | ❌ Wave 0 |
| INIT-04 | Child cost not in parent-only aggregate | integration | `pytest tests/integration/test_initiatives_m2.py -q -k parent_isolation` | ❌ Wave 0 |
| COST-01 | POST cost model/worker/infra/tool + list | integration | `pytest tests/integration/test_initiatives_m2.py -q -k cost_attribution` | ❌ Wave 0 |
| COST-02 | Commercial aggregate excludes OWNER_DIRECTED/INTERNAL | unit + integration | `pytest tests/unit/test_commercial_aggregate.py tests/integration/test_initiatives_m2.py -q -k commercial` | ❌ Wave 0 |
| COST-03 | Economics fields + computed margin | integration | `pytest tests/integration/test_initiatives_m2.py -q -k economics` | ❌ Wave 0 |
| — | Profile assign replaces stages | unit | `pytest tests/unit/test_profile_materialize.py -q` | ❌ Wave 0 |
| — | M0 CRUD still works | integration | `pytest tests/integration/test_api_m0.py -q` | ✅ |
| — | Invalid initiative_type rejected | unit/integration | CHECK/Pydantic 422/400 | ❌ Wave 0 |

### Coverage targets (INIT/COST)

| Area | Target | Notes |
|------|--------|-------|
| Domain enum/validation helpers | ≥90% lines in `domain/initiatives/enums.py` + validators | Pure unit |
| `commercial_ai_cost_aggregate` | 100% branches (empty / only owner / mixed) | Unit with DB or in-memory fixtures |
| Integration critical paths 1–7 | All green | Phase gate |
| UI | Manual / light smoke optional | Static; no browser harness required in Wave 0 — planner may add grep-based i18n check |

### Sampling Rate

- **Per task commit:** `pytest tests/unit -q`
- **Per wave merge:** `pytest tests -q` with compose Postgres
- **Phase gate:** Full suite green before `/gsd-verify-work`; isolation test mandatory

### Wave 0 Gaps

- [ ] `tests/unit/test_initiative_enums.py` — type/client_source/cost kind validation
- [ ] `tests/unit/test_commercial_aggregate.py` — D-12 exclusion matrix
- [ ] `tests/unit/test_profile_materialize.py` — stages replace semantics
- [ ] `tests/integration/test_initiatives_m2.py` — CRUD, costs, economics, isolation, M0 coexistence
- [ ] Migration file `0003_initiative_domain.py` + model stubs (implementation waves)
- [ ] Optional: `tests/unit/test_i18n_dictionary.py` — required keys from UI-SPEC present in `ru.json`
- [ ] Framework install: none — extend existing pytest

*(Planner should produce `03-VALIDATION.md` from this map.)*

## Security Domain

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | yes | Existing `require_owner` / HTTPBearer on Initiative/cost/economics routes |
| V3 Session Management | partial | UI Bearer in `sessionStorage` (same as Approvals); no new cookies |
| V4 Access Control | yes (Owner-only) | No multi-tenant yet; do not expose economics without auth; OPA not required for these admin routes in Phase 3 |
| V5 Input Validation | yes | Pydantic Literals + DB CHECKs; amount_minor ≥ 0; UUID FKs |
| V6 Cryptography | no new | No custom crypto |

### Known Threat Patterns for Initiative / Cost domain

| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Inflated / negative costs | Tampering | CHECK amount_minor ≥ 0; Owner-only write |
| Cross-initiative task attribution | Tampering | Validate `task.project.initiative_id == initiative_id` (or linked) before insert |
| Commercial ratio poisoning via OWNER_DIRECTED | Elevation / business fraud | D-12 type filter in single domain function + tests |
| IDOR on `/initiatives/{id}` | Information disclosure | Single-tenant Owner token today; still use auth on all routes |
| XSS via initiative name in static UI | Tampering | `textContent` not raw HTML for user data (Approvals pattern) |
| Mass assignment of margin | Tampering | No margin column; reject unknown fields in Pydantic |

## Project Constraints (from .cursor/rules/ / CLAUDE.md)

No `.cursor/rules/` directory and no root `CLAUDE.md` / project skill packs under `.agents/skills/` or `.claude/skills/` at research time. Follow `PROJECT.md` (interaction language Russian; authority in Core), ADRs, and CONTEXT locked decisions.

**PROJECT.md actionable constraints for this phase:**
- Authority deterministic in Postgres/domain — not messenger SoT
- Always-on development cost; no silent P&L blend of Owner-directed into commercial kill signals
- Modular monolith layout (`apps/api`, `domain`, `storage`)

## Sources

### Primary (HIGH confidence)

- [CITED: `.planning/phases/03-initiative-domain/03-CONTEXT.md`] — D-01..D-21
- [CITED: `.planning/phases/03-initiative-domain/03-SPEC.md`] — locked requirements / AC
- [CITED: `.planning/phases/03-initiative-domain/03-UI-SPEC.md`] — static UI + i18n contract
- [CITED: `spec/Uprava_v0.2_Bootstrap_Specification.md`] §8, §10, §15, §15.0, §15A, §15B
- [CITED: `spec/Uprava_TECHNICAL_SPEC_v0.2.md`] §13 tables / cost_attributions
- [CITED: `docs/adr/021-initiative-modes-coding-kernel.md`] — taxonomy
- [CITED: `docs/adr/020-expand-contract-migrations.md`] — additive migrations
- [CITED: docs.sqlalchemy.org/en/20/core/constraints.html] — CheckConstraint
- [VERIFIED: codebase] `storage/db/models.py`, `0002_m1_governance.py`, `apps/api/routes/*`, `apps/web/*`, `domain/approvals`, tests
- [VERIFIED: local `.venv`] package versions
- [VERIFIED: slopcheck] existing packages [OK]; no new packages

### Secondary (MEDIUM confidence)

- [CITED: docs/data-model.md] — planned table purposes (column-level incomplete)
- [CITED: Crunchy Data — Enums vs Check Constraints] — prefer CHECK for evolvable sets
- [CITED: `.planning/phases/02-governance-kernel-m1/02-RESEARCH.md`] — research/output pattern, Nyquist layout

### Tertiary (LOW confidence)

- Exact PREVIEW stage code naming vs economics-only acceptance — confirm in seed JSON during plan Wave 0
- Whether Redis must be up for Initiative create if audit/outbox mirrored — follow `commands.create_project` pattern when implementing

## Metadata

**Confidence breakdown:**
- Standard stack: **HIGH** — reuse verified existing versions; zero new deps
- Architecture: **HIGH** — locked CONTEXT + existing Approvals/M0 patterns
- Pitfalls: **HIGH** — derived from D-09/D-12/D-16 interactions and M0 regression risk
- Seed stage list details: **MEDIUM** — Bootstrap flags need explicit `stages[]` judgment (A1)

**Research date:** 2026-09-19  
**Valid until:** ~2026-10-19 (stable domain/schema; revisit if Bootstrap table DDL is expanded elsewhere)

---

## RESEARCH COMPLETE

**Phase:** 03 - initiative-domain  
**Confidence:** HIGH

### Key Findings
- Reuse existing FastAPI/SQLAlchemy/Alembic stack; **no new packages**.
- Economics on **`projects`** (`order_value_minor`, `acceptance_*`, `rework_cost_minor`); margin computed; include cost kind **`tool`**.
- Enums as **TEXT + named CHECK** + Pydantic; commercial membership = type frozenset (D-12).
- Profile seed embeds **`stages[]`** in JSONB; assign = delete+insert txn; static UI + **`ru.json`** law.
- Nyquist: isolation + taxonomy + cost write + M0 regression are mandatory Wave 0/phase-gate tests.

### File Created
`.planning/phases/03-initiative-domain/03-RESEARCH.md`

### Confidence Assessment
| Area | Level | Reason |
|------|-------|--------|
| Standard Stack | HIGH | Verified venv versions; zero new deps; slopcheck OK on existing |
| Architecture | HIGH | Locked D-01..D-21 + Phase 2 static UI / domain service patterns |
| Pitfalls | HIGH | task_id vs auto-Project, filter drift, migration defaults |

### Open Questions
- UI vs API-only for linking Project on non-CLIENT_DELIVERY (recommend link API ± minimal UI).
- Dual-write `spent_minor` vs attributions-as-SoT (recommend attributions SoT).

### Ready for Planning
Research complete. Planner can now create PLAN.md files. (Orchestrator commits — researcher did not git commit.)
