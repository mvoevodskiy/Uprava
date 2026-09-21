# Phase 4: Runtime & Gateway (M2–M3) - Pattern Map

**Mapped:** 2026-09-21
**Files analyzed:** 28
**Analogs found:** 25 / 28

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match Quality |
|-------------------|------|-----------|----------------|---------------|
| `apps/api/routes/gateway.py` | route | request-response | `apps/api/routes/actions.py` | exact |
| `domain/tools/pipeline.py` | service | request-response | `apps/api/routes/actions.py` + `governance/policy_service.py` | exact |
| `domain/tools/registry.py` | utility | transform | `governance/protected_actions/registry.py` | exact |
| `domain/tools/idempotency.py` | service | CRUD | `storage/repositories/commands.py` (unique + status) | role-match |
| `domain/tools/identity.py` | middleware | request-response | `apps/api/auth.py` | exact |
| `domain/tools/responses.py` | utility | transform | `apps/api/routes/actions.py` (`ActionRequestOut`) | role-match |
| `domain/tools/executors/domain_initiatives.py` | service | CRUD | `apps/api/routes/initiatives.py` → `domain/initiatives/service.py` | exact |
| `domain/tools/executors/domain_projects_tasks.py` | service | CRUD | `apps/api/routes/api.py` + `storage/repositories/commands.py` | exact |
| `domain/tools/executors/approvals_policies.py` | service | CRUD | `apps/api/routes/approvals.py` + `policies.py` | exact |
| `domain/tools/executors/section22.py` | service | request-response | `apps/api/routes/actions.py` + `domain/approvals/service.py` | exact |
| `domain/tools/executors/runtime.py` | service | event-driven | `storage/repositories/commands.py` (`create_task_run`) | role-match |
| `domain/tools/executors/agent_credentials.py` | service | CRUD | `storage/repositories/commands.py` (create+audit) | role-match |
| `domain/tools/executors/external_read.py` | service | request-response | `governance/policy_client/client.py` (httpx) | partial |
| `apps/api/routes/gone.py` (or 410 stubs in existing routers) | route | request-response | `apps/api/routes/api.py` (router shape) | role-match |
| `apps/api/auth.py` | middleware | request-response | `apps/api/auth.py` (extend) | exact |
| `apps/api/settings.py` | config | — | `apps/api/settings.py` | exact |
| `apps/api/main.py` | config | — | `apps/api/main.py` | exact |
| `governance/policy_service.py` | service | request-response | `governance/policy_service.py` (extend `evaluate`) | exact |
| `governance/permissions/capabilities.py` | utility | transform | `governance/permissions/capabilities.py` | exact |
| `governance/protected_actions/registry.py` | utility | transform | `governance/protected_actions/registry.py` | exact |
| `policies/opa/uprava/authz.rego` | config | request-response | `policies/opa/uprava/authz.rego` | exact |
| `storage/migrations/versions/0004_*.py` | migration | CRUD | `storage/migrations/versions/0003_initiative_domain.py` | exact |
| `storage/db/models.py` | model | CRUD | `storage/db/models.py` (`Agent`, `CostAttribution`) | exact |
| `domain/initiatives/service.py` | service | CRUD | `create_cost_attribution` (extend actor/commit) | exact |
| `llm/gateway/client.py` | service | request-response | *(greenfield; RESEARCH Pattern 3)* | none |
| `llm/accounting/writer.py` | service | CRUD | `domain/initiatives/service.py` (`create_cost_attribution`) | exact |
| `llm/pricing/model_prices.yaml` | config | — | *(greenfield YAML; RESEARCH discretionary format)* | none |
| `orchestration/runtime/service.py` | service | event-driven | `storage/repositories/commands.py` + `domain/tasks/state_machine.py` | role-match |
| `orchestration/langgraph/owner_directed.py` | service | event-driven | *(greenfield LangGraph; RESEARCH Pattern 2)* | none |
| `orchestration/langgraph/checkpointer.py` | provider | file-I/O | *(greenfield AsyncPostgresSaver)* | none |
| `apps/web/js/gateway.js` | component | request-response | `apps/web/js/auth.js` (`apiFetch`) | exact |
| `apps/web/js/tool-map.js` | utility | transform | *(new; pair with gateway.js)* | partial |
| `apps/web/js/agents.js` | component | request-response | `apps/web/js/initiatives.js` | exact |
| `apps/web/agents.html` | component | — | `apps/web/initiatives.html` | exact |
| `apps/web/js/initiatives.js` / `approvals.js` | component | request-response | same files (migrate `apiFetch` → `gatewayExecute`) | exact |
| `apps/web/i18n/ru.json` | config | — | `apps/web/i18n/ru.json` | exact |
| `pyproject.toml` | config | — | existing deps block | exact |
| `tests/integration/test_gateway_m3.py` | test | request-response | `tests/integration/test_approvals_m1.py` | exact |
| `tests/integration/test_runtime_m2.py` | test | event-driven | `tests/integration/test_api_m0.py` | role-match |
| `tests/unit/test_pricing.py` / `test_gateway_idempotency.py` | test | transform | `tests/unit/test_policy_fail_closed.py` | role-match |
| `tests/conftest.py` | test | — | `tests/conftest.py` (extend helpers) | exact |

