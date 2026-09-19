# Phase 3: Initiative domain - Pattern Map

**Mapped:** 2026-09-19
**Files analyzed:** 24
**Analogs found:** 21 / 24

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match Quality |
|-------------------|------|-----------|----------------|---------------|
| `domain/initiatives/__init__.py` | utility | — | `domain/approvals/__init__.py` | exact |
| `domain/initiatives/enums.py` | utility | transform | `domain/approvals/states.py` | exact |
| `domain/initiatives/service.py` | service | CRUD + transform | `domain/approvals/service.py` + `storage/repositories/commands.py` | role-match |
| `domain/initiatives/seed_profiles.py` | utility | batch | `domain/policies/seed.py` | exact |
| `storage/db/models.py` | model | CRUD | `storage/db/models.py` (`Project`/`Approval`) | exact |
| `storage/migrations/versions/0003_initiative_domain.py` | migration | CRUD | `storage/migrations/versions/0002_m1_governance.py` | exact |
| `storage/repositories/initiatives.py` | service | CRUD | `storage/repositories/approvals.py` | exact |
| `apps/api/schemas.py` | config | request-response | `apps/api/schemas.py` (Project*/Approval*) | exact |
| `apps/api/routes/initiatives.py` | route | request-response | `apps/api/routes/approvals.py` + `apps/api/routes/api.py` | exact |
| `apps/api/main.py` | config | request-response | `apps/api/main.py` | exact |
| `apps/web/initiatives.html` | component | request-response | `apps/web/approvals.html` | exact |
| `apps/web/js/initiatives.js` | component | request-response | `apps/web/js/approvals.js` | exact |
| `apps/web/js/i18n.js` | utility | transform | — | none |
| `apps/web/i18n/ru.json` | config | — | — | none |
| `apps/web/css/approvals.css` | config | — | `apps/web/css/approvals.css` | exact |
| `apps/web/approvals.html` | component | request-response | `apps/web/approvals.html` | exact |
| `apps/web/policies.html` | component | request-response | `apps/web/policies.html` | exact |
| `apps/web/index.html` | component | request-response | `apps/web/index.html` | exact |
| `apps/web/js/approvals.js` | component | request-response | `apps/web/js/approvals.js` | exact |
| `apps/web/js/auth.js` | utility | request-response | `apps/web/js/auth.js` (reuse only) | exact |
| `tests/unit/test_initiative_enums.py` | test | transform | `tests/unit/test_matrix_seed.py` | role-match |
| `tests/unit/test_commercial_aggregate.py` | test | transform | `tests/unit/test_matrix_seed.py` | role-match |
| `tests/unit/test_profile_materialize.py` | test | transform | `tests/unit/test_matrix_seed.py` | role-match |
| `tests/integration/test_initiatives_m2.py` | test | request-response | `tests/integration/test_api_m0.py` + `test_approvals_m1.py` | exact |

## Pattern Assignments

### `domain/initiatives/__init__.py` (utility)

**Analog:** `domain/approvals/__init__.py`

**Re-export pattern** (lines 1–23):
```python
"""Approval SoT services — create / resolve / expire."""

from domain.approvals.service import (
    ConflictError,
    resolve_approve,
    resolve_reject,
)
from domain.approvals.states import ApprovalStatus

__all__ = [
    "ConflictError",
    "ApprovalStatus",
    "resolve_approve",
    "resolve_reject",
]
```

**Copy for initiatives:** re-export `InitiativeType`, `COMMERCIAL_TYPES`, create/assign/cost/aggregate helpers from `service.py` / `enums.py`.

---

### `domain/initiatives/enums.py` (utility, transform)

**Analog:** `domain/approvals/states.py`

