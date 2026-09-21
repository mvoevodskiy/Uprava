# Phase 4: Runtime & Gateway (M2–M3) - Research

**Researched:** 2026-09-21
**Domain:** Tool Gateway PEP + LangGraph AgentRuntime (not SoT) + LiteLLM best-effort COST-01 + Owner UI migration
**Confidence:** HIGH

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

#### Gateway API surface
- **D-01:** Единый entrypoint `POST /v1/gateway/execute` с телом `tool_id`, `payload`, `idempotency_key` (и identity из auth); унифицированный ответ (result / deny / approval_required / NOT_IMPLEMENTED).
- **D-02:** Domain tools именуются стабильными ids (`initiative.create`, `initiative.list`, `project.link_initiative`, `cost.create`, …) — **не** зеркало URL-путей.
- **D-03:** URL-префикс версии **`/v1/gateway/...`** с Phase 4 (не «версия только в tool_id»).
- **D-04:** При `approval_required` — синхронный ответ с телом `{status: approval_required, approval_id, ...}` **без** выполнения side effect (паритет M1 PEP).

#### Process topology
- **D-05:** Tool Gateway — **in-process** модуль в `uprava-core` (тот же FastAPI process).
- **D-06:** LiteLLM — **библиотека/клиент in-process** + опциональный external proxy URL из Settings; отдельный sidecar не обязателен.
- **D-07:** AgentRuntime (LangGraph) — **in-process** в core; checkpoint state в **Postgres**.
- **D-08:** Новых обязательных compose-сервисов в Phase 4 **нет** (API + существующий OPA).

#### Owner UI migration
- **D-09:** Новый `apps/web/js/gateway.js` с `gatewayExecute(tool_id, payload, idempotency_key)` → `/v1/gateway/execute`; `apiFetch` только для health/auth/static.
- **D-10:** Явная таблица mapping UI-операций → tool ids (рядом с i18n / в JS module).
- **D-11:** OPA deny / `approval_required` — RU-строки из `ru.json`; при approval — deep link на карточку Approval.
- **D-12:** Каждая мутация и каждый логический read с клиента шлёт **новый UUID** `idempotency_key` (не session-wide; reads не кэшируют body по ключу).

#### Agent credentials
- **D-13:** Opaque API token; в DB только **hash**; plaintext показывается **один раз** при issue.
- **D-14:** Credential **per-Agent** (`agent_id` FK); Runtime использует credential агента Task.
- **D-15:** Issue/revoke — Gateway tools `agent.credential.issue` / `agent.credential.revoke` **и** блок в static Owner UI (Agents list/card).
- **D-16:** Runtime → Gateway: header `Authorization: Bearer <agent_token>`; Gateway резолвит `subject.type=agent` (Owner Bearer остаётся отдельным).

#### Runtime execution
- **D-17:** `runtime.start` (через Gateway) создаёт TaskRun и запускает graph **async** в том же process (asyncio task / эквивалент); HTTP сразу возвращает `task_run_id` + status.
- **D-18:** Checkpoint — Postgres (LangGraph Postgres checkpointer или таблица `task_run_checkpoints` — усмотрение researcher).
- **D-19:** `Task.status` двигает **только Core** через Gateway tools (например `task.transition` + существующий FSM); Runtime не пишет status SQL напрямую.
- **D-20:** External read в graph — **опциональная** ветка (`enable_external_read` в start payload или явный tool в plan); иначе skip.

#### OPA ↔ domain tools
- **D-21:** Domain CRUD **не** раздувает §22 ids; OPA input = `tool_id` + `risk_class` (R0 read / R2 write) + resource scope + capabilities.
- **D-22:** Seed: Owner allow на domain R0/R2 + runtime.*; Agent allow на runtime + external read (+ model path as needed); Agent **deny** на Owner-only (credential issue, matrix promote, policy revoke).
- **D-23:** Domain reads (list/get) тоже через Gateway → OPA (R0); типичный Owner allow.

#### Price table / COST-01 live
- **D-24:** Rates в **YAML/JSON конфиге репо** + env override (`MODEL_PRICES_PATH` / Settings); без Owner UI-редактора в Phase 4.
- **D-25:** `currency='RUB'` (как Phase 3 D-10); цены в minor-per-token (или per 1k) в RUB.
- **D-26:** Нет цены для model → skip attribution + metric; model call **не** блокируется (SPEC best-effort).

#### Idempotency store
- **D-27:** Таблица Postgres `gateway_idempotency` (key, request_hash, status, result, created_at, subject).
- **D-28:** Retention **7 дней** (или Settings) + очистка; replay writes в окне.
- **D-29:** Concurrent same key in-flight → wait или **409 in progress**; **без** double execute.
- **D-30:** Reads: key обязателен; всегда fresh; без §41 cache/409 на «другой payload» (см. SPEC).

#### Audit
- **D-31:** Pre + post audit/outbox на каждый execute (tool_id, subject, decision, idempotency_key, latency, result status) — паттерн Phase 2.
- **D-32:** Secrets redact; resource ids + payload **hash**; полный payload только под debug flag.

#### OWNER_DIRECTED prep
- **D-33:** Сначала Gateway `task.create` (Owner или Agent с capability); затем `runtime.start` с `task_id` — start **не** автосоздаёт Task.
- **D-34:** `runtime.start` создаёт **TaskRun**; повторный start на already-running → 409/deny.

#### §22 + Approvals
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

### Deferred Ideas (OUT OF SCOPE)
- LiteLLM as mandatory sidecar compose service — rejected for Phase 4; may revisit ops later
- Redis idempotency / Redis checkpoint — rejected; Postgres only for now
- JSON-RPC Gateway / path-mirrored tool ids — rejected
- Full §37 tool catalog executors — Phase 5+
- Telegram approval channel — Phase 6
- OpenHands vs orch-sidecar — Phase 5 (STATE open question)

