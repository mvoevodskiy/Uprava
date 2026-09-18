# Phase 2: Governance kernel (M1) - Pattern Map

**Mapped:** 2026-09-18
**Files analyzed:** 24
**Analogs found:** 20 / 24

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match Quality |
|-------------------|------|-----------|----------------|---------------|
| `governance/policy_client/*.py` | service | request-response | `storage/outbox/dispatcher.py` (+ RESEARCH httpx sketch) | partial |
| `governance/protected_actions/*.py` | utility | transform | `apps/api/routes/api.py` (health/version bypass) | role-match |
| `governance/permissions/*.py` | utility | transform | `apps/api/auth.py` (Owner actor stub) | partial |
| `domain/approvals/*.py` | service | CRUD | `domain/tasks/state_machine.py` | exact |
| `domain/policies/*.py` | service | CRUD | `storage/repositories/commands.py` | role-match |
| `storage/db/models.py` | model | CRUD | `storage/db/models.py` (self) | exact |
| `storage/migrations/versions/0002_m1_governance.py` | migration | file-I/O | `storage/migrations/versions/0001_m0_initial.py` | exact |
| `storage/migrations/env.py` | config | file-I/O | `storage/migrations/env.py` (self) | exact |
| `storage/repositories/approvals.py` (or extend `commands.py`) | service | CRUD | `storage/repositories/commands.py` | exact |
| `apps/api/routes/approvals.py` | route | request-response | `apps/api/routes/api.py` | exact |
| `apps/api/routes/policies.py` | route | request-response | `apps/api/routes/api.py` | exact |
| `apps/api/routes/actions.py` (PEP `/actions/request`) | route | request-response | `apps/api/routes/api.py` | exact |
| `apps/api/schemas.py` | model | transform | `apps/api/schemas.py` (self) | exact |
| `apps/api/settings.py` | config | — | `apps/api/settings.py` (self) | exact |
| `apps/api/main.py` | config | request-response | `apps/api/main.py` (self) | exact |
| `apps/api/auth.py` | middleware | request-response | `apps/api/auth.py` (reuse) | exact |
| `apps/web/*` (HTML/CSS/JS) | component | request-response | *(none — empty package)* | none |
| `policies/opa/uprava/authz.rego` | config | transform | `policies/rego/default_deny.rego` | role-match |
| `policies/opa/data/approval_matrix.seed.json` | config | file-I/O | Bootstrap §22 table (spec) | partial |
| `infra/compose/compose.prod.core.yml` | config | — | `infra/compose/compose.prod.core.yml` (self) | exact |
| `compose.dev.yml` | config | — | `compose.dev.yml` (self) | exact |
| `infra/ansible/roles/uprava_core/tasks/main.yml` | config | — | `infra/ansible/roles/uprava_core/tasks/main.yml` | exact |
| `infra/ansible/roles/uprava_core/templates/core.env.j2` | config | — | `core.env.j2` (self) | exact |
| `tests/unit/test_policy_*.py` + integration | test | request-response | `tests/unit/test_state_machine.py`, `tests/integration/test_api_m0.py` | exact |

## Pattern Assignments

### `governance/policy_client/*.py` (service, request-response)

**Analog:** `storage/outbox/dispatcher.py` (external client lifecycle) + RESEARCH fail-closed httpx sketch (no in-repo OPA client yet)

**Imports / client lifecycle pattern** (dispatcher lines 1–29):
```python
from __future__ import annotations

import json
import logging
from typing import Any

import redis.asyncio as redis
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.settings import Settings

logger = logging.getLogger(__name__)


class OutboxDispatcher:
    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._redis: redis.Redis | None = None

    async def connect(self) -> None:
        self._redis = redis.from_url(self._settings.redis_url, decode_responses=True)

    async def close(self) -> None:
        if self._redis is not None:
            await self._redis.aclose()
            self._redis = None
```