**StrEnum pattern** (lines 1–15):
```python
"""Approval entity status enum (Tech Spec §45)."""

from __future__ import annotations

from enum import StrEnum


class ApprovalStatus(StrEnum):
    PENDING = "PENDING"
    APPROVED = "APPROVED"
    REJECTED = "REJECTED"
    EXPIRED = "EXPIRED"
    CANCELLED = "CANCELLED"
    MODIFIED = "MODIFIED"
```

**Also copy frozenset membership from RESEARCH (not in codebase yet):**
```python
COMMERCIAL_TYPES = frozenset({
    "AUTONOMOUS_COMMERCIAL",
    "OWNER_SPONSORED_COMMERCIAL",
    "CLIENT_DELIVERY",
})
```

Define `InitiativeType`, `ClientSource`, `CostKind`, `AcceptanceStatus` as `StrEnum` with English DB/API values.

---

### `domain/initiatives/service.py` (service, CRUD + transform)

**Primary analogs:**
1. `storage/repositories/commands.py` — create + flush + audit/outbox + commit (CRUD create path)
2. `domain/approvals/service.py` — domain exceptions + multi-step txn without nested commits

**Imports + create_project pattern** (`commands.py` lines 1–14, 89–116):
```python
from __future__ import annotations

import uuid
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from observability.audit.writer import write_audit
from storage.db.models import Project
from storage.outbox.service import enqueue_outbox


async def create_project(
    session: AsyncSession,
    *,
    name: str,
    actor_id: str,
) -> Project:
    project = Project(name=name)
    session.add(project)
    await session.flush()
    await write_audit(
        session,
        event_type="project.created",
        actor_type="owner",
        actor_id=actor_id,
        resource_type="project",
        resource_id=str(project.id),
        payload={"name": name},
    )
    await enqueue_outbox(
        session,
        event_type="project.created",
        payload={"project_id": str(project.id), "name": name},
        actor_type="owner",
        actor_id=actor_id,
    )
    await session.commit()
    await session.refresh(project)
    return project
```

**Domain exception pattern** (`approvals/service.py` lines 20–25):
```python
class ConflictError(Exception):
    """Optimistic-lock / already-decided conflict — routes map to HTTP 409."""


class ApprovalNotFoundError(LookupError):
    pass
```

**Multi-entity same-txn pattern** (`approvals/service.py` lines 35–99): create primary → flush → optional related entity → audit → flush; caller or service owns `commit`.

**Apply to initiatives service:**
- `create_initiative`: validate enums/`client_source` → insert Initiative → if `CLIENT_DELIVERY` insert Project with economics defaults in **same txn** (D-15) → optional profile assign → commit
- Prefer domain `ValueError` / `LookupError` mapped in routes (like approvals), **or** raise `HTTPException` like `commands.py` — pick one style per package; Phase 2 domain services use exceptions, routes map them
- `assign_pipeline_profile`: delete stages + insert from profile.config["stages"] in one txn (D-06)
- `commercial_ai_cost_aggregate`: pure query function; HTTP GET and tests call the same function (D-11)
- Do **not** store margin; compute on read (D-02)

---

### `domain/initiatives/seed_profiles.py` (utility, batch)

**Analog:** `domain/policies/seed.py`

**Seed load + idempotent insert pattern** (lines 1–47):
```python
"""§22 approval matrix seed — repo JSON is bootstrap only; DB is SoT after seed."""

from __future__ import annotations

from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from storage.repositories import policies as policies_repo


def load_seed_definitions() -> dict[str, dict[str, Any]]:
    """Return seed rows keyed by code (immutable bootstrap content)."""
    ...


async def seed_approval_matrix(session: AsyncSession) -> list[Any]:
    """Insert rows; idempotent on re-run."""
    defs = load_seed_definitions()
    return await policies_repo.upsert_seed_matrix(session, definitions=defs, actor_id="system")
```

**Apply:** embed `OWNER_DIRECTED` / `CLIENT_DELIVERY` profile dicts with explicit `stages: [{code, sort_order, enabled}]` (A1). Call from migration data step **or** lifespan/startup like `seed_approval_matrix` in `main.py` — prefer migration INSERT or startup seed mirroring policies; keep idempotent upsert by `code`.

