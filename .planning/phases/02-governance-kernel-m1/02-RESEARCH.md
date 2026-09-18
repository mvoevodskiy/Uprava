# Phase 2: Governance kernel (M1) - Research

**Researched:** 2026-09-18
**Domain:** OPA policy enforcement + Approval engine (Python FastAPI / Postgres / Ansible Variant A)
**Confidence:** HIGH

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

#### OPA runtime
- **D-01:** OPA runs as a **separate service on `uprava-core`** (own container/process lifecycle — not an API sidecar).
- **D-02:** Core ↔ OPA over **HTTP REST** (gRPC rejected: no material win for small allow/deny JSON; revisit only with proven need).
- **D-03:** OPA unavailable for a protected action → **fail closed (deny)** plus **audit event** and **metric/outbox** (no Telegram in M1).
- **D-04:** Kill switches: **hard kill outside OPA** (global tripwire) **and** kill/feature flags as **policy inputs** inside OPA.

#### Protected actions & matrix
- **D-05:** Load the **full Bootstrap §22 approval matrix** into DB as rows from day one (not a 2–4 action demo-only slice).
- **D-06:** Matrix storage = **DB rows** (approval_matrix / equivalent policy rows); Rego and/or Core consume them. Files are bootstrap seed only.
- **D-07:** In M1, §22 roles **manager / CFO** (and any non-Owner approver) **temporarily map to Owner**.
- **D-08:** OPA input includes **`actor.capabilities`** from day one (Tech Spec §44).
- **D-09:** No in-OPA “safe allow” list. **Health and read-only endpoints are non-protected** (bypass OPA). All other governed actions go through the §22 matrix (autonomous / approval_required / deny).

#### Approval entity & UX
- **D-10:** Owner resolves approvals via **Bearer API + minimal Web UI**: pending list **and** detail card (action / resource / constraints) with Approve/Reject.
- **D-11:** Mandatory **`expires_at`**; status **`EXPIRED`** when past due.
- **D-12:** Approver model: **Owner** can act now; persist **`required_actor_type` / `required_actor_id` stubs** for future managers.
- **D-13 (discretion):** Approve → Task `WAITING_APPROVAL` → `RUNNING`; Reject → `FAILED` with reason in audit. **Approval entity is SoT** for the gate; optimistic locking / version check per Tech Spec §46. Task FSM mirrors wait/resume only.

#### Policy lifecycle
- **D-14:** **DB `policy_versions` is SoT**; repo files seed on deploy only.
- **D-15:** M1 policy updates via **PR → redeploy** (load/seed into DB). **Hot-reload deferred**.
- **D-16:** After Approve, Owner may **“Always allow this action type (scoped)”** → writes/updates matrix row with audit; **no global wildcard**.
- **D-17:** Revoke permanent rule via **API/UI** (disable/revoke matrix row) with trail in **`policy_versions`**.
- **D-18:** **New action types** in M1 only via **code / migration / seed**. Runtime registration of new action ids — later.

### Claude's Discretion
- Task FSM transition details on reject (FAILED vs CANCELLED): prefer **FAILED + reason** unless planner finds a stronger existing convention.
- Exact table shapes for matrix / `action_requests` / `policy_versions`: follow Tech Spec package layout (`governance.*`, `core.approvals`) where present; researcher/planner fill schema.

### Deferred Ideas (OUT OF SCOPE)
- Telegram approval cards / messenger callbacks — Phase 6 (CHAT-01)
- Tool Gateway as mandatory side-effect boundary — Phase 4 (PLT-03)
- OPA policy **hot-reload** without redeploy — post-M1
- Runtime registration of new action types — post-M1
- gRPC transport to OPA — not planned unless proven need
- Real manager/CFO actors (un-map from Owner) — when multi-actor auth exists
- Initiative / cost schema — Phase 3
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| PLT-02 | OPA default-deny wired (M1) | Standard Stack (OPA HTTP Decision API), Architecture Patterns (PolicyService + hard-kill + fail-closed), schema for matrix/`action_requests`/`approvals`/`policy_versions`, Validation Architecture tests for allow/deny/approval/audit |
</phase_requirements>

## Summary

Phase 2 adds the governance kernel on the existing Variant A spine: a separate OPA container on `uprava-core`, an HTTP policy client in Core, Postgres tables for the §22 matrix / action requests / approvals / policy versions, and Owner Bearer API + a minimal Jinja/static Web UI for human gates. The codebase already has Task FSM `WAITING_APPROVAL`, audit writer, outbox, kill-switch settings, and empty `governance/*` + `domain/approvals` packages — M1 fills those stubs rather than inventing a parallel control path. [VERIFIED: codebase]