## Pattern Assignments

### `apps/api/routes/gateway.py` (route, request-response)

**Analog:** `apps/api/routes/actions.py`

**Imports pattern** (lines 9–24):
```python
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.auth import require_owner  # → replace with resolve_gateway_subject
from apps.api.deps import get_policy_service
from governance.policy_service import PolicyService
from observability.audit.writer import write_audit
from storage.db.session import get_session
from storage.outbox.service import enqueue_outbox
```

**Core PEP pattern** (lines 38–126) — copy order: evaluate → fail-closed audit → approval_required short-circuit (no mutate) → allow/deny:
```python
@router.post("/actions/request", response_model=ActionRequestOut)
async def post_action_request(
    body: ActionRequestIn,
    response: Response,
    session: AsyncSession = Depends(get_session),
    actor_id: str = Depends(require_owner),
    policy: PolicyService = Depends(get_policy_service),
) -> ActionRequestOut:
    decision = await policy.evaluate(
        actor_id=actor_id,
        action_type=body.action_type,
        resource=body.resource,
        environment=body.environment,
        path="/actions/request",
    )
    if decision.error is not None:
        await write_audit(...); await session.commit()
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail={...})

    if decision.approval_required:
        _ar, approval = await create_action_request_with_approval(...)
        await write_audit(...); await session.commit()
        response.status_code = status.HTTP_202_ACCEPTED
        return ActionRequestOut(decision="approval_required", approval_id=approval.id, ...)
```

**Planner note:** Mount as `POST /v1/gateway/execute`; thin router that calls `domain.tools.pipeline.gateway_execute`. Do **not** pass `path` that hits `is_non_protected_path`. Identity via new subject resolver (Owner | Agent).

---

### `domain/tools/pipeline.py` (service, request-response)

**Analog:** Same PEP body as `actions.py` + `PolicyService.evaluate` (lines 66–101 of `governance/policy_service.py`)

**OPA evaluate core** (lines 66–101):
```python
async def evaluate(
    self,
    actor_id: str,
    action_type: str,
    resource: dict[str, Any],
    environment: str,
    *,
    path: str | None = None,
    risk: str | None = None,
) -> Decision:
    if path is not None and is_non_protected_path(path):
        return Decision(allow=True, approval_required=False, constraints={}, error=None)

    if hard_kill_applies(self._settings, action_type):
        return deny(error="hard_kill")

    caps = capabilities_for_actor(actor_id)
    action: dict[str, Any] = {"tool": action_type}
    if risk is not None:
        action["risk"] = risk

    input_doc: dict[str, Any] = {
        "actor": {"id": actor_id, "capabilities": caps},
        "action": action,
        "resource": resource,
        "environment": environment,
        "kill_flags": kill_flags_from_settings(self._settings),
    }
    return await self._opa.decide(input_doc)
```