**Apply to policy_client:** Mirror connect/close (or hold `httpx.AsyncClient` with explicit `Timeout`); read `settings.opa_url`; never raise open on transport failure — return deny decision + let caller audit/outbox.

**Fail-closed decision shape** (from RESEARCH — implement in package; no codebase analog):
```python
# POST {opa_url}/v1/data/uprava/authz/decision
# Missing result OR network error → deny
# Require isinstance(result, dict) with allow / approval_required
```

**Error handling:** Catch `httpx.HTTPError` / `ValueError`; treat HTTP 200 without `result` as deny (`opa_undefined`); do not use dispatcher’s `RuntimeError` “not connected” for request path — prefer always-constructed client or fail-closed deny.

---

### `governance/protected_actions/*.py` (utility, transform)

**Analog:** Non-protected routes already classified in code in `apps/api/routes/api.py` lines 37–59

**Core pattern** (health/version bypass OPA — D-09):
```python
@router.get("/health/live")
async def health_live() -> dict[str, str]:
    return {"status": "ok"}


@router.get("/health/ready")
async def health_ready(...) -> dict[str, str]:
    await session.execute(text("SELECT 1"))
    return {"status": "ready", "env": settings.app_env}


@router.get("/version", response_model=VersionOut)
async def version(settings: Settings = Depends(get_settings)) -> VersionOut:
    ...
```

**Apply to protected_actions:** Explicit allowlist of non-protected route names / path prefixes (`/health/*`, `/version`, static `/ui/*` GET, and M1 read-only Owner GETs per RESEARCH A6). Default: new mutating commands are protected. Action-type registry constants for §22 seed ids live here (D-18: code/migration only).

**Hard-kill short-circuit analog:** `apps/api/settings.py` lines 23–28 — evaluate `disable_*` in Core **before** OPA (D-04):
```python
disable_all_external_writes: bool = True
disable_financial_actions: bool = True
disable_workers: bool = True
disable_self_modification: bool = True
disable_production_deploy: bool = True
disable_outbound_network: bool = True
```

---

### `governance/permissions/*.py` (utility, transform)

**Analog:** `apps/api/auth.py` — M1 actor is always Owner Bearer principal

**Auth pattern** (lines 1–17):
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

**Apply to permissions:** Return capability list for `actor_id="owner"` (Tech Spec §44) for OPA `input.actor.capabilities`. Do not invent a second auth system. Manager/CFO roles map to Owner at resolve time (D-07), not as separate tokens in M1.

---

### `domain/approvals/*.py` (service, CRUD + FSM)

**Analog:** `domain/tasks/state_machine.py` — exact FSM + illegal-transition → HTTP 409 pattern

**Imports / enum / transition map** (lines 1–91):
```python
from __future__ import annotations

from enum import StrEnum


class TaskStatus(StrEnum):
    ...
    WAITING_APPROVAL = "WAITING_APPROVAL"
    ...
    FAILED = "FAILED"


_ALLOWED: dict[TaskStatus, frozenset[TaskStatus]] = {
    ...
    TaskStatus.WAITING_APPROVAL: frozenset(
        {
            TaskStatus.RUNNING,
            TaskStatus.FAILED,
            TaskStatus.CANCELLED,
            TaskStatus.TIMED_OUT,
        }
    ),
    ...
}


class IllegalTransitionError(ValueError):
    def __init__(self, current: TaskStatus, target: TaskStatus) -> None:
        ...


def assert_transition(current: TaskStatus, target: TaskStatus) -> TaskStatus:
    if not can_transition(current, target):
        raise IllegalTransitionError(current, target)
    return target
```

**Wire to Task FSM on resolve** via `storage/repositories/commands.py` `transition_task` (lines 163–199):
```python
try:
    assert_transition(current, target)
except IllegalTransitionError as exc:
    raise HTTPException(status.HTTP_409_CONFLICT, str(exc)) from exc
task.status = target.value
await write_audit(...)
await enqueue_outbox(...)
await session.commit()
```