Primary feed pattern for DB SoT → OPA: **static Rego mounted at OPA start** (changes via PR/redeploy per D-15) **plus PUT `/v1/data/...` pushes of matrix documents** after seed and after promote/revoke (supports D-16/D-17 without a bundle server). Treat HTTP errors, timeouts, and **undefined decisions** (HTTP 200 with no `result`) as deny. [CITED: openpolicyagent.org/docs/rest-api]

**Primary recommendation:** Deploy `openpolicyagent/opa:1.20.2` on `uprava_core` network; implement `governance.policy_client` over httpx → `POST /v1/data/uprava/authz/decision`; persist matrix in `governance.approval_matrix` with `governance.policy_versions` trail; gate via `core.approvals` with optimistic `version`; non-protected routes never call OPA.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Hard kill / feature-flag tripwire | API / Backend | — | Must short-circuit before OPA (D-04); settings already live in Core |
| Non-protected classification (health/read) | API / Backend | — | Bypass list is code, not Rego (D-09) |
| OPA decision evaluation | Separate process (OPA on uprava-core) | API client | Locked D-01/D-02; OPA owns Rego evaluation |
| Matrix / policy_versions SoT | Database / Storage | API seed/sync | D-14; files are seed only |
| Push matrix document into OPA | API / Backend | OPA Data API | Runtime promote/revoke must update OPA without Rego redeploy |
| Action request + Approval SoT | Database / Storage | API / Backend | Tech Spec §45; Approval is DB entity |
| Optimistic lock on approve/reject | Database / Storage | API / Backend | Tech Spec §46 `version` column |
| Task FSM wait/resume | API / Backend | — | Existing `WAITING_APPROVAL` ↔ `RUNNING`/`FAILED` |
| Audit allow/deny/OPA-down/approval | Database / Storage | API / Backend | Reuse `audit.events` + outbox for OPA-down signal |
| Owner Approval Web UI | Frontend Server (SSR/static in FastAPI) | Browser / Client | Same process as API; Bearer auth; minimal HTML card |
| OPA container lifecycle | CDN / Static N/A — **Infra / Compose on uprava-core** | Ansible | Mirror existing `compose.prod.core.yml` + role pattern |

## Standard Stack

### Core

| Library / Component | Version | Purpose | Why Standard |
|---------------------|---------|---------|--------------|
| Open Policy Agent (Docker) | **1.20.2** (`openpolicyagent/opa:1.20.2`) | Policy engine, HTTP Decision + Data APIs | Project settings + Tech Spec M1; official image [VERIFIED: `docker run openpolicyagent/opa:latest version` → 1.20.2] |
| httpx (existing) | **0.28.1** | Async OPA HTTP client | Already in `pyproject.toml`; FastAPI-era default [VERIFIED: local venv] |
| FastAPI (existing) | **0.141.1** | Control-plane API + mount UI | M0 spine [VERIFIED: local venv] |
| SQLAlchemy async + Alembic (existing) | 2.0.54 / 1.20.0 | Models + expand/contract migration | ADR-020 [VERIFIED: local venv + docs/adr/020] |
| PostgreSQL | 16 (dev compose) | SoT for matrix/approvals/audit | ADR-001 / Variant A [VERIFIED: compose.dev.yml] |
| Redis Streams outbox (existing) | 7-alpine / redis≥5.2 | OPA-unavailable metric/event path (D-03) | ADR-008; `enqueue_outbox` already used [VERIFIED: codebase] |

### Supporting

| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| jinja2 | **3.1.6** (PyPI) | Owner approval HTML templates | Minimal Web UI per FastAPI templates guide [CITED: fastapi.tiangolo.com/advanced/templates] [ASSUMED: slopcheck unavailable] |
| pytest / pytest-asyncio (existing) | 9.1.1 / 1.4.0 | Unit + ASGI integration tests | Already configured [VERIFIED: local venv] |
| httpx `MockTransport` / ASGITransport | (stdlib of httpx) | Mock OPA in unit tests without new deps | Prefer over new mock libraries in M1 |

### Alternatives Considered

| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| PUT `/v1/data` matrix sync | Bundle server + pull | Better for multi-OPA fleets; overkill for single core host; conflicts with “no hot-reload of Rego” simplicity; still need runtime data path for promote/revoke |
| Compile matrix → Rego rules | Data document + generic Rego | Compiling forces Rego redeploy on every promote; fights D-16/D-17 |
| Pure static HTML (no Jinja) | jinja2 templates | Avoids new dep; slightly worse server-side card rendering — acceptable fallback if Owner rejects jinja2 |
| Embed OPA as library | Separate container | Violates D-01 / ADR-002 “later OPA as separate deploy unit” |