None else — discussion stayed within phase scope
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| PLT-03 | Tool Gateway mandatory boundary (M3) | Architecture Patterns (Gateway pipeline), registry + executors, 410 Gone surface, OPA tool_id+risk_class, idempotency store, identity Owner/Agent, Validation Architecture |
| COST-01 | Development cost attributed on every Task/TaskRun (live model feed) | LiteLLM in-process + YAML RUB price table + reuse `create_cost_attribution` (`kind=model`); best-effort skip path; Standard Stack / Code Examples |
</phase_requirements>

## Summary

Phase 4 turns the modular monolith into the Tech Spec M2–M3 control boundary: a single in-process **Tool Gateway** (`POST /v1/gateway/execute`) becomes the only path for domain JSON and side effects; **LangGraph** runs `OWNER_DIRECTED` TaskRuns as AgentRuntime (checkpoints in Postgres, never Task SoT); **LiteLLM** performs model calls and best-effort writes `cost_attributions` (`kind=model`) via the existing Initiative domain writer. Owner static UI migrates to `gateway.js`; former Owner CRUD, `/actions/request`, and `/approvals/*` JSON return **410 Gone**. Empty package stubs `llm/`, `orchestration/`, `domain/tools/` are the intended homes. [VERIFIED: codebase stubs + CONTEXT/SPEC]

Critical gap vs Phase 2: `PolicyService.evaluate` today keys OPA/matrix on §22 `action_type` and path-bypasses non-protected routes (including `/agents` and `/projects`). Gateway must (1) never path-bypass `/v1/gateway/execute`, (2) pass `tool_id` + `risk_class` + `subject.type` for domain/runtime tools per D-21, and (3) keep §22 matrix rows by using **tool_id == action_type** for the sixteen §22 tools. [VERIFIED: `governance/policy_service.py`, `policies/opa/uprava/authz.rego`, registry]

**Primary recommendation:** Ship Alembic `0004_*` (`gateway_idempotency` + `agent_credentials`) → Gateway pipeline wrapping existing domain services → 410 stubs → Agent Bearer identity → LiteLLM accounting wrapper → LangGraph `AsyncPostgresSaver` OWNER_DIRECTED graph → Owner UI/Agents page; pin `langgraph`, `langgraph-checkpoint-postgres`, `litellm` after human-verify of install into project `.venv`.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| `POST /v1/gateway/execute` entry + response shape | API / Backend | — | D-01/D-03; FastAPI router |
| Schema validate / tool registry lookup | API / Backend | — | Tech Spec §36–§37 |
| Identity resolve (Owner Bearer vs Agent token hash) | API / Backend | Database / Storage | D-13–D-16 |
| OPA allow/deny/approval_required | Separate OPA process | API PolicyService | Existing M1; extend input for tool_id+risk+subject |
| Approval SoT create/resolve | Database / Storage | API Gateway tools | D-04/D-35; reuse Phase 2 Approval entity |
| Idempotency store (writes) | Database / Storage | API Gateway | D-27–D-29; Postgres only |
| Domain CRUD executors | API / Backend | Database / Storage | Wrap `domain/initiatives` + repositories — no second SoT |
| Task/TaskRun FSM transitions | API / Backend | Database / Storage | D-19; existing `transition_task` / TaskRun |
| LangGraph graph + interrupt/resume | API / Backend (in-process) | Postgres checkpointer | D-07/D-17/D-18; runtime ≠ Task.status |
| LiteLLM model call | API / Backend (library) | Optional external proxy URL | D-06 |
| COST-01 model attribution | API / Backend | Database `cost_attributions` | Reuse `create_cost_attribution`; best-effort D-26 |
| External read tool | API / Backend | Allowlisted HTTP or fixture | SPEC req 12; R1 risk |
| Owner UI Gateway client + Agents page | Browser / Client | StaticFiles `/ui` | D-09–D-15; UI-SPEC |
| Price table config | CDN / Static (repo YAML) + Settings | — | D-24; no UI editor |
| Health/version/ui/auth allowlist | API / Backend | — | SPEC req 6; never domain JSON |
| Compose OPA + Postgres + Redis | Infra (existing) | — | D-08; no new services |

## Standard Stack

### Core

| Library / Component | Version | Purpose | Why Standard |
|---------------------|---------|---------|--------------|
| FastAPI | **0.141.1** | Gateway route + StaticFiles | Existing control plane [VERIFIED: local `.venv`] |
| SQLAlchemy async + Alembic | **2.0.54** / **1.20.0** | Models + expand migration `0004_*` | ADR-020 / Phase 2–3 [VERIFIED: local `.venv`] |
| Pydantic | **2.13.5** | Execute request/response schemas | Existing [VERIFIED: local `.venv`] |
| httpx | **0.28.1** | OPA client + optional external-read GET | Existing [VERIFIED: local `.venv`] |
| PostgreSQL | **16** (`compose.dev.yml`) | SoT + idempotency + credentials + checkpoints | Variant A [VERIFIED: compose] |
| OPA | **1.20.2** | Authz Decision API | Already on compose [VERIFIED: compose.dev.yml] |
| **langgraph** | **1.2.11** | AgentRuntime graph (OWNER_DIRECTED) | Tech Spec §17 / project settings; official docs [CITED: docs.langchain.com/oss/python/langgraph] [VERIFIED: PyPI 1.2.11] |
| **langgraph-checkpoint-postgres** | **3.1.2** | `AsyncPostgresSaver` for FastAPI async | Official checkpointer list [CITED: reference.langchain.com/python/langgraph/checkpoints] [VERIFIED: PyPI 3.1.2] |
| **litellm** | **1.102.0** | In-process `acompletion` + usage | Tech Spec §21; official token/cost docs [CITED: docs.litellm.ai/docs/completion/token_usage] [VERIFIED: PyPI 1.102.0] |
| psycopg / psycopg-pool | **≥3.2** (project has `psycopg[binary]≥3.2`; pool **3.3.2** via checkpointer dep) | AsyncPostgresSaver pool | Required by checkpoint-postgres [VERIFIED: PyPI requires_dist] |