**Extend for Gateway:** add `evaluate_tool(subject, tool_id, risk_class, resource, environment)` that:
1. Never uses path-bypass for `/v1/gateway/execute`
2. Sets `action.tool` = `tool_id`, `action.risk` = `R0|R1|R2`
3. Puts `subject.type` / `subject.id` into OPA input (new field; keep `actor` for §22 compatibility)
4. Uses `capabilities_for_subject(subject)` instead of Owner-only list

**Audit pattern** — reuse `observability/audit/writer.py` lines 11–33:
```python
async def write_audit(
    session: AsyncSession,
    *,
    event_type: str,
    payload: dict[str, Any] | None = None,
    actor_type: str = "system",
    actor_id: str | None = None,
    ...
) -> AuditEvent:
    event = AuditEvent(...)
    session.add(event)
    await session.flush()
    return event
```

Pre + post Gateway events: `gateway.execute.pre` / `gateway.execute.post` (or extend `opa.*` with `tool_id` + `idempotency_key` hash per D-31/D-32).

---

### `domain/tools/registry.py` (utility, transform)

**Analog:** `governance/protected_actions/registry.py`

**Frozenset catalog pattern** (lines 6–25, 74–99):
```python
ACTION_TYPES: frozenset[str] = frozenset({...})

_NON_PROTECTED_EXACT: frozenset[str] = frozenset({
    "/health/live",
    "/health/ready",
    "/version",
    "/agents",       # ← shrink in Phase 4 (Pitfall 1)
    "/projects",
    "/audit/events",
})

def is_non_protected_path(path: str) -> bool:
    normalized = path.split("?", 1)[0].rstrip("/") or "/"
    if normalized in _NON_PROTECTED_EXACT:
        return True
    if normalized.startswith("/ui/") or normalized == "/ui":
        return True
    return False
```

**Copy for ToolSpec:** frozenset/dict of enabled Phase-4 tool_ids with `risk_class`, `is_write`, `executor` callable. §22 tools: **tool_id == ACTION_TYPES string**. Unknown → `NOT_IMPLEMENTED` status (do not execute).

**Allowlist shrink (same file):** remove `/agents`, `/projects` from `_NON_PROTECTED_EXACT`; keep health/version/ui; optionally keep `/audit/events` + `/ops/*` as Owner ops allowlist (RESEARCH A2).

---

### `domain/tools/identity.py` + `apps/api/auth.py` (middleware, request-response)

**Analog:** `apps/api/auth.py` (full file)

```python
from fastapi import Depends, HTTPException, Security, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from apps.api.settings import Settings, get_settings

_bearer = HTTPBearer(auto_error=False)

async def require_owner(
    credentials: HTTPAuthorizationCredentials | None = Security(_bearer),
    settings: Settings = Depends(get_settings),
) -> str:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Bearer token required")
    if credentials.credentials != settings.owner_api_token:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid token")
    return "owner"
```

**Extend pattern:**
1. Keep `require_owner` for remaining ops allowlist routes.
2. Add `resolve_gateway_subject(credentials, session) -> Subject`:
   - If token == `settings.owner_api_token` → `{type: "owner", id: "owner"}`
   - Else SHA-256(token) lookup in `agent_credentials` (active) → `{type: "agent", id: agent_id}`
   - Else 401
3. Never trust client-supplied `subject` / capabilities (capabilities.py docstring lines 23–28).

**Capabilities analog** (`governance/permissions/capabilities.py` lines 6–31):
```python
_OWNER_CAPABILITIES: tuple[str, ...] = (
    "task.create", "tool.external_read", "tool.external_write", ...
)

def capabilities_for_actor(actor_id: str) -> list[str]:
    if actor_id in {"owner", "manager", "cfo"}:
        return list(_OWNER_CAPABILITIES)
    return []
```

Add `_AGENT_CAPABILITIES` (runtime.* + `http.get_allowlisted` + selected reads; **exclude** `agent.credential.*`, `policy.*`) and `capabilities_for_subject(subject)`.