---

### `storage/db/models.py` (model, CRUD) — extend

**Analog:** same file — `Project` (lines 64–81) and `Approval` (lines 274–293)

**Core table pattern** (lines 64–81):
```python
class Project(Base):
    __tablename__ = "projects"
    __table_args__ = {"schema": "core"}

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    status: Mapped[str] = mapped_column(String(40), nullable=False, default="active")
    metadata_json: Mapped[dict[str, Any]] = mapped_column(
        "metadata", JSONB, nullable=False, server_default=text("'{}'::jsonb")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )

    tasks: Mapped[list[Task]] = relationship(back_populates="project")
```

**Indexed table + Text status** (lines 274–293):
```python
class Approval(Base):
    __tablename__ = "approvals"
    __table_args__ = (
        Index("ix_core_approvals_status_expires_at", "status", "expires_at"),
        {"schema": "core"},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    status: Mapped[str] = mapped_column(Text, nullable=False)
    ...
```

**Apply:**
- Add `Initiative`, `PipelineProfile`, `InitiativeStage`, `CostAttribution` in `schema="core"`
- Store enums as `String`/`Text` (no PG ENUM) — match existing Task/Approval
- Expand `Project` with nullable `initiative_id`, `order_value_minor`, `acceptance_status` (default `"none"`), `acceptance_at`, `rework_cost_minor`
- **CHECK constraints:** none exist in current models — add via Alembic `sa.CheckConstraint(...)` in migration (see No Analog); optionally mirror on `__table_args__` with `CheckConstraint`

**Imports to extend** (lines 7–9):
```python
from sqlalchemy import Boolean, DateTime, ForeignKey, Index, Integer, String, Text, func, text
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship
```
Add `BigInteger`, `CheckConstraint` when adding money/CHECK columns.

---

### `storage/migrations/versions/0003_initiative_domain.py` (migration, CRUD)

**Analog:** `storage/migrations/versions/0002_m1_governance.py`

**Revision header + create_table** (lines 1–43, 111–139):
```python
"""M1 governance schema and SoT tables.

Revision ID: 0002_m1_governance
Revises: 0001_m0_initial
Create Date: 2026-09-18
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0002_m1_governance"
down_revision: Union[str, None] = "0001_m0_initial"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "approvals",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("status", sa.Text(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        schema="core",
    )
```

**Apply for 0003:**
- `revision = "0003_initiative_domain"`, `down_revision = "0002_m1_governance"`
- Expand-only: `create_table` for four new tables; `op.add_column` on `core.projects` for nullable FKs/economics (no drop/rename)
- Seed two `pipeline_profiles` rows in upgrade (or post-seed function)
- `downgrade`: drop new tables/columns in reverse FK order
- First use of `sa.CheckConstraint` / `op.create_check_constraint` — no prior migration analog; follow RESEARCH Pattern 1

---

### `storage/repositories/initiatives.py` (service, CRUD)

**Analog:** `storage/repositories/approvals.py`

**Session helpers** (lines 1–54):
```python
"""Repository for core.approvals + governance.action_requests."""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from storage.db.models import Approval


async def get_approval(session: AsyncSession, approval_id: uuid.UUID | str) -> Approval | None:
    aid = uuid.UUID(str(approval_id))
    return await session.get(Approval, aid)


async def create_approval(session: AsyncSession, *, ...) -> Approval:
    approval = Approval(...)
    session.add(approval)
    await session.flush()
    return approval
```

**Apply:** `get_initiative`, `list_initiatives`, `create_initiative_row`, `replace_stages`, `create_cost_attribution`, `list_costs`, `list_tasks_for_initiative` — keep flush-only; service owns commit.

---

### `apps/api/schemas.py` (config, request-response) — extend

**Analog:** same file — Project + Approval schemas (lines 44–74, 147–168)