**Approval-specific:** Separate Approval status enum (`PENDING|APPROVED|REJECTED|EXPIRED|...`); optimistic lock with `UPDATE ... WHERE id=? AND version=? AND status='PENDING'` → 0 rows → 409 (no existing version-column analog — follow RESEARCH/Tech Spec §46). On list/get/resolve: if `now > expires_at` and PENDING → conditional EXPIRED. Reject → Task `FAILED` + reason in audit (D-13).

---

### `domain/policies/*.py` (service, CRUD)

**Analog:** `storage/repositories/commands.py` — mutate + `write_audit` + `enqueue_outbox` + commit

**Core command pattern** (lines 16–44):
```python
async def create_agent(
    session: AsyncSession,
    *,
    name: str,
    role: str,
    actor_id: str,
) -> Agent:
    agent = Agent(name=name, role=role)
    session.add(agent)
    await session.flush()
    await write_audit(
        session,
        event_type="agent.created",
        actor_type="owner",
        actor_id=actor_id,
        resource_type="agent",
        resource_id=str(agent.id),
        payload={"name": name, "role": role},
    )
    await enqueue_outbox(
        session,
        event_type="agent.created",
        payload={"agent_id": str(agent.id), "name": name},
        actor_type="owner",
        actor_id=actor_id,
    )
    await session.commit()
    await session.refresh(agent)
    return agent
```

**Apply to promote/revoke:** After DB matrix update + `policy_versions` append, push OPA Data API (`PUT /v1/data/uprava/approval_matrix`); on sync failure → audit + outbox (do not leave silent divergence). Event types e.g. `policy.promoted`, `policy.revoked`, `opa.sync_failed`.

---

### `storage/db/models.py` (model, CRUD) — extend

**Analog:** Same file — schema-qualified Mapped models

**Model pattern** (lines 20–37, 163–205):
```python
class Agent(Base):
    __tablename__ = "agents"
    __table_args__ = {"schema": "core"}

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    ...
    metadata_json: Mapped[dict[str, Any]] = mapped_column(
        "metadata", JSONB, nullable=False, server_default=text("'{}'::jsonb")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class AuditEvent(Base):
    __tablename__ = "events"
    __table_args__ = {"schema": "audit"}
    ...
```

**Add (per RESEARCH schema):**
- `governance` schema models: `PolicyVersion`, `ApprovalMatrix`, `ActionRequest`
- `core.approvals` → `Approval` with `version: Mapped[int]`, `expires_at`, `required_actor_type` / `required_actor_id`, `status`, `resolution` JSONB, FK to `action_requests`

Copy JSONB defaults, UUID PK, timezone timestamps exactly.

---

### `storage/migrations/versions/0002_m1_governance.py` (migration, file-I/O)

**Analog:** `storage/migrations/versions/0001_m0_initial.py`

**Migration header + schema create + table** (lines 1–41):
```python
revision: str = "0001_m0_initial"
down_revision: Union[str, None] = None
...

def upgrade() -> None:
    op.execute("CREATE SCHEMA IF NOT EXISTS core")
    op.execute("CREATE SCHEMA IF NOT EXISTS runtime")
    op.execute("CREATE SCHEMA IF NOT EXISTS audit")

    op.create_table(
        "agents",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        ...
        schema="core",
    )
```

**Apply to 0002:**
- `revision = "0002_m1_governance"`, `down_revision = "0001_m0_initial"`
- Expand only: `CREATE SCHEMA IF NOT EXISTS governance` + CREATE tables (ADR-020)
- Append-only trail: follow audit REVOKE pattern if applicable for policy_versions (optional); at minimum do not UPDATE audit.events
- Seed §22 matrix rows in migration or post-migrate seed script (files = bootstrap seed only, D-06/D-14)

**Also update** `storage/migrations/env.py` lines 41–43 to create `governance` schema online (mirror core/runtime/audit).