**Installation:**

```bash
# App dependency (UI only)
# pin after human-verify if slopcheck still unavailable:
#   jinja2==3.1.6

# OPA service (compose on uprava-core) — pin digest in prod when practical
docker pull openpolicyagent/opa:1.20.2
```

**Version verification:** OPA 1.20.2 confirmed via official image `version` command (2026-09-18). httpx/FastAPI from local `.venv`. jinja2 3.1.6 from PyPI JSON API. [VERIFIED: docker / venv / pypi.org]

## Package Legitimacy Audit

> slopcheck was **not available** at research time (install probe blocked / not present). All **new** install candidates are tagged `[ASSUMED]`. Planner must gate installs behind `checkpoint:human-verify`.

| Package | Registry | Age | Downloads | Source Repo | slopcheck | Disposition |
|---------|----------|-----|-----------|-------------|-----------|-------------|
| jinja2 | PyPI 3.1.6 | mature (Pallets) | high (ecosystem) | github.com/pallets/jinja | N/A | Flagged — human-verify before add; recommended by FastAPI docs |
| openpolicyagent/opa:1.20.2 | Docker Hub | CNCF graduated | N/A (image) | github.com/open-policy-agent/opa | N/A | Approved as deploy artifact (not pip); pin tag 1.20.2 |
| httpx | PyPI (existing) | — | — | encode/httpx | N/A | Already in project — no new install |

**Packages removed due to slopcheck [SLOP] verdict:** none (slopcheck not run)
**Packages flagged as suspicious [SUS]:** none
**Recommendation:** Prefer **zero new Python packages** if Owner accepts a single static HTML+JS Owner UI; otherwise add only `jinja2` after checkpoint.

## Architecture Patterns

### System Architecture Diagram

```text
Owner / Agent caller
        │
        ▼
┌─────────────────── uprava-core ───────────────────┐
│  FastAPI (apps/api)                                │
│    │                                               │
│    ├─ non-protected? (health/live|ready, /version, │
│    │   read-only GETs classified in code)          │
│    │      └─► handle without OPA                   │
│    │                                               │
│    ├─ hard kill flags (Settings.disable_*) ON?     │
│    │      └─► DENY + audit (no OPA call)           │
│    │                                               │
│    ▼                                               │
│  PolicyService / governance.policy_client          │
│    │  build input {actor.capabilities, action,     │
│    │   resource, environment, kill_flags}          │
│    │                                               │
│    ├──── HTTP POST /v1/data/uprava/authz/decision ─►│──► OPA container (:8181)
│    │◄─── {allow, approval_required, constraints} ──│◄──  Rego + data.uprava.*
│    │                                               │
│    ├─ OPA down / timeout / undefined result        │
│    │      └─► DENY + audit + outbox event          │
│    ├─ allow + !approval_required → proceed         │
│    └─ approval_required →                          │
│           insert action_request + Approval(PENDING)│
│           Task → WAITING_APPROVAL                  │
│           audit                                    │
│                                                    │
│  Owner UI (/ui/approvals) ── Bearer ──► Approval API│
│    Approve (version check) → APPROVED → Task RUNNING│
│    Reject  (version check) → REJECTED → Task FAILED │
│    Promote scoped / Revoke matrix → DB + PUT data  │
└───────────────────────┬────────────────────────────┘
                        │ SQL
                        ▼
                 uprava-data (Postgres/Redis)
```

### Recommended Project Structure

```text
governance/
├── policy_client/          # httpx OPA client, Decision types, fail-closed helpers
├── protected_actions/      # action_type registry + non-protected route classification
├── permissions/            # capability lists for actors (M1: Owner stub caps)
└── constitution/           # leave stub; not M1 runtime path

domain/
├── approvals/              # Approval FSM helpers, expire, optimistic lock
└── policies/               # matrix promote/revoke, policy_version append

storage/
├── db/models.py            # + Approval / ActionRequest / ApprovalMatrix / PolicyVersion
└── migrations/versions/    # 0002_m1_governance.py (expand: CREATE SCHEMA governance)

policies/opa/               # NEW: Rego + seed JSON (repo seed only)
├── uprava/authz.rego
└── data/approval_matrix.seed.json

apps/
├── api/routes/             # approvals.py, policies.py (or extend api.py carefully)
└── owner_ui/               # templates + static for approval list/card (or apps/api/templates)

infra/compose/compose.prod.core.yml   # + opa service
infra/ansible/roles/uprava_core/      # start opa; OPA_URL in core.env
compose.dev.yml                       # + opa for local
```