### Supporting

| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| pytest / pytest-asyncio | **9.1.1** / **1.4.0** | Unit + ASGI integration | Existing [VERIFIED: local `.venv`] |
| PyYAML | prefer stdlib-free: use existing Settings JSON **or** add `PyYAML` only if YAML locked — **recommend JSON+YAML via PyYAML if already transitive; else ship YAML with `yaml.safe_load` after dep pin** | Price table D-24 | See Open Questions / Assumptions |
| secrets / hashlib (stdlib) | — | Opaque token + SHA-256 hash | Agent credentials D-13 |
| uuid (stdlib) / `crypto.randomUUID` (UI) | — | Idempotency keys D-12 | — |

### Alternatives Considered

| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| `AsyncPostgresSaver` (recommended) | Custom `task_run_checkpoints` table | Custom must reimplement channel versions / interrupt resume; fights LangGraph HITL docs — **reject for Phase 4** |
| `asyncio.create_task` (recommended) | Thread pool for graph | Graph is async; threads add sync/async boundary bugs — use create_task + tracked registry for cancel |
| In-process LiteLLM SDK (locked) | LiteLLM Proxy sidecar | Deferred by D-06/CONTEXT; optional `LITELLM_API_BASE` later |
| Redis idempotency | Postgres `gateway_idempotency` | Explicitly rejected in deferred |

**Installation:**

```bash
# Into project .venv only (never system pip):
.venv/bin/pip install 'langgraph==1.2.11' 'langgraph-checkpoint-postgres==3.1.2' 'litellm==1.102.0'
# Pin in pyproject.toml dependencies; then:
.venv/bin/pip install -e '.[dev]'
```

**Version verification (2026-09-21):** PyPI latest `langgraph==1.2.11`, `langgraph-checkpoint-postgres==3.1.2`, `litellm==1.102.0`; FastAPI/SQLAlchemy/httpx/pytest from local `.venv`. [VERIFIED: pip index / PyPI JSON / venv]

**Note:** `litellm` pulls a large dependency set (~90 requires_dist entries). Acceptable under D-06; pin exact version; set `LITELLM_LOCAL_MODEL_COST_MAP=True` in CI if outbound to `api.litellm.ai` is unwanted — Uprava still uses **repo YAML** for RUB attribution, not LiteLLM USD map. [CITED: docs.litellm.ai token_usage]

## Package Legitimacy Audit

> slopcheck 0.6.1 scanned candidates (`slopcheck install …` — scan phase OK; install into system Python blocked by PEP 668 — **do not** use system pip; install only into `.venv`).

| Package | Registry | Age | Downloads | Source Repo | slopcheck | Disposition |
|---------|----------|-----|-----------|-------------|-----------|-------------|
| langgraph | PyPI 1.2.11 | mature (LangChain) | high | github.com/langchain-ai/langgraph | [OK] | Approved — pin 1.2.11 |
| langgraph-checkpoint-postgres | PyPI 3.1.2 | mature | high | github.com/langchain-ai/langgraph/.../checkpoint-postgres | [OK] | Approved — pin 3.1.2 |
| litellm | PyPI 1.102.0 | mature (BerriAI) | high | github.com/BerriAI/litellm | [OK] | Approved — pin 1.102.0; large transitive tree |
| psycopg-pool | PyPI 3.3.2 | mature | high | github.com/psycopg/psycopg | transitive | Approved as checkpointer dependency |
| fastapi / sqlalchemy / httpx / pytest | existing | — | — | — | N/A | Already in project |

**Packages removed due to slopcheck [SLOP] verdict:** none
**Packages flagged as suspicious [SUS]:** none
**Planner gate:** Still add `checkpoint:human-verify` before first `.venv` install (large litellm tree + ADR-002 “later LiteLLM as deploy unit” awareness).

## Architecture Patterns

### System Architecture Diagram

```text
Owner Browser (/ui)                    AgentRuntime (in-process)
  gateway.js ──┐                         │
               │  Bearer Owner|Agent     │ litellm.acompletion
               ▼                         │   └─ best-effort cost_attributions
        POST /v1/gateway/execute         │
               │                         │ enable_external_read?
               ▼                         │   └─ gateway tool http.get_allowlisted
┌────────── Tool Gateway (uprava-core) ─┴──────────────────────┐
│ 1 validate schema + registry                                   │
│ 2 resolve identity → subject{type,id}                          │
│ 3 capabilities_for_subject (Owner vs Agent)                    │
│ 4 PolicyService / OPA (tool_id + risk_class + resource)        │
│ 5 if approval_required → create Approval → return (no execute) │
│ 6 idempotency (writes: replay/409; reads: audit key, fresh)    │
│ 7 audit pre → executor → normalize → audit post                │
└──────────┬─────────────────────────────────────────────────────┘
           │ allow
           ▼
   domain/initiatives, tasks FSM, approvals, policies, runtime.*
           │
           ▼
   Postgres SoT (+ gateway_idempotency, agent_credentials,
                  LangGraph checkpoint tables via AsyncPostgresSaver.setup)

Allowlist (no Gateway): GET /health/*, /version, /ui/*, auth bootstrap
410 Gone: former Owner domain REST, POST /actions/request, /approvals/*
OPA container (existing): Decision API fail-closed
```

### Recommended Project Structure