```python
class ProjectCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)


class ProjectOut(BaseModel):
    id: uuid.UUID
    name: str
    status: str
    created_at: datetime

    model_config = {"from_attributes": True}


class ApprovalOut(BaseModel):
    id: uuid.UUID
    status: str
    ...
    created_at: datetime


class ApproveIn(BaseModel):
    version: int = Field(ge=1)
```

**Apply:** add `InitiativeCreate` / `InitiativeOut` / `InitiativePatch`, `AssignProfileIn`, `StageToggleIn`, `CostCreate` / `CostOut`, `ProjectEconomicsIn` / `ProjectLinkIn`, `CommercialAiCostOut` with `ratio: None`. Use `Literal[...]` or StrEnum for `initiative_type`, `client_source`, `kind`, `acceptance_status`. Extend `ProjectOut` with optional `initiative_id` + economics fields (additive; keep M0 clients working).

---

### `apps/api/routes/initiatives.py` (route, request-response)

**Primary analog:** `apps/api/routes/approvals.py`  
**CRUD list/create analog:** `apps/api/routes/api.py` (projects)

**Router + auth + error mapping** (`approvals.py` lines 1–25, 48–68, 85–108):
```python
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.auth import require_owner
from apps.api.schemas import ApprovalOut, ApproveIn
from domain.approvals.service import (
    ApprovalNotFoundError,
    ConflictError,
    resolve_approve,
)
from storage.db.session import get_session

router = APIRouter(prefix="/approvals", tags=["approvals"])


@router.get("", response_model=list[ApprovalOut])
async def list_approvals(
    session: AsyncSession = Depends(get_session),
    _: str = Depends(require_owner),
) -> list[ApprovalOut]:
    ...


@router.post("/{approval_id}/approve", response_model=ApprovalOut)
async def approve_approval(
    approval_id: uuid.UUID,
    body: ApproveIn,
    session: AsyncSession = Depends(get_session),
    actor_id: str = Depends(require_owner),
) -> ApprovalOut:
    try:
        updated = await resolve_approve(...)
    except ApprovalNotFoundError as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Approval not found") from exc
    except ConflictError as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, str(exc)) from exc
    return await _to_out(session, updated)
```

**POST create pattern** (`api.py` lines 96–111):
```python
@router.post("/projects", response_model=ProjectOut, status_code=201)
async def post_project(
    body: ProjectCreate,
    session: AsyncSession = Depends(get_session),
    actor_id: str = Depends(require_owner),
) -> Project:
    return await commands.create_project(session, name=body.name, actor_id=actor_id)


@router.get("/projects", response_model=list[ProjectOut])
async def list_projects(
    session: AsyncSession = Depends(get_session),
    _: str = Depends(require_owner),
) -> list[Project]:
    result = await session.execute(select(Project).order_by(Project.created_at))
    return list(result.scalars().all())
```

**Auth dependency** (`apps/api/auth.py` lines 9–17):
```python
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

**Apply:** `APIRouter(prefix="/initiatives", tags=["initiatives"])`; all routes `Depends(require_owner)` — **no OPA**. Map validation failures → 422, missing → 404. Economics/link/PATCH project paths may live on same router or nested under projects as RESEARCH lists; keep Owner Bearer identical. Mount `GET /economics/commercial-ai-cost` on this router (empty prefix second router) or include with prefix `""`.

---

### `apps/api/main.py` (config) — modify

**Analog:** same file (lines 77–92)

```python
def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(title="Uprava", version=settings.release_id, lifespan=lifespan)
    app.include_router(router)
    app.include_router(actions_router)
    app.include_router(approvals_router)
    app.include_router(policies_router)
    if _WEB_DIR.is_dir():
        app.mount(
            "/ui",
            StaticFiles(directory=str(_WEB_DIR), html=True),
            name="owner_ui",
        )
    return app