### Pattern 1: Normalized OPA input + named decision

**What:** Core always POSTs Tech Spec §43-shaped input to a single decision path; Rego returns `{allow, approval_required, constraints}`.
**When to use:** Every protected action (API command that mutates governed state, and later Tool Gateway).
**Example:**

```python
# Shape from Tech Spec §43 — Source: spec/Uprava_TECHNICAL_SPEC_v0.2.md
# Decision API: POST /v1/data/{path} with {"input": ...}
# Source: https://openpolicyagent.org/docs/rest-api

payload = {
    "input": {
        "actor": {"id": actor_id, "capabilities": capabilities},
        "action": {"tool": action_type, "risk": risk},
        "resource": resource,
        "environment": environment,
        "kill_flags": {
            "disable_all_external_writes": settings.disable_all_external_writes,
            # ... other flags as policy input (D-04)
        },
    }
}
# POST {opa_url}/v1/data/uprava/authz/decision
# Missing result OR network error → deny (fail closed)
```

### Pattern 2: DB SoT + Data API push (not Rego compile)

**What:** Seed §22 rows into `governance.approval_matrix` + append `governance.policy_versions`. After seed and after promote/revoke, `PUT /v1/data/uprava/approval_matrix` with the enabled-row document OPA Rego reads. [CITED: openpolicyagent.org/docs/rest-api — Create or Overwrite a Document]
**When to use:** M1 single-OPA host; runtime matrix edits without Rego hot-reload.
**Why not bundles alone:** Bundle pull is excellent for Rego distribution, but default bundle roots block REST writes unless scoped; M1 does not need a bundle HTTP service. Keep Rego on a volume/`opa run --server /policies`; push **data** only. [CITED: openpolicyagent.org/docs/management-bundles]

### Pattern 3: Approval SoT + Task mirror

**What:** Create `governance.action_requests` + `core.approvals` (PENDING, expires_at, version=1). Transition Task `RUNNING→WAITING_APPROVAL`. On Approve with matching `version`, set APPROVED and Task→RUNNING; on Reject→FAILED + reason. Concurrent second resolve → 409. [CITED: Tech Spec §45–§46] [VERIFIED: Task FSM already allows WAITING_APPROVAL→RUNNING|FAILED]

### Anti-Patterns to Avoid

- **Safe-allow list inside Rego for /health:** Violates D-09; classify in Python before PolicyService.
- **Calling OPA for every GET:** Noise + failure coupling; only protected/governed actions.
- **Treating HTTP 200 without `result` as allow:** OPA undefined decisions omit `result` — must deny. [CITED: openpolicyagent.org/docs/rest-api]
- **Telegram or messenger as Approval SoT:** Deferred; Web+API only (D-10).
- **Destructive one-step migrations:** Use expand/contract (ADR-020).
- **Embedding matrix logic only in Python while “using OPA”:** Matrix outcomes must be decided via OPA for protected actions (PLT-02).

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Policy language / evaluation | Custom rules engine | OPA + Rego | Project doctrine; default-deny semantics |
| HTTP client retries/timeouts | ad-hoc urllib | httpx with explicit timeout | Existing dep; clear fail-closed path |
| Optimistic concurrency | “check then update” without version | SQL `UPDATE ... WHERE version=:v RETURNING` / compare | Tech Spec §46 race (Web vs future Telegram) |
| Audit append-only | UPDATE audit rows | `observability.audit.write_audit` | Existing append-only table + REVOKEs |
| Outbox for OPA-down | Sync Telegram/metrics in request | `enqueue_outbox` event type e.g. `opa.unavailable` | D-03; no Telegram in M1 |
| Template engine | string HTML concatenation | Jinja2Templates or static HTML file | FastAPI documented path |

**Key insight:** Authority stays in Postgres + OPA; Core orchestrates. Hand-rolling policy evaluation duplicates what OPA already guarantees and will diverge from Tool Gateway (Phase 4).

## Common Pitfalls

### Pitfall 1: Undefined OPA result treated as allow
**What goes wrong:** Default-deny broken; silent allows.
**Why it happens:** OPA returns 200 with no `result` when the decision path is undefined. [CITED: rest-api]
**How to avoid:** Client requires `result` object with explicit booleans; else deny + audit `opa.undefined_decision`.
**Warning signs:** Integration tests pass only when Rego file mounted; empty OPA container “allows.”

### Pitfall 2: Fail-closed race / double side effects
**What goes wrong:** Action partially executes then OPA times out; retry duplicates.
**Why it happens:** Policy check after mutation starts.
**How to avoid:** **Decide before mutate**; for approval_required, persist Approval and stop; idempotency keys on action_request.
**Warning signs:** Audit shows allow after resource already created.