---

### `storage/repositories/approvals.py` (service, CRUD)

**Analog:** `storage/repositories/commands.py` + audit/outbox helpers

**Audit writer** (`observability/audit/writer.py` lines 11–33):
```python
async def write_audit(
    session: AsyncSession,
    *,
    event_type: str,
    payload: dict[str, Any] | None = None,
    actor_type: str = "system",
    actor_id: str | None = None,
    correlation_id: uuid.UUID | None = None,
    resource_type: str | None = None,
    resource_id: str | None = None,
) -> AuditEvent:
    event = AuditEvent(...)
    session.add(event)
    await session.flush()
    return event
```

**Outbox** (`storage/outbox/service.py` lines 13–33):
```python
async def enqueue_outbox(
    session: AsyncSession,
    *,
    event_type: str,
    payload: dict[str, Any],
    correlation_id: uuid.UUID | None = None,
    ...
) -> OutboxEvent:
    event = OutboxEvent(...)
    session.add(event)
    await session.flush()
    return event
```

**Apply:** Same flush → audit → outbox → commit ordering. OPA-unavailable: `event_type="opa.unavailable"` (D-03). Approval outcomes: `approval.approved`, `approval.rejected`, `opa.denied`, `opa.allow`, etc.

---

### `apps/api/routes/approvals.py` / `policies.py` / `actions.py` (route, request-response)

**Analog:** `apps/api/routes/api.py`

**Route + Depends pattern** (lines 62–68, 129–140, 143–152):
```python
@router.post("/agents", response_model=AgentOut, status_code=201)
async def post_agent(
    body: AgentCreate,
    session: AsyncSession = Depends(get_session),
    actor_id: str = Depends(require_owner),
) -> Agent:
    return await commands.create_agent(session, name=body.name, role=body.role, actor_id=actor_id)


@router.get("/tasks/{task_id}", response_model=TaskOut)
async def get_task(...) -> Task:
    task = await session.get(Task, task_id)
    if task is None:
        from fastapi import HTTPException, status
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Task not found")
    return task


@router.post("/tasks/{task_id}/transition", response_model=TaskOut)
async def post_task_transition(
    ...,
    body: TransitionIn,
    actor_id: str = Depends(require_owner),
) -> Task:
    return await commands.transition_task(
        session, task_id=task_id, target=body.target, actor_id=actor_id
    )
```

**Suggested M1 routes (planner to finalize):**
- `GET /approvals` (pending), `GET /approvals/{id}`, `POST /approvals/{id}/approve`, `POST /approvals/{id}/reject`
- `GET /policies/matrix`, `POST /policies/matrix/promote`, `POST /policies/matrix/{id}/revoke`
- `POST /actions/request` — PEP entry that builds OPA input, calls policy_client, creates action_request + Approval when `approval_required`

**Include routers:** Prefer `APIRouter` modules + `app.include_router(...)` in `main.py` rather than growing monolithic `api.py` unboundedly; if extending `api.py`, keep health/version unauthenticated and non-OPA.

**List serialization analog** for audit-style dict responses (lines 216–238) if ApprovalOut not yet modeled.

---

### `apps/api/schemas.py` (model, transform) — extend

**Analog:** Same file — Pydantic v2 + `from_attributes`

**Pattern** (lines 12–25, 76–77):
```python
class AgentCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    role: str = Field(default="generic", max_length=100)


class AgentOut(BaseModel):
    id: uuid.UUID
    ...
    model_config = {"from_attributes": True}


class TransitionIn(BaseModel):
    target: TaskStatus
```

**Add:** `ActionRequestIn`, `ApprovalOut`, `ApproveIn` (with `version: int`), `RejectIn` (`reason: str` min_length=1, `version: int`), `PromoteScopeIn` (scoped JSON, reject empty/wildcard client+server), `MatrixRowOut`.

---

### `apps/api/settings.py` / `.env.example` / `core.env.j2` (config)