---

### `domain/tools/executors/domain_initiatives.py` (service, CRUD)

**Analog:** `apps/api/routes/initiatives.py` + `domain/initiatives/service.py`

**Error mapping** (initiatives routes lines 49–56):
```python
def _map_domain_error(exc: Exception) -> HTTPException:
    if isinstance(exc, NotFoundError):
        return HTTPException(status.HTTP_404_NOT_FOUND, str(exc))
    if isinstance(exc, ValidationError):
        return HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc))
    if isinstance(exc, ConflictError):
        return HTTPException(status.HTTP_409_CONFLICT, str(exc))
    raise exc
```

**Executor shape:** call existing service functions (`create_initiative`, `create_cost_attribution`, `link_project_to_initiative`, …) — **no second SoT**. Map Gateway unified errors to `result` / deny status codes inside pipeline, not duplicate HTTPException unless bubbling.

---

### `domain/tools/executors/domain_projects_tasks.py` (service, CRUD)

**Analog:** `storage/repositories/commands.py`

**TaskRun create** (lines 202–246) — Runtime `runtime.start` must create TaskRun via this pattern (or wrap it), then spawn graph:
```python
async def create_task_run(session, *, task_id, agent_version_id, actor_id) -> TaskRun:
    task = await session.get(Task, task_id)
    if task is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Task not found")
    attempt = await session.scalar(
        select(func.coalesce(func.max(TaskRun.attempt), 0)).where(TaskRun.task_id == task_id)
    )
    run = TaskRun(
        task_id=task_id,
        attempt=int(attempt or 0) + 1,
        agent_version_id=agent_version_id,
        status=TaskStatus.CREATED.value,
        correlation_id=task.correlation_id,
    )
    session.add(run)
    await session.flush()
    await write_audit(...); await enqueue_outbox(...)
    await session.commit()
    return run
```

**Task transition** (lines 163–199) — only path for `task.transition` tool (D-19); Runtime must call Gateway tool, never `UPDATE tasks SET status`:
```python
async def transition_task(session, *, task_id, target: TaskStatus, actor_id) -> Task:
    current = TaskStatus(task.status)
    assert_transition(current, target)  # IllegalTransitionError → 409
    task.status = target.value
    await write_audit(...); await enqueue_outbox(...); await session.commit()
```

**FSM analog:** `domain/tasks/state_machine.py` lines 8–101 (`TaskStatus`, `assert_transition`, `WAITING_APPROVAL`).

---

### `domain/tools/executors/approvals_policies.py` + `section22.py`

**Analogs:**
- Approvals: `apps/api/routes/approvals.py` + `domain/approvals/service.py` (`resolve_approve` / `resolve_reject` / `create_action_request_with_approval`)
- Policies: `apps/api/routes/policies.py` (`promote_scoped` / `revoke_matrix_row`)
- §22: `apps/api/routes/actions.py` approval_required branch (lines 88–126)

**Approval create before side effect** (`domain/approvals/service.py` lines 35–40):
```python
async def create_action_request_with_approval(
    session: AsyncSession,
    *,
    action_type: str,
    actor_id: str,
    actor_type: str = "owner",
    ...
)
```

§22 Gateway tools: `tool_id == action_type` from `ACTION_TYPES`; on `approval_required` return D-04 body without executor mutate.

---

### `domain/tools/idempotency.py` (service, CRUD)

**Analog:** unique-key + status pattern from models/migrations (no existing idempotency module). Closest write patterns: `create_task_run` attempt counter + audit; Alembic unique constraints in `0003_initiative_domain.py`.

**DDL analog** (`0003_initiative_domain.py` lines 14–39):
```python
revision: str = "0003_initiative_domain"
down_revision: Union[str, None] = "0002_m1_governance"

def upgrade() -> None:
    op.create_table(
        "pipeline_profiles",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        ...
        schema="core",
    )
```