### Pitfall 3: Optimistic lock lost updates
**What goes wrong:** Two Approves/Rejects both succeed.
**Why it happens:** Read-modify-write without version predicate.
**How to avoid:** `UPDATE core.approvals SET status=..., version=version+1 WHERE id=? AND version=? AND status='PENDING'`; 0 rows → 409. [CITED: Tech Spec §46]
**Warning signs:** Duplicate audit `approval.approved` for one id.

### Pitfall 4: Matrix updated in DB but OPA stale
**What goes wrong:** Promote/revoke appears in UI but OPA still denies/allows old rule.
**Why it happens:** Forgot Data API push after commit.
**How to avoid:** Same transactional outbox or post-commit sync helper; on sync failure → audit + fail closed for subsequent protected actions until repaired (or retry sync).
**Warning signs:** Divergence between `GET /policies/matrix` and OPA `GET /v1/data/uprava/approval_matrix`.

### Pitfall 5: Hard kill only inside OPA
**What goes wrong:** OPA down → cannot evaluate kill flags as input → if someone mistakenly fail-opens, kills are bypassed; even fail-closed, ops cannot “disable_all” without OPA for non-OPA paths.
**Why it happens:** D-04 half-implemented.
**How to avoid:** Always evaluate `Settings.disable_*` in Core **before** OPA; still pass flags in input for defense in depth.
**Warning signs:** External write succeeds while `DISABLE_ALL_EXTERNAL_WRITES=true` during OPA outage (should still hard-deny in Core).

### Pitfall 6: Classifying mutating Owner ops as “read”
**What goes wrong:** Bypass OPA unintentionally.
**Why it happens:** Broad “GET = non-protected” heuristic; or mounting UI routes carelessly.
**How to avoid:** Explicit allowlist of non-protected route names; default protected for new command endpoints; document in `governance/protected_actions`.
**Warning signs:** New POST routes without PolicyService call.

### Pitfall 7: EXPIRED never applied
**What goes wrong:** Stale PENDING approvals remain actionable.
**Why it happens:** Status only checked at read time inconsistently.
**How to avoid:** On list/get/resolve, if `now > expires_at` and PENDING → set EXPIRED (conditional update); reject resolve on EXPIRED.
**Warning signs:** Approve succeeds after expiry.

## Code Examples

### OPA Decision API call (fail closed)

```python
# Sources:
# - https://openpolicyagent.org/docs/rest-api (POST /v1/data/{path})
# - Tech Spec §43 response shape

import httpx

async def decide(client: httpx.AsyncClient, opa_url: str, input_doc: dict) -> dict:
    try:
        r = await client.post(
            f"{opa_url.rstrip('/')}/v1/data/uprava/authz/decision",
            json={"input": input_doc},
            timeout=httpx.Timeout(2.0, connect=1.0),
        )
        r.raise_for_status()
        body = r.json()
    except (httpx.HTTPError, ValueError):
        return {"allow": False, "approval_required": False, "constraints": {}, "_error": "opa_unavailable"}

    result = body.get("result")
    if not isinstance(result, dict):
        return {"allow": False, "approval_required": False, "constraints": {}, "_error": "opa_undefined"}

    return {
        "allow": bool(result.get("allow")),
        "approval_required": bool(result.get("approval_required")),
        "constraints": result.get("constraints") or {},
    }
```

### Push matrix document

```python
# Source: https://openpolicyagent.org/docs/rest-api — PUT /v1/data/{path} → 204

async def sync_matrix(client: httpx.AsyncClient, opa_url: str, matrix_doc: dict) -> None:
    r = await client.put(
        f"{opa_url.rstrip('/')}/v1/data/uprava/approval_matrix",
        json=matrix_doc,
        timeout=httpx.Timeout(2.0, connect=1.0),
    )
    r.raise_for_status()  # expect 204
```

### Compose OPA service (Variant A)

```yaml
# Pattern aligned with infra/compose/compose.prod.core.yml
# Image version verified 2026-09-18: openpolicyagent/opa 1.20.2
  opa:
    image: openpolicyagent/opa:1.20.2
    restart: unless-stopped
    command:
      - run
      - --server
      - --addr=0.0.0.0:8181
      - --log-level=info
      - /policies
    volumes:
      - ../../policies/opa:/policies:ro
    networks:
      - uprava_core
    healthcheck:
      test: ["CMD", "/opa", "version"]  # or wget/curl to /health if available in image
      interval: 10s
      timeout: 5s
      retries: 10
```