```text
domain/tools/
├── registry.py              # ToolSpec metadata + Phase-4 enabled set
├── pipeline.py              # Gateway execute pipeline (D-01 order)
├── idempotency.py           # store + concurrent in-progress
├── identity.py              # Owner Bearer | Agent token resolve
├── responses.py             # unified result/deny/approval/NOT_IMPLEMENTED
└── executors/
    ├── domain_initiatives.py
    ├── domain_projects_tasks.py
    ├── approvals_policies.py
    ├── runtime.py
    ├── agent_credentials.py
    ├── external_read.py
    └── section22.py         # tool_id == §22 action_type → existing PEP mutate path

llm/
├── gateway/client.py        # litellm.acompletion wrapper + optional api_base
├── accounting/writer.py     # usage × YAML → create_cost_attribution (best-effort)
└── pricing/
    └── model_prices.yaml    # RUB minor per 1k tokens (D-24/D-25)

orchestration/
├── runtime/protocol.py      # AgentRuntime Protocol (Tech Spec §17)
├── runtime/service.py       # start/resume/cancel/inspect + asyncio task registry
└── langgraph/
    ├── owner_directed.py    # graph definition
    └── checkpointer.py      # AsyncPostgresSaver pool lifecycle

apps/api/routes/
├── gateway.py               # POST /v1/gateway/execute
└── gone.py                  # 410 stubs for retired surfaces

apps/web/js/
├── gateway.js
├── tool-map.js
└── agents.js
```

### Pattern 1: Gateway pipeline (Tech Spec §36 + D-01)

**What:** Ordered stages ending in executor; approval_required short-circuits before side effect.
**When to use:** Every domain/runtime/§22/external call.
**Example:**

```python
# Source: Tech Spec §36 adapted to FastAPI; M1 actions.py parity for approval gate
async def gateway_execute(ctx, tool_id: str, payload: dict, idempotency_key: str):
    spec = registry.require(tool_id)  # or NOT_IMPLEMENTED
    subject = await resolve_subject(ctx.authorization)  # owner | agent
    decision = await policy.evaluate_tool(
        subject=subject,
        tool_id=tool_id,
        risk_class=spec.risk_class,
        resource=payload.get("resource") or {},
        environment=payload.get("environment") or "production",
    )
    if decision.error or not decision.allow:
        await audit_pre_post(...); return Deny(...)
    if decision.approval_required:
        approval = await create_approval(...); return ApprovalRequired(approval_id=...)
    if spec.is_write:
        slot = await idempotency.begin(key, request_hash, subject)
        if slot.replay: return slot.result
        if slot.in_progress: raise HTTPException(409, "in_progress")
    result = await spec.executor(ctx, payload)
    if spec.is_write:
        await idempotency.complete(key, result)
    return Ok(result)
```

### Pattern 2: LangGraph not-SoT + Core transitions

**What:** Graph nodes call Gateway tools (same process, Agent Bearer) for `task.transition`; never `UPDATE tasks SET status`.
**When to use:** All runtime status changes (D-19).
**Example:**

```python
# Source: docs.langchain.com/oss/python/langgraph/interrupts + Tech Spec §16–§17
from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver
from langgraph.types import Command, interrupt

# thread_id = str(task_run_id)  # keep <255 chars per official persistence docs
config = {"configurable": {"thread_id": str(task_run_id)}}

# On §22 approval_required from Gateway inside a node:
approved = interrupt({"approval_id": approval_id})
# Owner approves via approval.approve tool → runtime.resume sends Command(resume=True)
```

### Pattern 3: Best-effort COST-01 writer

**What:** After successful `acompletion`, compute RUB minor from YAML; call domain writer; swallow errors.
**When to use:** Every successful model completion in OWNER_DIRECTED graph.
**Example:**

```python
# Source: docs.litellm.ai completion token usage + domain/initiatives/service.py
resp = await litellm.acompletion(model=alias, messages=messages, api_base=settings.litellm_api_base)
usage = resp.usage  # prompt_tokens / completion_tokens
try:
    amount = price_table.amount_minor(model=alias, usage=usage)  # None → skip
    if amount is None:
        metrics.inc("cost.skip_no_price", model=alias)
    else:
        await create_cost_attribution(..., kind="model", amount_minor=amount, currency="RUB")
except Exception:
    metrics.inc("cost.write_failed"); log.exception("cost attribution failed")
# never raise into model success path (D-26)
```

### Anti-Patterns to Avoid

- **Treating LangGraph completed as Task SUCCEEDED** — violates Tech Spec §16 / D-19.
- **Path-mirroring tool ids** (`POST /initiatives` → tool `initiatives`) — rejected D-02.
- **Thin-proxy dual-run of old REST** — rejected; hard 410.
- **Fail-closed model on accounting failure** — rejected; best-effort only.
- **Bypassing Gateway from Runtime via direct SQL/service calls for side effects** — PLT-03 fail; Runtime must present Agent Bearer to Gateway (even in-process).
- **Reusing one UI idempotency_key across ops** — D-12.
- **Storing Agent plaintext token** — D-13.
- **Expanding §22 ACTION_TYPES for every initiative.* tool** — D-21.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Graph checkpoint + interrupt resume | Custom JSON blob table | `AsyncPostgresSaver` | Official HITL requires checkpointer semantics [CITED: langgraph interrupts docs] |
| Multi-provider LLM client | Custom OpenAI/Anthropic wrappers | `litellm.acompletion` | Tech Spec §21; usage helpers [CITED: docs.litellm.ai] |
| Idempotency race | Application-only dict | Postgres unique key + status `in_progress`/`completed` | D-27/D-29; survive multi-worker later |
| Cost math SoT | Parallel cost ledger | `create_cost_attribution` | Phase 3 SoT; COST-01 continuity |
| OPA HTTP client | New client | Existing `OpaClient` / `PolicyService` | Fail-closed already tested |
| Owner UI framework | React/Vite | Static HTML + `gateway.js` | UI-SPEC locked |