```

**Apply:** `from apps.api.routes.initiatives import router as initiatives_router` + `app.include_router(initiatives_router)`. Optional: seed pipeline profiles in lifespan like `seed_approval_matrix` if not done in migration.

---

### `apps/web/initiatives.html` (component, request-response)

**Analog:** `apps/web/approvals.html`

**Page shell** (lines 1–60):
```html
<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Approvals — Uprava</title>
    <link rel="stylesheet" href="css/approvals.css" />
  </head>
  <body data-page="approvals">
    <main class="page">
      <nav class="nav" aria-label="Owner UI">
        <a href="approvals.html" aria-current="page">Approvals</a>
        <a href="policies.html">Policies</a>
      </nav>
      <h1 class="page-title">Approvals</h1>
      <section id="token-gate" class="token-gate surface" hidden>...</section>
      <div id="app-main" hidden>
        <div id="error-banner" class="error-banner" hidden></div>
        <!-- list + detail-card -->
      </div>
    </main>
    <script src="js/auth.js"></script>
    <script src="js/approvals.js"></script>
  </body>
</html>
```

**Apply:**
- Same structure: nav + title + token-gate + app-main (list + create form + detail card)
- Nav: Approvals | Policies | Initiatives with `aria-current` on Initiatives
- `html lang="ru"`; all visible strings via `data-i18n` (no English literals)
- Scripts: `auth.js`, `i18n.js`, `initiatives.js`
- Reuse CSS classes: `page`, `surface`, `field`, `btn btn-primary`, `detail-card`, `empty-state`, `error-banner`, `status-toast`

---

### `apps/web/js/initiatives.js` (component, request-response)

**Analog:** `apps/web/js/approvals.js`

**IIFE + state + DOM helpers + XSS-safe text** (lines 4–36, 64–85, 157–171, 247–253, 310–314):
```javascript
(function () {
  "use strict";

  var state = {
    list: [],
    selectedId: null,
    detail: null,
    inFlight: false,
  };

  function $(id) {
    return document.getElementById(id);
  }

  function setBanner(el, message, showRetry) {
    if (!el) return;
    if (!message) {
      el.hidden = true;
      el.innerHTML = "";
      return;
    }
    el.hidden = false;
    el.textContent = "";
    el.appendChild(document.createTextNode(message));
    ...
  }

  function setControlsDisabled(disabled) { ... }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  async function loadPending() {
    var res = await UpravaAuth.apiFetch("/approvals?status=PENDING");
    ...
  }
})();
```

**Mutate guard** (lines 365–402 pattern):
```javascript
if (!state.detail || state.inFlight) return;
state.inFlight = true;
setControlsDisabled(true);
try {
  var res = await UpravaAuth.apiFetch("/approvals/" + id + "/approve", {
    method: "POST",
    body: JSON.stringify({ version: state.detail.version }),
  });
  ...
} finally {
  state.inFlight = false;
  setControlsDisabled(false);
}
```

**Apply:**
- Replace `COPY` object with `t('initiatives.*')` / `t('common.*')` / `t('enums.*')` from i18n
- List → create form → open card on select (master–detail)
- User data via `textContent` / `escapeHtml` — never raw HTML for names
- Money: rubles input → `Math.round(n * 100)` minor before POST (RESEARCH)
- Profile replace: `window.confirm(t('initiatives.profile.replaceConfirm'))`

---

### `apps/web/js/auth.js` (utility) — reuse unchanged

**Analog:** itself (lines 1–50)

```javascript
var TOKEN_KEY = "uprava_owner_token";

async function apiFetch(path, options) {
  var headers = Object.assign({}, opts.headers || {});
  var token = getToken();
  if (token) {
    headers["Authorization"] = "Bearer " + token;
  }
  ...
  if (res.status === 401) {
    clearToken();
    global.dispatchEvent(new CustomEvent("uprava:unauthorized"));
  }
  return res;
}