API env: `OPA_URL=http://opa:8181`. Ansible: extend `core.env.j2` + `uprava_core` tasks to `up -d api opa` after migrate/seed/sync.

### Recommended schema (discretion filled)

Align names with Tech Spec §12 packages; add explicit matrix table for §22 rows:

```text
CREATE SCHEMA governance;

governance.policy_versions (
  id UUID PK,
  version_label TEXT NOT NULL,          -- e.g. seed-m1, promote-..., revoke-...
  source TEXT NOT NULL,                 -- seed|api_promote|api_revoke
  checksum TEXT,
  payload JSONB NOT NULL,               -- snapshot or diff metadata
  activated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor_id TEXT
)

governance.approval_matrix (
  id UUID PK,
  action_type TEXT NOT NULL UNIQUE,     -- stable ids from seed/code (D-18)
  autonomous BOOLEAN NOT NULL,
  approval_required BOOLEAN NOT NULL,
  required_actor_type TEXT,             -- owner|manager|cfo — M1 map manager/cfo→owner at resolve
  scope JSONB NOT NULL DEFAULT '{}',    -- scoped always-allow constraints (D-16: no wildcard)
  enabled BOOLEAN NOT NULL DEFAULT true,
  policy_version_id UUID REFERENCES governance.policy_versions(id),
  updated_at TIMESTAMPTZ
)

governance.action_requests (
  id UUID PK,
  action_type TEXT NOT NULL,
  status TEXT NOT NULL,                 -- proposed|approved|denied|cancelled
  actor_type TEXT, actor_id TEXT,
  resource JSONB NOT NULL,
  constraints JSONB NOT NULL DEFAULT '{}',
  opa_decision JSONB,
  correlation_id UUID,
  task_id UUID NULL,                    -- optional link for FSM mirror
  created_at TIMESTAMPTZ
)

core.approvals (
  id UUID PK,
  action_request_id UUID NOT NULL REFERENCES governance.action_requests(id),
  status TEXT NOT NULL,                 -- PENDING|APPROVED|REJECTED|MODIFIED|EXPIRED|CANCELLED
  required_actor_type TEXT,
  required_actor_id TEXT,               -- stubs (D-12)
  created_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,      -- D-11
  resolution JSONB,                     -- reason, decided_by, decided_at
  version INT NOT NULL DEFAULT 1        -- §46
)
```

§22 seed rows: one row per Bootstrap matrix action; `manager/CFO` stored as required_actor_type but resolvers accept Owner in M1 (D-07).

### Rego sketch (default deny)

```rego
package uprava.authz

import rego.v1

default decision := {"allow": false, "approval_required": false, "constraints": {}}

# Pseudocode — implement against data.uprava.approval_matrix document shape
decision := result if {
  row := data.uprava.approval_matrix[input.action.tool]
  row.enabled
  # capability check using input.actor.capabilities (§44)
  result := outcome_from_row(row)
}
```

Keep Rego small; matrix drives autonomous vs approval_required vs deny.

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| Embed ACL in app code | External PDP (OPA) + app PEP | CNCF OPA maturity | Rego/tests separate from business logic |
| Bundle-only config | Bundle **or** Data API push for dynamic data | OPA Data/Bundle docs | M1: mount Rego + PUT matrix |
| Messenger as approval truth | DB Approval entity | Tech Spec §45 | CODE-04 foundation |

**Deprecated/outdated:**
- Relying on prompt instructions for authorization — explicitly rejected by project settings §2.2.
- gRPC to OPA for this scale — deferred (D-02).

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | jinja2 is the preferred UI approach and should be added | Standard Stack | Owner may prefer zero-dep static HTML — plan Wave 0 checkpoint |
| A2 | Decision path package name `uprava.authz.decision` | Architecture / Code Examples | Rename is cheap if locked later; document in Rego + client |
| A3 | Table name `governance.approval_matrix` (not only `governance.policies`) | Schema | Must stay consistent with seed + Rego data path |
| A4 | Local ansible CLI missing is OK — deploy uses project `.venv-ansible` / CI host | Environment | Executor must use documented Ansible entrypoint from Phase 1 |
| A5 | OPA image healthcheck via `/opa version` is sufficient for compose | Compose example | Prefer HTTP `/health` if debug variant or shell available — verify in Wave 0 |
| A6 | Read-only Owner GETs (`/agents`, `/projects`, `/audit/events`) stay non-protected in M1 | Pitfalls / D-09 | If Owner wants audit reads governed, expand protected set |

**slopcheck unavailable:** treat new package installs as needing human verify (jinja2).

## Open Questions