**0004 must add** `gateway_idempotency` + `agent_credentials` in `schema="core"` with UNIQUE(`idempotency_key`) (or composite with subject), status enum `in_progress|completed`, `request_hash`, `result` JSONB, `created_at`. Concurrent second insert → catch IntegrityError → 409 in_progress (D-29).

**ORM analog for credentials FK:** `Agent` model (`storage/db/models.py` lines 33–50) — new `AgentCredential` with `agent_id` FK to `core.agents.id`, `token_hash` unique, `revoked_at` nullable.

---

### `llm/accounting/writer.py` (service, CRUD)

**Analog:** `domain/initiatives/service.py` `create_cost_attribution` (lines 428–507)

```python
async def create_cost_attribution(
    session: AsyncSession,
    *,
    initiative_id: uuid.UUID | str,
    task_id: uuid.UUID | str | None,
    kind: str,
    amount_minor: int,
    actor_id: str,
    currency: str = "RUB",
) -> CostAttribution:
    ...
    row = await initiatives_repo.create_cost_row(...)
    await write_audit(session, event_type="cost.created", actor_type="owner", ...)
    await enqueue_outbox(...)
    await session.commit()  # ← Pitfall 4: need commit=False / actor_type param for Runtime
    return row
```

**Required extension (RESEARCH Pitfall 4):** accept `actor_type` (`owner`|`agent`) and optional `commit: bool = True`. LiteLLM writer wraps in try/except — never raise into completion success path (D-26).

**Ignore LiteLLM USD `response_cost`**; compute RUB minor from YAML × tokens only.

---

### `orchestration/runtime/service.py` (service, event-driven)

**Analogs:** `create_task_run` / `transition_task_run` in `commands.py`; FSM in `state_machine.py`.

**Protocol** (from RESEARCH / Tech Spec §17 — no code yet):
```python
class AgentRuntime(Protocol):
    async def start_run(self, request: RunRequest) -> RunHandle: ...
    async def resume_run(self, run_id, input: ResumeInput) -> RunHandle: ...
    async def cancel_run(self, run_id) -> None: ...
    async def get_status(self, run_id) -> RunStatus: ...
```

**Async start (D-17):** after TaskRun row created, `asyncio.create_task(graph_runner(...))` + registry `dict[task_run_id, asyncio.Task]` for cancel. HTTP returns immediately with `task_run_id` + status.

**Not-SoT rule:** graph nodes call shared `gateway_execute(..., subject=agent)` for `task.transition`; never write `Task.status` in orchestration package.

---

### `apps/api/main.py` (config)

**Analog:** `apps/api/main.py` lines 95–111

```python
def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(title="Uprava", version=settings.release_id, lifespan=lifespan)
    app.include_router(router)
    app.include_router(actions_router)
    app.include_router(approvals_router)
    app.include_router(policies_router)
    app.include_router(initiatives_router)
    if _WEB_DIR.is_dir():
        app.mount("/ui", StaticFiles(directory=str(_WEB_DIR), html=True), name="owner_ui")
    return app
```

**Change:** `include_router(gateway_router)` with prefix `/v1`; replace domain routers with 410 stubs (or keep routers that only return 410); lifespan: load price table + `await checkpointer.setup()` (soft-fail like PipelineProfile seed lines 31–43).

---

### `apps/api/settings.py` (config)

**Analog:** full Settings class (lines 6–43)

```python
class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")
    owner_api_token: str = "dev-owner-token"
    database_url: str = "postgresql+asyncpg://..."
    opa_url: str = "http://127.0.0.1:8181"
    disable_all_external_writes: bool = True
    ...
```

**Add fields:** `model_prices_path`, `litellm_api_base` (optional), `gateway_idempotency_retention_days: int = 7`, `external_read_mode: str = "fixture"`.

---

### `apps/web/js/gateway.js` (component, request-response)

**Analog:** `apps/web/js/auth.js` (full)