**Key insight:** Phase 4 is mostly **composition and enforcement** of existing Core services behind one PEP — not a greenfield platform.

## Common Pitfalls

### Pitfall 1: `is_non_protected_path` still allows `/agents` / `/projects`
**What goes wrong:** Domain GETs bypass OPA forever; PLT-03 fails.
**Why it happens:** M1 D-09 listed those paths as non-protected reads.
**How to avoid:** Narrow allowlist to health/version/ui (+ optional ops — see Open Questions); Gateway path never bypasses.
**Warning signs:** Integration test can still `GET /projects` without Gateway and get 200.

### Pitfall 2: Double execute under concurrent idempotency keys
**What goes wrong:** Two in-flight writes mutate twice.
**Why it happens:** Read-then-insert without unique constraint / status lock.
**How to avoid:** UNIQUE(`idempotency_key`) + row status `in_progress`; second caller gets **409 in progress** (D-29). Prefer advisory lock or `INSERT … ON CONFLICT`.
**Warning signs:** Flaky tests under `asyncio.gather` duplicate creates.

### Pitfall 3: AsyncPostgresSaver connection / pool settings
**What goes wrong:** `OperationalError` / SSL closed / prepared statement issues.
**Why it happens:** Pool without `autocommit=True`, `prepare_threshold=None`.
**How to avoid:** Follow official aio saver + pool kwargs; call `await checkpointer.setup()` once at lifespan. [CITED: AsyncPostgresSaver docs / GH issues]
**Warning signs:** Failures only under load or after idle.

### Pitfall 4: `create_cost_attribution` hardcodes `actor_type="owner"` and commits
**What goes wrong:** Agent-run costs mis-audited; nested session commit breaks Gateway txn.
**Why it happens:** Phase 3 Owner-only API assumption.
**How to avoid:** Extend writer to accept `actor_type`/`actor_id`; provide `commit=False` or session-owned variant for Gateway/Runtime.
**Warning signs:** Audit rows always `owner` during Agent runs; `InterfaceError` after double commit.

### Pitfall 5: M0/M1/M3 tests still hit retired REST
**What goes wrong:** CI red after 410.
**Why it happens:** `tests/integration/test_api_m0.py`, approvals, initiatives use direct paths.
**How to avoid:** Wave 0 rewrite helpers to `gateway_execute` ASGI client; keep health/version assertions.
**Warning signs:** Mass 410 failures on first Gateway merge.

### Pitfall 6: Interrupt node restarts from beginning
**What goes wrong:** Side effect before `interrupt()` re-runs on resume.
**Why it happens:** LangGraph resume semantics restart the node.
**How to avoid:** Call Gateway / mutate **after** interrupt returns; or make pre-interrupt work idempotent. [CITED: langgraph interrupts docs]
**Warning signs:** Duplicate Approval rows on resume.

### Pitfall 7: LiteLLM USD `response_cost` vs RUB SoT
**What goes wrong:** Writing USD floats into `amount_minor`.
**Why it happens:** LiteLLM helpers return USD.
**How to avoid:** Ignore LiteLLM USD for SoT; use repo YAML RUB minor × tokens only (D-25).
**Warning signs:** Absurd `amount_minor` or currency mismatches.

## Code Examples

### AsyncPostgresSaver (recommended D-18)

```python
# Source: https://reference.langchain.com/python/langgraph/checkpoints
from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver

async with AsyncPostgresSaver.from_conn_string(psycopg_dsn) as checkpointer:
    await checkpointer.setup()
    graph = builder.compile(checkpointer=checkpointer)
```

**Production preference:** lifespan-managed `AsyncConnectionPool` with `kwargs={"autocommit": True, "prepare_threshold": None}` then `AsyncPostgresSaver(pool)`.

### AgentRuntime Protocol (Tech Spec §17)

```python
# Source: spec/Uprava_TECHNICAL_SPEC_v0.2.md §17
class AgentRuntime(Protocol):
    async def start_run(self, request: RunRequest) -> RunHandle: ...
    async def resume_run(self, run_id, input: ResumeInput) -> RunHandle: ...
    async def cancel_run(self, run_id) -> None: ...
    async def get_status(self, run_id) -> RunStatus: ...
```

Map Gateway tools: `runtime.start|resume|cancel|inspect` → these methods. `start` returns immediately after spawning `asyncio.create_task` (D-17).

### Recommended tool id catalog (discretion — locked prefixes)

| Group | tool_id | risk | Notes |
|-------|---------|------|-------|
| Initiatives | `initiative.list/get/create/update`, `initiative.profile.assign`, `initiative.stage.toggle` | R0/R2 | UI-SPEC map |
| Costs | `cost.list`, `cost.create` | R0/R2 | |
| Projects | `project.list`, `project.link_initiative`, `project.economics.update` | R0/R2 | |
| Tasks | `task.list`, `task.create`, `task.get`, `task.transition` | R0/R2 | D-33/D-19 |
| Profiles | `pipeline_profile.list` | R0 | |
| Economics | `economics.commercial_ai_cost.get` | R0 | was GET `/economics/...` |
| Runtime | `runtime.start/resume/cancel/inspect` | R2/R0 | |
| Approvals | `approval.list/get/approve/reject` | R0/R2 | D-35 |
| Policies | `policy.always_allow`, `policy.revoke` | R2 | D-36 |
| Agents | `agent.list`, `agent.credential.issue/revoke` | R0/R2 | D-15 |
| External | `http.get_allowlisted` | R1 | SPEC req 12 |
| §22 | **same string as `ACTION_TYPES`** | matrix-driven | reuse approval_matrix rows |
| Stubs | coding/Telegram/git-write/… | — | `NOT_IMPLEMENTED` |

### YAML price table (discretion)