1. **Which existing mutating API routes become protected in M1?**
   - What we know: PLT-02 needs default-deny wired; Tool Gateway is Phase 4.
   - What's unclear: Whether `POST /projects|/tasks|...` all go through OPA now vs a narrower “governed action” demo surface plus PolicyService used by a dedicated `/actions/request` endpoint.
   - Recommendation: Introduce `POST /actions/request` as the PEP entry for matrix action_types **and** wrap high-risk existing mutations that map to §22 (e.g. anything resembling deploy/self-mod). Do not OPA-wrap pure health/version. Planner should list explicit route→action_type map in PLAN.md.

2. **Owner UI auth UX**
   - What we know: Bearer token exists (`require_owner`).
   - What's unclear: Token paste in UI vs httpOnly cookie.
   - Recommendation: M1 = Authorization header from UI JS using token entered once (sessionStorage); same as API. No new auth system.

3. **OPA listen binding**
   - What we know: Same Docker network as API is enough.
   - What's unclear: Publish 8181 on host LAN or internal-only.
   - Recommendation: **Internal compose network only** (no host publish) — API is the only caller.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Docker | OPA + Variant A | ✓ | 29.4.0 | — |
| openpolicyagent/opa image | Policy engine | ✓ (pulled) | 1.20.2 | Pin tag in compose |
| Python | Core | ✓ | 3.13.7 | Project requires ≥3.12 |
| httpx / FastAPI / pytest | Client + tests | ✓ | see Standard Stack | — |
| jinja2 | Owner UI templates | ✗ | — | Static HTML+JS **or** add jinja2 after checkpoint |
| ansible-playbook (PATH) | Prod deploy | ✗ on this host | — | Use Phase 1 `.venv-ansible` / documented playbook invocation |
| Postgres/Redis local | Integration tests | via compose.dev | 16 / 7 | Start `compose.dev.yml` before integration tests |
| OPA binary on host | Optional local | ✗ | — | Docker-only is fine |

**Missing dependencies with no fallback:** none for planning (Docker covers OPA).

**Missing dependencies with fallback:** jinja2 → static UI; ansible on PATH → project venv from Phase 1.

## Validation Architecture

> `workflow.nyquist_validation` absent in `.planning/config.json` → treated as **enabled**.

### Test Framework

| Property | Value |
|----------|-------|
| Framework | pytest 9.1.1 + pytest-asyncio 1.4.0 |
| Config file | `pyproject.toml` `[tool.pytest.ini_options]` |
| Quick run command | `pytest tests/unit -q` |
| Full suite command | `pytest tests -q` |

### Phase Requirements → Test Map

| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| PLT-02 | Default deny when matrix row missing / disabled | unit (Rego via `opa test` **or** Python client+mock) | `pytest tests/unit/test_policy_client.py -q` | ❌ Wave 0 |
| PLT-02 | OPA timeout/5xx/undefined → deny + audit/outbox fields | unit | `pytest tests/unit/test_policy_fail_closed.py -q` | ❌ Wave 0 |
| PLT-02 | Hard kill denies before OPA called | unit | `pytest tests/unit/test_hard_kill.py -q` | ❌ Wave 0 |
| PLT-02 | approval_required creates Approval PENDING + Task WAITING_APPROVAL | integration | `pytest tests/integration/test_approvals_m1.py -q` | ❌ Wave 0 |
| PLT-02 | Approve version conflict → 409; winner transitions Task | integration | `pytest tests/integration/test_approvals_m1.py -q` | ❌ Wave 0 |
| PLT-02 | Reject → Task FAILED + audit reason | integration | `pytest tests/integration/test_approvals_m1.py -q` | ❌ Wave 0 |
| PLT-02 | Audit contains allow/deny/approval outcomes | integration | `pytest tests/integration/test_governance_audit.py -q` | ❌ Wave 0 |
| PLT-02 | Health/version never call OPA | unit/integration | assert mock OPA not invoked | ❌ Wave 0 |
| PLT-02 | §22 seed row count / manager→Owner mapping | unit | `pytest tests/unit/test_matrix_seed.py -q` | ❌ Wave 0 |
| — | Existing FSM still green | unit | `pytest tests/unit/test_state_machine.py -q` | ✅ |
| — | Existing M0 API smoke | integration | `pytest tests/integration/test_api_m0.py -q` | ✅ (needs Postgres) |

Optional: `opa test policies/opa/` in CI if `opa` binary or container available — strong for Rego; not a substitute for PEP fail-closed tests.

### Sampling Rate