**Analog:** Settings + env template already used for kill switches

**Settings pattern** (lines 6–21):
```python
class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")
    ...
    database_url: str = "..."
    redis_url: str = "redis://127.0.0.1:6381/0"
    outbox_stream: str = "uprava:outbox"
```

**Add:** `opa_url: str = "http://127.0.0.1:8181"` (dev) / `http://opa:8181` (compose). Mirror into `.env.example` and `core.env.j2` as `OPA_URL=...`.

---

### `apps/api/main.py` (config) — StaticFiles mount for Owner UI

**Analog:** `create_app` + `include_router` (lines 14–18)

```python
def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(title="Uprava", version=settings.release_id, lifespan=lifespan)
    app.include_router(router)
    return app
```

**Apply (UI-SPEC locked — zero-dep static):**
```python
from fastapi.staticfiles import StaticFiles
# Mount apps/web at /ui/ (after API routers so /health stays first)
# app.mount("/ui", StaticFiles(directory="apps/web", html=True), name="owner_ui")
```
No Jinja2 (UI-SPEC overrode RESEARCH jinja preference).

---

### `apps/web/*` (component, request-response)

**Analog:** **None** — `apps/web/` is empty. Follow `02-UI-SPEC.md` contract only.

**API client conventions to copy from integration tests** (`tests/integration/test_api_m0.py` lines 27–38):
```python
@pytest.fixture
def auth_headers() -> dict[str, str]:
    return {"Authorization": "Bearer dev-owner-token"}


@pytest.fixture
async def client():
    get_settings.cache_clear()
    app = create_app()
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        yield ac
```

**UI JS:** `sessionStorage` token → `Authorization: Bearer <token>` on all fetches; 401 clears token; 409 shows conflict copy from UI-SPEC; send `version` on approve/reject.

---

### `policies/opa/uprava/authz.rego` (config, transform)

**Analog:** `policies/rego/default_deny.rego`

```rego
package uprava.bootstrap

# Default deny for M1+. M0 does not enforce OPA yet.
default allow := false
```

**Apply:** New package `uprava.authz` with `default decision := {"allow": false, "approval_required": false, "constraints": {}}`; read `data.uprava.approval_matrix`; capability check on `input.actor.capabilities`. Prefer mounting from `policies/opa/` (RESEARCH layout); either migrate/replace bootstrap stub or keep stub unused — do not leave two competing decision paths.

---

### Infra: compose + Ansible (config)

**Analog:** `infra/compose/compose.prod.core.yml` + `uprava_core` role

**Compose service pattern** (api service lines 1–19):
```yaml
services:
  api:
    image: ${UPRAVA_API_IMAGE:-uprava-api:m0}
    restart: unless-stopped
    env_file:
      - .env
    healthcheck:
      test: ["CMD", "python", "-c", "import urllib.request; ..."]
      interval: 10s
      timeout: 5s
      retries: 12
    networks:
      - uprava_core
```

**Add `opa` service** (RESEARCH sketch): image `openpolicyagent/opa:1.20.2`, `run --server --addr=0.0.0.0:8181 /policies`, volume `../../policies/opa:/policies:ro`, **no host publish** (internal network only), same `uprava_core` network.

**Ansible start pattern** (`tasks/main.yml` lines 74–86):
```yaml
- name: Run database migrations
  ansible.builtin.command:
    cmd: docker compose -f compose.prod.core.yml --env-file .env --profile migrate run --rm migrate
    chdir: "{{ uprava_deploy_root }}/infra/compose"

- name: Start API
  ansible.builtin.command:
    cmd: docker compose -f compose.prod.core.yml --env-file .env up -d api
    chdir: "{{ uprava_deploy_root }}/infra/compose"
```

**Apply:** After migrate, seed/sync matrix into OPA; `up -d api opa` (or separate start opa before API readiness that depends on OPA). Ensure rsync includes `policies/opa/`.