```yaml
# llm/pricing/model_prices.yaml — amounts are RUB minor per 1_000 tokens
currency: RUB
unit: per_1k_tokens
models:
  research-cheap:
    input_minor_per_1k: 50
    output_minor_per_1k: 150
  # missing model → skip + metric cost.skip_no_price
```

Metric name recommendation: `uprava_cost_skip_no_price_total` (log+counter; Prometheus later).

### External read in CI (discretion)

Prefer **fixture adapter** when `settings.external_read_mode=fixture` (default in tests); production `httpx` GET to allowlisted hosts only. Maps UNKNOWN on timeout/partial response (Tech Spec §39).

## State of the Art

| Old Approach (M0–M3 code) | Current Approach (Phase 4) | When Changed | Impact |
|---------------------------|----------------------------|--------------|--------|
| Owner Bearer CRUD without OPA | Gateway + OPA on R0/R2 | Phase 4 | PLT-03 |
| `POST /actions/request` PEP | Gateway tools; route 410 | Phase 4 | Single PEP |
| Manual `cost.create` only | LiteLLM live writer + manual tool | Phase 4 | COST-01 live |
| No AgentRuntime | LangGraph OWNER_DIRECTED | Phase 4 | M2 |
| Path non-protected `/agents` `/projects` | Domain via Gateway | Phase 4 | Allowlist shrink |

**Deprecated/outdated:**
- Direct `/initiatives|/projects|/tasks|/approvals|/actions/request` JSON — **410**.
- Treating M1 Open Q1 “CRUD without OPA” as permanent — superseded.

## Discretion Recommendations (planner-ready)

| Topic | Recommendation | Confidence |
|-------|----------------|------------|
| Checkpointer | **`AsyncPostgresSaver`** (+ pool); do not invent `task_run_checkpoints` | HIGH |
| Async start | **`asyncio.create_task`** + `dict[task_run_id, asyncio.Task]` for cancel; guard with try/finally status via Gateway | HIGH |
| §22 tool ids | **Identical to `ACTION_TYPES` strings** | HIGH |
| OPA domain seed | New Rego ruleset / data doc: `subject.type` + `action.tool` + `action.risk` ∈ {R0,R1,R2}; Owner allow R0/R2 domain; Agent allow runtime.* + `http.get_allowlisted` + selected reads; deny credential/policy tools for agent | MEDIUM |
| Price format | YAML above; Settings `model_prices_path` | HIGH |
| External read CI | Fixture default | HIGH |
| Ops routes `/audit/events`, `/ops/*` | Keep as **Owner Bearer ops allowlist** (not domain JSON) for Phase 4 continuity; document extension of SPEC allowlist | MEDIUM |

## File Touch List (planner)

| Path | Action |
|------|--------|
| `pyproject.toml` | Add langgraph / checkpoint-postgres / litellm pins |
| `storage/migrations/versions/0004_*.py` | `gateway_idempotency`, `agent_credentials` (+ indexes) |
| `storage/db/models.py` | New ORM models |
| `domain/tools/**` | Registry + pipeline + executors (new) |
| `governance/policy_service.py` | `evaluate_tool` / subject.type; stop wrong path bypass |
| `governance/permissions/capabilities.py` | Agent capability set (D-22) |
| `governance/protected_actions/registry.py` | Shrink `is_non_protected_path`; Gateway never listed |
| `policies/opa/uprava/authz.rego` (+ data seed) | Domain R0/R2 + subject.type |
| `apps/api/routes/gateway.py` | New |
| `apps/api/routes/{api,initiatives,actions,approvals,policies}.py` | 410 domain/governance JSON; keep health/version |
| `apps/api/auth.py` | `resolve_gateway_subject` / Agent bearer |
| `apps/api/settings.py` | `model_prices_path`, `litellm_api_base`, retention days |
| `apps/api/main.py` | Mount gateway router; lifespan checkpointer + price load |
| `domain/initiatives/service.py` | Actor-type + optional commit for cost writer |
| `llm/**`, `orchestration/**` | Fill stubs |
| `llm/pricing/model_prices.yaml` | Seed prices |
| `apps/web/js/gateway.js`, `tool-map.js`, `agents.js` | New |
| `apps/web/agents.html` + nav on existing pages | New / update |
| `apps/web/i18n/ru.json` | gateway.* / agents.* / nav.agents |
| `apps/web/js/{initiatives,approvals}.js` | Migrate to Gateway |
| `tests/integration/test_gateway_m3.py` (new) + update M0/M1/M2 | Nyquist |
| `tests/unit/test_*gateway*`, `test_pricing*`, `test_runtime*` | Unit |

## Recommended Plan Wave Structure

| Wave | Focus | Depends | Exit criteria |
|------|-------|---------|---------------|
| **0** | Nyquist stubs + pin deps + Alembic 0004 DDL + test helpers `gateway_call()` | — | Stubs skipped/red→structure; migration applies |
| **1** | Gateway router + registry + identity Owner-only + idempotency + audit pre/post + NOT_IMPLEMENTED | 0 | Execute echo/stub tool; missing key → 400; write replay |
| **2** | Domain executors + OPA tool_id/risk seed + 410 on old CRUD/actions/approvals | 1 | Initiative create via Gateway; POST /initiatives → 410; OPA deny no SoT change |
| **3** | Agent credentials issue/revoke + Agent subject + capability deny tests | 2 | Revoke → deny; Owner-only tools blocked for Agent |
| **4** | LiteLLM wrapper + YAML pricing + best-effort cost writer (mock completion) | 2 | N completions → N attributions; no price → skip metric; writer fail ≠ model fail |
| **5** | LangGraph OWNER_DIRECTED + AsyncPostgresSaver + runtime.* tools + optional external read | 3,4 | start→inspect; Task.status only via Gateway; unsupported type explicit; cancel works |
| **6** | Owner UI migration + Agents page + i18n (UI-SPEC) | 2,3 | UI create initiative/cost/link; approvals via Gateway; credential reveal once |
| **7** | §22 tools as Gateway wrappers + interrupt/resume path + full suite unskip | 5,6 | POST /actions/request → 410; §22 via Gateway; Nyquist green |