```javascript
async function apiFetch(path, options) {
  var opts = options || {};
  var headers = Object.assign({}, opts.headers || {});
  var token = getToken();
  if (token) {
    headers["Authorization"] = "Bearer " + token;
  }
  if (opts.body && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }
  var res = await fetch(path, Object.assign({}, opts, { headers: headers }));
  if (res.status === 401) {
    clearToken();
    global.dispatchEvent(new CustomEvent("uprava:unauthorized"));
  }
  return res;
}
```

**New API:**
```javascript
async function gatewayExecute(tool_id, payload, idempotency_key) {
  return UpravaAuth.apiFetch("/v1/gateway/execute", {
    method: "POST",
    body: JSON.stringify({
      tool_id: tool_id,
      payload: payload || {},
      idempotency_key: idempotency_key || crypto.randomUUID(),
    }),
  });
}
```

Keep `apiFetch` only for health/auth/static. Every mutation/read from UI gets a **new** UUID (D-12).

**Migrate call sites** — `initiatives.js` lines 577–580 currently:
```javascript
var res = await UpravaAuth.apiFetch("/initiatives", {
  method: "POST",
  body: JSON.stringify(body),
});
```
→ `UpravaGateway.execute("initiative.create", body)` via `tool-map.js`.

---

### `apps/web/js/agents.js` + `agents.html` (component)

**Analog:** `apps/web/js/initiatives.js` (IIFE + `UpravaI18n.t` + token gate) and `apps/web/initiatives.html` (nav + token-gate + `data-i18n`).

**HTML shell** (initiatives.html lines 1–18):
```html
<html lang="ru">
  ...
  <nav class="nav" data-i18n-aria-label="nav.ariaLabel">
    <a href="approvals.html" data-i18n="nav.approvals"></a>
    <a href="policies.html" data-i18n="nav.policies"></a>
    <a href="initiatives.html" data-i18n="nav.initiatives"></a>
  </nav>
```

Add `nav.agents` + Agents page link on all Owner pages. Credential issue: show plaintext **once** in UI (D-13); store nothing Agent-side in sessionStorage.

**i18n analog:** extend `apps/web/i18n/ru.json` (`nav`, `common`, domain sections) — zero user-facing literals in JS (existing rule).

---

### `policies/opa/uprava/authz.rego` (config)

**Analog:** existing Rego (lines 21–30, 116–130)

```rego
package uprava.authz
import rego.v1

default decision := {"allow": false, "approval_required": false, "constraints": {}}

row := data.uprava.approval_matrix[input.action.tool]

decision := {"allow": true, "approval_required": false, "constraints": object.get(row, "scope", {})} if {
  ...
}
```

**Extend:** rules for domain tools keyed by `input.action.tool` + `input.action.risk` ∈ {R0,R1,R2} and `input.subject.type` / capabilities (D-21/D-22). Keep §22 matrix path for ACTION_TYPES. Default-deny preserved.

---

### Tests (test, request-response)

**Analog:** `tests/integration/test_approvals_m1.py` lines 1–80

```python
os.environ.setdefault("OWNER_API_TOKEN", "dev-owner-token")
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://...")
# kill switches off for OPA path
os.environ["DISABLE_ALL_EXTERNAL_WRITES"] = "false"
...

@pytest.fixture
def auth_headers() -> dict[str, str]:
    return {"Authorization": "Bearer dev-owner-token"}

@pytest.fixture
async def client_factory(opa_mock_transport):
    async def _make(mode: str = "approval_required") -> AsyncClient:
        settings = _settings()
        transport = opa_mock_transport(mode)
        http = httpx.AsyncClient(transport=transport, base_url="http://opa.test")
        svc = PolicyService(settings=settings, http_client=http)
        app = create_app()
        app.dependency_overrides[get_settings] = lambda: settings
        app.dependency_overrides[get_policy_service] = lambda: svc
        ...
```

**Extend `tests/conftest.py`:** `gateway_execute(client, tool_id, payload, key, headers=)` helper + Agent token fixture; reuse `build_opa_mock_handler` modes (`allow` / `deny` / `approval_required` / `http_500`).