- **Per task commit:** `pytest tests/unit -q`
- **Per wave merge:** `pytest tests -q` (with compose.dev Postgres/Redis + OPA container or MockTransport)
- **Phase gate:** Full suite green before `/gsd-verify-work`

### Wave 0 Gaps

- [ ] `tests/unit/test_policy_client.py` — decision parsing + undefined/deny
- [ ] `tests/unit/test_policy_fail_closed.py` — transport errors
- [ ] `tests/unit/test_hard_kill.py` — Settings short-circuit
- [ ] `tests/unit/test_matrix_seed.py` — full §22 seed invariants
- [ ] `tests/integration/test_approvals_m1.py` — create/approve/reject/expire/conflict
- [ ] `tests/integration/test_governance_audit.py` — audit event types
- [ ] `policies/opa/` + `opa test` hook (compose run)
- [ ] Fixtures: mock OPA / optional real OPA service in compose.dev
- [ ] Framework: no new test framework — extend pytest; add jinja2 only if UI templates chosen

## Security Domain

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | yes (Owner Bearer) | Existing `require_owner` / HTTPBearer — extend to approval + matrix admin routes |
| V3 Session Management | partial | No new session store in M1; UI uses Bearer token; avoid predictable approval IDs in public URLs without auth |
| V4 Access Control | yes | OPA default-deny + capabilities (D-08) + Approval SoT |
| V5 Input Validation | yes | Pydantic schemas for action_request / resolve body / matrix promote scope |
| V6 Cryptography | no new | No custom crypto; reuse TLS at EDGE later |

### Known Threat Patterns for OPA + Approvals

| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Fail-open on OPA outage | Elevation of privilege | Fail closed + audit + outbox (D-03) |
| TOCTOU approve/reject race | Tampering | Optimistic `version` (§46) |
| Forged approval resolve | Spoofing | Owner Bearer on all resolve/promote/revoke |
| Scope wildcard “always allow” | Elevation | D-16 forbid global wildcard; scoped JSON only |
| SSRF via OPA_URL | Information disclosure | OPA_URL from env/compose only; not user input |
| Audit tampering | Tampering | Append-only `audit.events` (existing REVOKE) |
| Health endpoints as OPA allow rules | Elevation | Non-protected bypass in code (D-09) |

## Project Constraints (from .cursor/rules/)

No `.cursor/rules/` directory present in the repo at research time. No project skill packs under `.agents/skills/` or `.claude/skills/`. Follow `PROJECT.md` / ADRs / CONTEXT locked decisions instead.

## Sources

### Primary (HIGH confidence)

- [CITED: openpolicyagent.org/docs/rest-api] — POST `/v1/data`, PUT `/v1/data`, undefined `result`, Health API
- [CITED: openpolicyagent.org/docs/management-bundles] — bundle roots vs REST data writes
- [CITED: fastapi.tiangolo.com/advanced/templates] — Jinja2Templates pattern
- [CITED: spec/Uprava_TECHNICAL_SPEC_v0.2.md] §12, §43–§46, §109 M1
- [CITED: spec/Uprava_v0.2_Bootstrap_Specification.md] §22 Approval matrix
- [VERIFIED: docker] `openpolicyagent/opa` → Version 1.20.2
- [VERIFIED: codebase] Task FSM, audit writer, outbox, API Bearer, kill settings, compose/Ansible core role, empty governance packages
- [VERIFIED: pypi.org/pypi/jinja2] version 3.1.6

### Secondary (MEDIUM confidence)

- [CITED: docs.aws.amazon.com/.../external-data-opa.html] — overload input vs push/replication tradeoffs (supports PUT data recommendation)
- [CITED: hub.docker.com/r/openpolicyagent/opa] — official image variants
- ADR-002, ADR-020 — modular monolith + expand/contract

### Tertiary (LOW confidence)

- Exact compose healthcheck command for distroless OPA image — verify in Wave 0 (A5)
- Whether all current mutating M0 routes are in M1 protected set — needs planner product cut (Open Question 1)

## Metadata

**Confidence breakdown:**
- Standard stack: **HIGH** — OPA image version verified; httpx already present; FastAPI patterns cited
- Architecture: **HIGH** — locked CONTEXT + Tech Spec alignment; Data API push matches D-14–D-17
- Pitfalls: **HIGH** — undefined-result and optimistic-lock pitfalls from official docs + spec
- Schema field-level detail: **MEDIUM** — Tech Spec lists entities/fields; table DDL is researcher discretion (A3)
- Route protection surface: **MEDIUM** — Open Question 1

**Research date:** 2026-09-18
**Valid until:** 2026-10-18 (OPA minor releases move faster — re-check image tag if planning slips >30 days)