**Dev:** Add opa to `compose.dev.yml` alongside postgres/redis for local integration tests.

---

### Tests

**Unit FSM analog:** `tests/unit/test_state_machine.py` — pure pytest, no DB.

**Integration analog:** `tests/integration/test_api_m0.py` — ASGITransport, Bearer headers, 409 conflict assertions, audit event_type set checks, outbox pending/dispatch.

**New files (from RESEARCH Wave 0):**
- `tests/unit/test_policy_client.py`, `test_policy_fail_closed.py`, `test_hard_kill.py`, `test_matrix_seed.py`
- `tests/integration/test_approvals_m1.py`, `test_governance_audit.py`
- Prefer `httpx.MockTransport` for OPA in unit tests (already using httpx)

**conftest:** Keep `get_settings.cache_clear()` + `dispose_engine` autouse from `tests/conftest.py`.

## Shared Patterns

### Authentication
**Source:** `apps/api/auth.py`  
**Apply to:** All approval, matrix promote/revoke, and `/actions/request` routes; Owner UI uses same Bearer token  
```python
actor_id: str = Depends(require_owner)
# returns "owner"
```

### Error Handling (HTTP)
**Source:** `apps/api/routes/api.py` + `storage/repositories/commands.py`  
**Apply to:** Approvals resolve conflicts, missing entities  
- 401: Bearer missing/invalid (`require_owner`)
- 404: `HTTPException(status.HTTP_404_NOT_FOUND, "...")`
- 409: illegal FSM transition / optimistic version mismatch

### Audit + Outbox
**Source:** `observability/audit/writer.py`, `storage/outbox/service.py`  
**Apply to:** Every OPA allow/deny/undefined/unavailable, approval resolve, matrix promote/revoke  
```python
await write_audit(session, event_type=..., actor_type="owner", actor_id=actor_id, ...)
await enqueue_outbox(session, event_type=..., payload=..., actor_type="owner", actor_id=actor_id)
await session.commit()
```

### Kill switches before OPA
**Source:** `apps/api/settings.py`  
**Apply to:** PolicyService / PEP entry — deny + audit if relevant `disable_*` is True; still pass flags in OPA input (D-04)

### Validation
**Source:** `apps/api/schemas.py` Pydantic `Field(min_length=...)`  
**Apply to:** Reject reason, promote scope (forbid empty / global wildcard per D-16), approve/reject `version`

### Task FSM mirror
**Source:** `domain/tasks/state_machine.py` + `commands.transition_task`  
**Apply to:** Approval SoT drives Task `WAITING_APPROVAL` → `RUNNING` (approve) or `FAILED` (reject with reason)

## No Analog Found

| File | Role | Data Flow | Reason |
|------|------|-----------|--------|
| `apps/web/*` (HTML/CSS/JS Owner UI) | component | request-response | Package empty; no prior frontend. Follow `02-UI-SPEC.md` tokens/copy/interaction verbatim. |
| `governance/policy_client` httpx→OPA | service | request-response | No outbound HTTP client in app code yet. Closest lifecycle = `OutboxDispatcher`; decision logic = RESEARCH Code Examples. |
| Optimistic `version` column concurrency | service | CRUD | No existing `version`-predicate UPDATE. Implement per Tech Spec §46 / RESEARCH pitfall 3. |
| OPA Rego + Data API sync | config/service | request-response | Only bootstrap `default allow := false` stub; no Data API push yet. |

## Metadata

**Analog search scope:** `apps/`, `domain/`, `governance/`, `storage/`, `observability/`, `policies/`, `infra/`, `tests/`, `compose.dev.yml`  
**Files scanned:** ~50 Python modules + compose/ansible/rego stubs  
**Pattern extraction date:** 2026-09-18  
**UI contract:** `02-UI-SPEC.md` (static HTML; zero jinja2) supersedes RESEARCH jinja preference for delivery stack