global.UpravaAuth = { getToken, setToken, clearToken, apiFetch };
```

**Apply:** Initiatives page uses `UpravaAuth` identically; listen for `uprava:unauthorized` like Approvals boot.

---

### `apps/web/css/approvals.css` (config) — extend

**Analog:** same file tokens (lines 1–80)

```css
:root {
  --bg: #f4f4f5;
  --surface: #ffffff;
  --border: #e4e4e7;
  --accent: #0f766e;
  --destructive: #b91c1c;
  --text: #18181b;
  --muted: #71717a;
  --warning: #a16207;
  ...
}

.page {
  max-width: 720px;
  margin: 0 auto;
  padding: var(--space-3xl) var(--space-xl) var(--space-2xl);
}
```

**Apply:** keep tokens; add only missing rules (select, stage toggle row min-height 44px, create-form spacing). Do not invent a new palette.

---

### `apps/web/approvals.html` / `policies.html` / `index.html` / `js/approvals.js` (migrate i18n)

**Analog:** current files themselves — transform literals → dictionary keys.

**Before (approvals.js lines 7–23):**
```javascript
var COPY = {
  errorLoad: "Could not load approvals. Check your token and network, then reload.",
  error401: "Token rejected. Enter a valid Owner API token.",
  ...
};
```

**After:** `t('approvals.errorLoad')`, `t('common.error401')`, etc. HTML: `data-i18n="nav.approvals"` on nav links; `lang="ru"`. Add Initiatives link to nav on all three pages.

---

### `apps/web/js/i18n.js` + `apps/web/i18n/ru.json` (utility / config)

**No codebase analog** — first i18n layer. Planner should follow UI-SPEC:
- Load `/ui/i18n/ru.json` (or relative `i18n/ru.json`)
- Apply `data-i18n` / `data-i18n-placeholder` on boot
- Export `t(key)` for JS
- Keys from UI-SPEC Copywriting Contract (`nav.*`, `initiatives.*`, `approvals.*`, `enums.*`, `common.*`)

---

### `tests/unit/test_initiative_enums.py` / `test_commercial_aggregate.py` / `test_profile_materialize.py` (test, transform)

**Analog:** `tests/unit/test_matrix_seed.py`

**Pure domain unit pattern** (lines 1–54):
```python
from __future__ import annotations

import pytest

from domain.policies.seed import SECTION_22_SEED_ROWS, load_seed_definitions


def test_seed_includes_full_section_22_action_set():
    defs = load_seed_definitions()
    assert set(defs) == set(SECTION_22_ACTIONS)
```

**Apply:**
- Import `COMMERCIAL_TYPES` / enums from `domain.initiatives.enums` — single source of truth (Pitfall 2)
- Aggregate unit tests call `commercial_ai_cost_aggregate` directly (D-11)
- Profile materialize: delete+insert semantics without HTTP

---

### `tests/integration/test_initiatives_m2.py` (test, request-response)

**Primary analogs:** `tests/integration/test_api_m0.py` + `tests/integration/test_approvals_m1.py`

**Client fixture + auth** (`test_api_m0.py` lines 1–39, 54–64):
```python
os.environ.setdefault("OWNER_API_TOKEN", "dev-owner-token")
os.environ.setdefault(
    "DATABASE_URL", "postgresql+asyncpg://uprava:uprava@127.0.0.1:5434/uprava"
)

from apps.api.main import create_app
from httpx import ASGITransport, AsyncClient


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


@pytest.mark.asyncio
async def test_unauthorized(client: AsyncClient):
    resp = await client.post("/projects", json={"name": "x"})
    assert resp.status_code == 401


@pytest.mark.asyncio
async def test_project_task_run_outbox_audit(client: AsyncClient, auth_headers: dict[str, str]):
    project = await client.post("/projects", headers=auth_headers, json={"name": "Alpha"})
    assert project.status_code == 201