Parallelism: Waves 4 and 3 can start after Wave 2; Wave 6 after 2–3.

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | PyYAML may be needed for YAML prices; alternatively ship JSON only | Standard Stack | Extra dep or format change |
| A2 | Keeping `/audit/events` + `/ops/*` as Owner ops allowlist is acceptable under SPEC spirit | Discretion | Must Gateway-wrap or 410 if Owner rejects |
| A3 | `create_cost_attribution` can be safely extended without breaking Phase 3 UI cost form | Pitfalls | Broader regression |
| A4 | In-process Gateway call from Runtime with Agent Bearer is sufficient (no HTTP loopback required) | Architecture | May need ASGI self-call for middleware parity |
| A5 | LiteLLM 1.102.x `acompletion` usage shape stable for prompt/completion tokens | COST-01 | Adapter tweak |

**If empty of critical locks:** A2 needs Owner confirm only if allowlist interpretation contested; others are implementer defaults.

## Open Questions (RESOLVED)

1. **Ops / audit routes allowlist** — **RESOLVED**
   - What we know: SPEC lists health/version/ui/auth only; code today treats `/audit/events` as non-protected.
   - Resolution (used in plans 04-03 / 04-10): Keep Owner Bearer ops allowlist for `/audit/events` + `/ops/*`; do **not** 410 them. Document as explicit allowlist extension in Gateway allowlist shrink + 410 surface. Domain JSON still 410.

2. **In-process vs HTTP loopback for Runtime→Gateway** — **RESOLVED**
   - What we know: Same process (D-05/D-07); identity must be Agent Bearer (D-16).
   - Resolution (used in plans 04-03 / 04-07): Shared `gateway_execute()` / `pipeline.gateway_execute` used by router **and** Runtime (same code path); inject subject from verified Agent token — **no network hop**, no ASGI loopback.

3. **Minimum model providers for M2 “≥2 providers”** — **RESOLVED**
   - What we know: Tech Spec M2 mentions ≥2 providers; Phase 4 SPEC requires ≥1 completion via LiteLLM.
   - Resolution (used in plans 04-06 / 04-07): One mock/`mock_response` provider in CI + aliases in Settings; second provider config stub only — full multi-provider routing deferred beyond Phase 4.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Python | Runtime | ✓ | 3.13.7 | — |
| Project `.venv` | Deps/tests | ✓ | FastAPI 0.141.1 etc. | — |
| Docker | compose Postgres/OPA/Redis | ✓ | 29.4.0 | — |
| Postgres on :5434 | Integration tests | ✗ at research time (`pg_isready` no response) | — | `docker compose -f compose.dev.yml up -d postgres redis opa` before suite |
| OPA image | Policy | ✓ in compose file | 1.20.2 | — |
| langgraph / litellm in venv | Runtime/LLM | ✗ not installed yet | — | Wave 0 pip into `.venv` |
| ctx7 CLI | Doc lookup | ✗ | — | Official docs via WebFetch (done) |
| Redis | Outbox (existing) | compose present | 7-alpine | Required for full suite parity |

**Missing dependencies with no fallback:**
- None for planning — Postgres must be up for integration Wave exit.

**Missing dependencies with fallback:**
- Live LLM provider keys → mock/`litellm` `mock_response` in unit/integration (official pattern).

## Validation Architecture

> `workflow.nyquist_validation` absent in `.planning/config.json` → treated as **enabled**.

### Test Framework

| Property | Value |
|----------|-------|
| Framework | pytest **9.1.1** + pytest-asyncio **1.4.0** |
| Config file | `pyproject.toml` `[tool.pytest.ini_options]` |
| Quick run command | `pytest tests/unit -q` |
| Full suite command | `pytest tests -q` (Postgres/`DATABASE_URL` on `:5434`) |

### Phase Requirements → Test Map

| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| PLT-03 | Domain mutate via Gateway+OPA allow; deny → no SoT change | integration | `pytest tests/integration/test_gateway_m3.py -q -k gateway_allow_deny` | ❌ Wave 0 |
| PLT-03 | Direct REST domain → 410; `/actions/request` → 410 | integration | `pytest tests/integration/test_gateway_m3.py -q -k gone_410` | ❌ Wave 0 |
| PLT-03 | Agent cannot EXTERNAL_WRITE / Owner-only tools | integration | `pytest tests/integration/test_gateway_m3.py -q -k agent_deny` | ❌ Wave 0 |
| PLT-03 | Idempotency write replay + 409 conflict; read key required fresh | integration | `pytest tests/integration/test_gateway_m3.py -q -k idempotency` | ❌ Wave 0 |
| PLT-03 | §22 tool via Gateway; approval_required no side effect | integration | `pytest tests/integration/test_gateway_m3.py -q -k section22` | ❌ Wave 0 |
| COST-01 | N completions → N `kind=model` attributions when priced | integration | `pytest tests/integration/test_gateway_m3.py -q -k cost_live` | ❌ Wave 0 |
| COST-01 | No price → completion OK + skip signal; writer fail ≠ model fail | unit + integration | `pytest tests/unit/test_pricing.py tests/integration/test_gateway_m3.py -q -k cost_skip` | ❌ Wave 0 |
| SPEC-1 | Runtime start/inspect/cancel; Task.status unchanged without Gateway transition | integration | `pytest tests/integration/test_runtime_m2.py -q` | ❌ Wave 0 |
| SPEC-2 | OWNER_DIRECTED happy path; other types unsupported | integration | `pytest tests/integration/test_runtime_m2.py -q -k owner_directed` | ❌ Wave 0 |
| SPEC-12 | External read allow/deny/UNKNOWN | integration | `pytest tests/integration/test_gateway_m3.py -q -k external_read` | ❌ Wave 0 |
| UI-SPEC | i18n keys present; no domain apiFetch | unit | `pytest tests/unit/test_i18n_dictionary.py -q` (extend) | ✅ extend |
| — | Health/version still direct | integration | `pytest tests/integration/test_api_m0.py -q -k health` | ✅ adapt |
| — | M0 CRUD expectations | integration | rewrite to Gateway or mark gone | ✅ must update |