**Wave 0:** rewrite M0/M1/M2 tests that hit `/initiatives` or `/actions/request` to Gateway or assert 410.

---

## Shared Patterns

### Authentication / Identity
**Source:** `apps/api/auth.py` + `governance/permissions/capabilities.py`  
**Apply to:** `gateway.py`, `identity.py`, all executors, Runtime→Gateway calls  
- Bearer required; Owner token from Settings; Agent via hashed credential lookup  
- Capabilities derived server-side only — never from request body  

### Policy PEP (fail-closed)
**Source:** `apps/api/routes/actions.py` + `governance/policy_service.py`  
**Apply to:** `domain/tools/pipeline.py`, §22 executors  
- Order: hard-kill → OPA → deny/error audit → approval_required (create Approval, no mutate) → allow execute  
- OPA unavailable → deny + `opa.unavailable` audit/outbox  

### Domain error mapping
**Source:** `apps/api/routes/initiatives.py` `_map_domain_error`  
**Apply to:** domain/tool executors wrapping `domain/*/service.py`  
- NotFound → 404; Validation → 422; Conflict → 409  

### Audit + outbox
**Source:** `observability/audit/writer.py` + usage in `actions.py` / `commands.py`  
**Apply to:** Gateway pre/post, credential issue/revoke, cost attribution, TaskRun lifecycle  
- `write_audit` + `enqueue_outbox` in same session; redact secrets; payload hash for Gateway (D-32)  

### Money / COST-01
**Source:** `create_cost_attribution` + `CostAttribution` model  
**Apply to:** LiteLLM accounting writer + `cost.create` tool  
- Integer `amount_minor`, `currency='RUB'`, `kind='model'`; task_id required  

### Owner UI
**Source:** `auth.js` + `initiatives.js` + `ru.json` + static HTML nav  
**Apply to:** `gateway.js`, `agents.js`, migrated pages  
- IIFE modules; `UpravaI18n.t`; token gate; no English user strings in JS  

### Integration test harness
**Source:** `test_approvals_m1.py` + `conftest.build_opa_mock_handler`  
**Apply to:** `test_gateway_m3.py`, `test_runtime_m2.py`  
- ASGITransport + dependency_overrides for PolicyService/OPA mock  

### Alembic expand-only
**Source:** `0003_initiative_domain.py`  
**Apply to:** `0004_*` (`gateway_idempotency`, `agent_credentials`)  
- `schema="core"`; UUID PKs; `server_default=now()`; CheckConstraints for enums  

## No Analog Found

| File | Role | Data Flow | Reason |
|------|------|-----------|--------|
| `llm/gateway/client.py` | service | request-response | `llm/` is empty stub; use RESEARCH Pattern 3 + LiteLLM `acompletion` docs |
| `orchestration/langgraph/owner_directed.py` | service | event-driven | `orchestration/` empty; use RESEARCH Pattern 2 + LangGraph interrupt docs |
| `orchestration/langgraph/checkpointer.py` | provider | file-I/O | No checkpointer yet; use `AsyncPostgresSaver` lifespan pattern from RESEARCH |
| `llm/pricing/model_prices.yaml` | config | — | New artifact; follow RESEARCH discretionary YAML schema |
| `apps/web/js/tool-map.js` | utility | transform | New mapping table; no prior UI→tool registry (pair with gateway.js) |

Planner should use RESEARCH.md Code Examples / Discretion Recommendations for these five.

## Metadata

**Analog search scope:** `apps/api/`, `apps/web/`, `domain/`, `governance/`, `storage/`, `policies/opa/`, `observability/`, `tests/`, stub packages `llm/`, `orchestration/`  
**Files scanned:** ~55 primary source files + package stubs  
**Strong analogs used:** `actions.py`, `policy_service.py`, `protected_actions/registry.py`, `auth.py`, `initiatives` routes/service, `commands.py`, `approvals` routes/service, `0003` migration, `auth.js`/`initiatives.js`, `test_approvals_m1.py`  
**Pattern extraction date:** 2026-09-21