```

**Fixture helpers for Project+Task** (`test_approvals_m1.py` lines 90–100):
```python
async def _running_task(client: AsyncClient, headers: dict[str, str]) -> str:
    project = await client.post("/projects", headers=headers, json={"name": "gov-m1"})
    assert project.status_code == 201, project.text
    project_id = project.json()["id"]
    task = await client.post(
        "/tasks",
        headers=headers,
        json={"project_id": project_id, "title": "needs approval"},
    )
    assert task.status_code == 201, task.text
    return task.json()["id"]
```

**Apply:**
- Prefer simpler M0-style client (no OPA mock) unless Initiative create writes outbox that needs Redis
- Isolation test: costs on OWNER_DIRECTED + commercial types → GET commercial aggregate excludes owner/internal
- Always create Project+Task before cost for non-CLIENT_DELIVERY (Pitfall 1)
- Include M0 smoke: `/projects`, `/tasks` still 201 after migration

---

## Shared Patterns

### Authentication (Owner Bearer)
**Source:** `apps/api/auth.py` lines 9–17; UI `apps/web/js/auth.js`  
**Apply to:** All Initiative / cost / economics / link routes and static UI

```python
_: str = Depends(require_owner)  # or actor_id: str = Depends(require_owner)
```

```javascript
var res = await UpravaAuth.apiFetch("/initiatives", { method: "POST", body: JSON.stringify(...) });
```

### Error handling (domain → HTTP)
**Source:** `apps/api/routes/approvals.py` lines 92–108; `policies.py` lines 36–51  
**Apply to:** Initiative routes

| Domain exception | HTTP |
|------------------|------|
| `LookupError` / NotFound | 404 |
| `ValueError` (validation) | 422 |
| `ConflictError` (if used) | 409 |

### Create + audit + outbox txn
**Source:** `storage/repositories/commands.py` `create_project` lines 89–116  
**Apply to:** Initiative create, cost create (if mirroring M0 event trail). CLIENT_DELIVERY must create Project before commit in same session.

### Enums as strings (not PG ENUM)
**Source:** `storage/db/models.py` Task/Approval `status: Mapped[str]`; `domain/approvals/states.py` StrEnum  
**Apply to:** `initiative_type`, `client_source`, `kind`, `acceptance_status` + named CHECKs in Alembic

### Static Owner UI master–detail
**Source:** `apps/web/approvals.html` + `approvals.js`  
**Apply to:** `initiatives.html` / `initiatives.js` — token gate, list, detail card, `inFlight`, `textContent` XSS safety, shared CSS tokens

### Router registration + StaticFiles
**Source:** `apps/api/main.py` lines 77–92  
**Apply to:** include initiatives router; `/ui` already mounts entire `apps/web/` (new HTML appears automatically)

### Integration test harness
**Source:** `tests/integration/test_api_m0.py`  
**Apply to:** `test_initiatives_m2.py` — ASGITransport, Bearer header, Postgres on `:5434`

## No Analog Found

| File | Role | Data Flow | Reason |
|------|------|-----------|--------|
| `apps/web/js/i18n.js` | utility | transform | No dictionary loader / `data-i18n` boot exists yet — invent per UI-SPEC |
| `apps/web/i18n/ru.json` | config | — | First Owner dictionary; keys from UI-SPEC Copywriting Contract |
| Named `CheckConstraint` in Alembic/models | migration/model | — | Repo uses plain String statuses without CHECK today; RESEARCH requires first named CHECKs for Initiative enums |

## Metadata

**Analog search scope:** `domain/`, `storage/db/`, `storage/migrations/`, `storage/repositories/`, `apps/api/`, `apps/web/`, `tests/`  
**Files scanned:** ~40 source files (8 domain, 10 storage, 9 api, 6 web, 10 tests)  
**Strong analogs used:** approvals domain/routes/repo/UI, commands.create_project, 0002 migration, test_api_m0 / test_approvals_m1, policies seed  
**Pattern extraction date:** 2026-09-19