### Sampling Rate

- **Per task commit:** `pytest tests/unit -q`
- **Per wave merge:** `pytest tests -q` with compose Postgres (+ OPA for policy waves)
- **Phase gate:** Full suite green before `/gsd-verify-work`

### Wave 0 Gaps

- [ ] `tests/integration/test_gateway_m3.py` — PLT-03 / idempotency / 410 / identity / external read / cost live
- [ ] `tests/integration/test_runtime_m2.py` — AgentRuntime not-SoT + OWNER_DIRECTED
- [ ] `tests/unit/test_pricing.py` — YAML × usage → minor; skip path
- [ ] `tests/unit/test_gateway_idempotency.py` — concurrent in_progress
- [ ] `tests/conftest.py` — `gateway_execute` helper + Agent token fixture
- [ ] Update `test_api_m0.py` / `test_initiatives_m2.py` / `test_approvals_m1.py` for 410 + Gateway
- [ ] Framework install: `.venv/bin/pip install langgraph==1.2.11 langgraph-checkpoint-postgres==3.1.2 litellm==1.102.0`

## Security Domain

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | yes | Owner Bearer + opaque Agent token (hash-at-rest) |
| V3 Session Management | partial | sessionStorage Owner token (existing); no Agent token in browser storage except one-time reveal |
| V4 Access Control | yes | OPA default-deny + subject.type capabilities (D-21/D-22) |
| V5 Input Validation | yes | Pydantic tool payload schemas per registry |
| V6 Cryptography | yes | `secrets.token_urlsafe` + SHA-256/HMAC hash; never roll own crypto |

### Known Threat Patterns for Gateway + Runtime

| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Agent presents Owner token / forged capabilities | Elevation | Server-side capability derivation; never trust body capabilities |
| Replay / double spend side effect | Tampering | Idempotency key + request hash (D-27–D-29) |
| OPA down → allow | Elevation | Existing fail-closed Decision.error |
| Prompt injection → direct SQL/side effect | Tampering | All effects only via Gateway executors |
| Token leakage in audit | Information disclosure | Redact secrets; payload hash (D-32) |
| SSRF via external read | Information disclosure | Host allowlist; fixture in CI |
| Checkpoint as Task SoT spoof | Spoofing | D-19; tests assert status only via Core transitions |

## Project Constraints (from `.cursor/rules/`)

| Directive | Implication for Phase 4 |
|-----------|-------------------------|
| Commit after each significant change (Owner-approved) | Planner/executor: atomic commits per wave/task; use repo HEREDOC commit style; no secret commits |
| No force-push / no `--no-verify` unless explicit | Standard git safety |

**Note:** `./CLAUDE.md` not present in repo root at research time. `response_language: ru` in `.planning/config.json` — Owner-facing UI strings Russian via `ru.json` only.

## Sources

### Primary (HIGH confidence)

- CONTEXT/SPEC/UI-SPEC Phase 4 — locked decisions & acceptance
- `spec/Uprava_TECHNICAL_SPEC_v0.2.md` §16–§17, §21–§22, §36–§41, §43–§44, M2/M3, §116
- `spec/Uprava_v0.2_Bootstrap_Specification.md` §14 Tool Gateway
- `docs/adr/002-modular-monolith.md`, `docs/adr/021-initiative-modes-coding-kernel.md`
- Code: `governance/policy_service.py`, `apps/api/routes/actions.py`, `domain/initiatives/service.py`, `governance/protected_actions/registry.py`, `apps/api/auth.py`, package stubs
- [CITED: docs.langchain.com/oss/python/langgraph/persistence](https://docs.langchain.com/oss/python/langgraph/persistence)
- [CITED: docs.langchain.com/oss/python/langgraph/interrupts](https://docs.langchain.com/oss/python/langgraph/interrupts)
- [CITED: reference.langchain.com/python/langgraph/checkpoints](https://reference.langchain.com/python/langgraph/checkpoints)
- [CITED: docs.litellm.ai/docs/completion/token_usage](https://docs.litellm.ai/docs/completion/token_usage)
- PyPI versions + slopcheck [OK] for langgraph / litellm / langgraph-checkpoint-postgres (2026-09-21)

### Secondary (MEDIUM confidence)

- Phase 2 / Phase 3 RESEARCH.md patterns (OPA PEP, cost_attributions)
- GitHub discussion on AsyncPostgresSaver pool kwargs (connection resilience)

### Tertiary (LOW confidence)

- Exact production LiteLLM proxy URL / provider keys — ops-specific, not in repo

## Metadata

**Confidence breakdown:**
- Standard stack: **HIGH** — versions verified on PyPI; libs named in Tech Spec + CONTEXT
- Architecture: **HIGH** — maps cleanly onto existing modular monolith + M1 PEP
- Pitfalls: **HIGH** — several verified in current code (allowlist, cost writer commit, test surface)
- OPA Rego detail for domain tools: **MEDIUM** — needs implementation design in PLAN

**Research date:** 2026-09-21
**Valid until:** ~2026-10-21 (langgraph/litellm move quickly — re-verify pins at execute start)
