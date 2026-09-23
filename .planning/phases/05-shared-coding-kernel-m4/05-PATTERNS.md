# Phase 5: Shared coding kernel (M4+) - Pattern Map

**Mapped:** 2026-09-24
**Files analyzed:** 28
**Analogs found:** 25 / 28

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match Quality |
|-------------------|------|-----------|----------------|---------------|
| `workers/controller/api.py` | controller | request-response | `apps/api/main.py` + `apps/api/routes/gateway.py` | role-match |
| `workers/controller/leases.py` | service | CRUD | `storage/db/models.py` (`TaskRun`) + `domain/tools/executors/agent_credentials.py` | partial |
| `workers/controller/podman_runtime.py` | service | transform | — (Podman on workers is greenfield) | none |
| `workers/adapters/protocol.py` | utility | request-response | `orchestration/runtime/protocol.py` | exact |
| `workers/adapters/stub.py` | service | transform | `domain/tools/executors/stubs.py` + `external_read.py` fixtures | role-match |
| `workers/adapters/openhands.py` | service | request-response | `llm/gateway/client.py` (LiteLLM inject only) | partial |
| `workers/sandbox/profiles/*.yaml` | config | file-I/O | Tech Spec §31 shape (RESEARCH); no YAML profiles in-repo | partial |
| `workers/runner/` (lifecycle) | service | event-driven | `orchestration/runtime/service.py` | role-match |
| `integrations/adapters/gitlab_ce.py` | service | request-response | donor `GitLabHost` + `domain/tools/executors/external_read.py` (httpx) | exact (donor) / role-match (httpx) |
| `orch/src/pathGuard.ts` | utility | transform | donor `src/workspace/pathGuard.ts` | exact |
| `orch/src/ports.ts` | service | CRUD | donor `src/live/allocator.ts` | exact |
| `orch/src/preview.ts` | service | event-driven | donor `src/live/supervisor.ts` (`startSweeper`) | exact |
| `orch/package.json` | config | file-I/O | donor `package.json` (engines; no sqlite SoT) | role-match |
| `domain/tools/executors/coding.py` | controller | request-response | `domain/tools/executors/runtime.py` + `approvals_policies.py` | exact |
| `domain/tools/registry.py` | config | transform | self (extend `_LIVE` / drop `coding.execute` from stubs) | exact |
| `domain/tools/pipeline.py` | middleware | request-response | self (idempotency + approval_required) | exact |
| `llm/pricing/worker_prices.yaml` | config | file-I/O | `llm/pricing/model_prices.yaml` | exact |
| `llm/pricing/loader.py` (extend) | utility | transform | self + `llm/accounting/writer.py` | exact |
| `llm/accounting/writer.py` (extend) | service | CRUD | self (`record_model_cost`) | exact |
| `storage/migrations/versions/0005_coding_jobs.py` | migration | CRUD | `storage/migrations/versions/0004_runtime_gateway.py` | exact |
| `storage/db/models.py` (Job/Lease/Preview/SecretRef) | model | CRUD | `TaskRun` / `CostAttribution` / `AgentCredential` | role-match |
| `apps/web/coding.html` | component | request-response | `apps/web/approvals.html` | exact |
| `apps/web/js/coding.js` | component | request-response | `apps/web/js/approvals.js` + `agents.js` | exact |
| `apps/web/js/tool-map.js` | config | transform | self | exact |
| `apps/web/i18n/ru.json` | config | transform | self (Phase 4 keys) | exact |
| `policies/opa/uprava/authz.rego` | config | request-response | self (`gateway_domain_tools`) | exact |
| `policies/opa/data/gateway_tools.seed.json` | config | transform | self | exact |
| `orchestration/langgraph/client_delivery.py` | service | event-driven | `orchestration/langgraph/owner_directed.py` | exact |
| `orchestration/langgraph/owner_directed.py` | service | event-driven | self (add coding nodes) | exact |
| `orchestration/runtime/service.py` | service | request-response | self (CLIENT_DELIVERY dispatch) | exact |
| `infra/ansible/inventory/hosts.ini` | config | file-I/O | self | exact |
| `infra/ansible/roles/uprava_workers/` (etc.) | config | batch | `infra/ansible/roles/uprava_core/` + `common/` | role-match |
| `infra/ansible/playbooks/site.yml` | config | batch | self | exact |
| Core WC HTTP client (e.g. `workers/client.py` or under `integrations/`) | service | request-response | `domain/tools/executors/external_read.py` (httpx) | role-match |
| Tests: `tests/integration/test_coding_*.py` | test | request-response | `tests/integration/test_gateway_m3.py` / `test_runtime_m2.py` | role-match |

## Pattern Assignments

### `domain/tools/executors/coding.py` (controller, request-response)

**Analog:** `domain/tools/executors/runtime.py` (+ kill-switch deny from RESEARCH Pattern 1)

**Imports / error map** (lines 1–21):
```python
from domain.tools.executors._errors import map_exc, not_found, require_uuid, validation_error
from domain.tools.responses import GatewayResult, conflict, deny, ok
# Map domain errors → GatewayResult; raise unmapped
```

**Core executor shape** (lines 30–65):
```python
async def execute_runtime_start(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "runtime.start"
    task_id, err = require_uuid(tool_id, payload.get("task_id"), field="task_id")
    if err:
        return err
    try:
        handle = await _service().start_run(...)
        return ok(tool_id, {"task_run_id": str(handle.task_run_id), ...})
    except AgentRuntimeError as exc:
        return _map_runtime_error(tool_id, exc)
    except Exception as exc:
        mapped = map_exc(tool_id, exc)
        if mapped is not None:
            return mapped
        raise

RUNTIME_EXECUTORS: dict[str, Any] = {
    "runtime.start": execute_runtime_start,
    ...
}
```

**Kill / feature flag pattern** (from RESEARCH + Settings):
```python
# apps/api/settings.py — enable_coding_workers: bool = False
# Mirror: if not ctx.settings.enable_coding_workers or ctx.settings.disable_workers:
#     return deny("coding.execute", code="coding.disabled", ...)
```

**Apply:** One module exporting `CODING_EXECUTORS` dict for all `coding.*` / `browser.*` / `preview.*` / `coding.merge.*`; register in `registry.py` like `RUNTIME_EXECUTORS`.

---

### `domain/tools/registry.py` (config, transform)

**Analog:** self

**NOT_IMPLEMENTED → live** (lines 81–87, 204–213):
```python
_NOT_IMPLEMENTED_IDS: tuple[str, ...] = (
    "coding.execute",  # REMOVE once live; add telegram/git only
    "telegram.send",
    "git.write",
)
# For Phase 5: import CODING_EXECUTORS into _LIVE_EXECUTORS;
# register coding.job.list/get/cancel, browser.execute, preview.*, coding.merge.*
# in _DOMAIN_READS / _DOMAIN_WRITES (risk R0 reads / R2 writes).
```

**Apply:** Keep telegram/git stubs; move coding tools to live maps; sync OPA `gateway_domain_tools` + seed JSON in same change set.

---

### `domain/tools/pipeline.py` (middleware, request-response)

**Analog:** self — do **not** reimplement idempotency/approval gates

**Idempotency + approval_required** (lines 273–308, 327–332):
```python
if decision.approval_required:
    skip_gate = await _approved_gate_satisfied(ctx, tool_id=tool_id, payload=payload)
    if not skip_gate:
        # create Approval via create_action_request_with_approval
        result = approval_required(tool_id, approval.id, ...)
# Writes:
slot = await idempotency_begin(ctx.session, key=idempotency_key, request_hash=req_hash, subject=ctx.subject)
```

**Apply:** `coding.merge.execute` relies on this path + OPA `approval_required` for ACCEPTANCE/DELIVERY; IMPLEMENTATION may be autonomous in matrix. `coding.execute` uses same-key idempotency → prior `job_id` (D-26).

---

### Merge Approvals — `coding.merge.*` (controller, request-response)

**Analog:** `domain/approvals/service.py` + `domain/tools/executors/approvals_policies.py`

**Create Approval SoT** (service lines 35–99):
```python
async def create_action_request_with_approval(
    session, *, action_type: str, actor_id: str, resource=None, constraints=None,
    opa_decision=None, task_id=None, ttl=DEFAULT_APPROVAL_TTL,
) -> tuple[Any, Approval]:
    # Inserts action_request + Approval(PENDING); optional Task → WAITING_APPROVAL
```

**List/get executor** (approvals_policies lines 51–70):
```python
async def execute_approval_list(ctx, payload) -> GatewayResult:
    # select Approval → ensure_expiry → ok(tool_id, {"items": items})
```

**Apply:** `coding.merge.request` creates Approval with `action_type="coding.merge.execute"` (or dedicated type in matrix); UI deep-links Approvals — Coding page must **not** call `approval.approve`. After APPROVED, Runtime/Owner resumes → merge via GitLab trusted adapter.

---

### `workers/adapters/protocol.py` (utility, request-response)

**Analog:** `orchestration/runtime/protocol.py`

**Protocol + error + handle dataclasses** (lines 10–67):
```python
@dataclass(slots=True)
class RunHandle:
    task_run_id: UUID
    task_id: UUID
    status: str
    message: str | None = None

class AgentRuntimeError(Exception):
    def __init__(self, code: str, message: str) -> None: ...

class AgentRuntime(Protocol):
    async def start_run(self, request: RunRequest) -> RunHandle: ...
    async def cancel_run(self, run_id: UUID) -> None: ...
    async def get_status(self, run_id: UUID) -> RunStatus: ...
```

**Apply:** CodingRuntime Protocol: `start(job) → handle`, `cancel`, `collect_artifacts` — same style (dataclasses + typed Protocol + domain Error with `code`).

---

### `workers/adapters/stub.py` (service, transform)

**Analog:** `domain/tools/executors/stubs.py` + fixture path in `external_read.py`

**Deterministic fixture** (stubs lines 10–26; external_read lines 21–26):
```python
async def execute_echo(_ctx, payload) -> GatewayResult:
    return ok("gateway.echo", {"echo": payload})

_FIXTURE_BODIES: dict[str, str] = {
    "example.com": '{"fixture": true, "host": "example.com"}',
    "*": '{"fixture": true}',
}
```

**Apply:** Stub coding adapter returns SUCCEEDED + dummy branch/MR metadata without LLM/Podman (CI path D-40). Same job FSM as OpenHands.

---

### `workers/controller/api.py` (controller, request-response)

**Analog:** `apps/api/main.py` (FastAPI app) — surface from Tech Spec §30

**FastAPI mount pattern** (main lines 1–14):
```python
from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles
# lifespan seed + routers
```

**WC surface (RESEARCH / Tech Spec):**
```text
POST /jobs
GET /jobs/{id}
POST /jobs/{id}/cancel
POST /jobs/{id}/heartbeat
GET /health/ready
```

**Auth:** Shared service token (OWNER-PREP) — compare to Owner Bearer in `apps/api/auth.py`; WC uses `Authorization: Bearer <wc_token>` only, not Owner/Agent credentials.

**Apply:** Separate FastAPI process on workers; Core thin httpx client; **no** Podman socket on Core.

---

### Core → WC client (service, request-response)

**Analog:** `domain/tools/executors/external_read.py` (httpx allowlist)

**httpx call** (pattern from external_read + RESEARCH):
```python
import httpx
# AsyncClient with timeout; Bearer service token; never pass DATABASE_URL
async with httpx.AsyncClient(base_url=wc_base, timeout=...) as client:
    r = await client.post("/jobs", headers={"Authorization": f"Bearer {token}"}, json=body)
```

---

### `integrations/adapters/gitlab_ce.py` (service, request-response)

**Analog (donor):** `/home/mvoevodskiy/JSProjects/mvOrchestration/src/githost/index.ts` — `GitLabHost`

**API + ensure MR** (donor lines 449–461, 568–594):
```typescript
private async api(pathname: string, init?: RequestInit) {
  const res = await fetch(`${this.base}/api/v4${pathname}`, {
    ...init,
    headers: { "PRIVATE-TOKEN": this.token, "Content-Type": "application/json", ... },
  });
  if (!res.ok) throw new Error(`GitLab ${pathname}: ${res.status} ${await res.text()}`);
  return res.json();
}

async ensureMergeRequest(input: EnsureMrInput): Promise<MergeRequestInfo> {
  const existing = await this.findOpenMr(input.sourceBranch, input.targetBranch);
  if (existing) return existing;
  try {
    const mr = await this.api(`/projects/${this.projectId}/merge_requests`, {
      method: "POST",
      body: JSON.stringify({
        source_branch: input.sourceBranch,
        target_branch: input.targetBranch,
        title: input.title,
        description: input.description ?? "",
      }),
    });
    return this.map(mr);
  } catch (err) {
    const again = await this.findOpenMr(...); // race → idempotent
    if (again) return again;
    throw err;
  }
}
```

**Token mint (CODE-05):** Port Project Access Token API (RESEARCH curl) on Core with `uprava-bot` PAT; inject ephemeral token into job env only; revoke on terminal. **Never** put bot PAT in sandbox.

**Ephemeral credential pattern in-repo:** `domain/tools/executors/agent_credentials.py` lines 38–66 (`secrets.token_urlsafe` + hash store + one-time reveal) — use for **job callback tokens**; GitLab PATs come from GitLab API, not local secrets.

---

### `orch/src/pathGuard.ts` (utility, transform)

**Analog:** donor `src/workspace/pathGuard.ts` — **PORT verbatim semantics**

**Core enforce** (donor lines 26–56):
```typescript
export function isPathInsideOrEqual(candidate: string, root: string): boolean {
  const a = realOrResolve(candidate);
  const b = realOrResolve(root);
  if (a === b) return true;
  const rel = path.relative(b, a);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

export function assertSafeProjectLocalPath(localPath: string, opts: PathGuardOpts): void {
  // must be under workspacesRoot; refuse overlap with orchHome
}
```

**Apply:** Port with vitest; Core passes allowlist policy; enforce on workers/orch FS layer (D-17). Do not reimplement with string prefix checks.

---

### `orch/src/ports.ts` (service, CRUD)

**Analog:** donor `src/live/allocator.ts` — **PORT**; remap pool 30000–30199; quota ~3/initiative

**Quota + allocate** (donor lines 99–144):
```typescript
checkQuotas(projectId: string): void {
  // host max + per-project LIVE_MAX_INSTANCES_PER_PROJECT
}
allocateBlock(projectId: string, count: number): Promise<number[]> {
  // enqueue serial; resyncFromDb; scan LIVE_PORT_MIN..MAX; isPortFree; reserve
}
```

**Apply:** Persist reserved ports in Postgres `core.previews` (not SQLite Store). Map `projectId` → initiative_id for quota.

---

### `orch/src/preview.ts` (service, event-driven)

**Analog:** donor `src/live/supervisor.ts` — `startSweeper`

**TTL sweeper** (donor lines 49–75):
```typescript
startSweeper(onExpire, everyMs = 30_000) {
  this.sweepTimer = setInterval(() => void this.sweep(), everyMs);
}
// if new Date(inst.expiresAt).getTime() <= now → onExpire (best-effort)
```

**Apply:** Sweeper frees port + nginx backend; SoT expires_at in Postgres; default TTL from PipelineProfile `preview.ttl_hours: 24`.

---

### `llm/pricing/worker_prices.yaml` + writer (config/service, CRUD)

**Analog:** `llm/pricing/model_prices.yaml` + `llm/accounting/writer.py`

**YAML shape** (model_prices):
```yaml
currency: RUB
unit: per_1k_tokens
models:
  research-cheap:
    input_minor_per_1k: 50
    output_minor_per_1k: 150
```

**Provisional worker rates** (OWNER-PREP / RESEARCH):
```yaml
currency: RUB
provisional: true
classes:
  coding_default: { minor_per_minute: 50 }
  browser_default: { minor_per_minute: 80 }
  preview_default: { minor_per_hour: 20 }
```

**Best-effort writer** (writer lines 32–78):
```python
async def record_model_cost(session, *, initiative_id, task_id, model, usage, actor_id, ...):
    try:
        amount = amount_minor(table, model, usage)
        if amount is None:
            uprava_cost_skip_no_price_total += 1
            return None
        await create_cost_attribution(..., kind="model", amount_minor=amount, ...)
        return amount
    except Exception:
        uprava_cost_write_failed_total += 1
        logger.exception("cost attribution failed ...; model ok")
        return None
```

**Apply:** Add `record_worker_cost(..., kind="worker"|"infra", elapsed, class, meta.terminal_status)` — same swallow-errors contract (D-28 partial on orphan). `CostAttribution` already allows `kind IN ('model','worker','infra','tool')` in models.

---

### `storage/migrations/versions/0005_coding_jobs.py` (migration, CRUD)

**Analog:** `storage/migrations/versions/0004_runtime_gateway.py`

**Expand-only Alembic** (lines 1–48):
```python
revision: str = "0004_runtime_gateway"
down_revision: Union[str, None] = "0003_initiative_domain"

def upgrade() -> None:
    op.create_table(
        "gateway_idempotency",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        ...
        sa.CheckConstraint("status IN (...)", name="ck_..."),
        schema="core",
    )
```

**Apply:** `0005_coding_jobs` revises `0004`; tables `core.jobs`, `core.job_leases`, `core.previews`, `core.secret_references`; job status check constraint matching UI-SPEC enums.

---

### `apps/web/coding.html` + `js/coding.js` (component, request-response)

**Analog:** `apps/web/approvals.html` + `js/approvals.js` (+ `agents.js` master–detail)

**HTML shell** (approvals.html lines 1–16):
```html
<html lang="ru">
  <nav class="nav" data-i18n-aria-label="nav.ariaLabel">
    <a href="approvals.html" ... data-i18n="nav.approvals"></a>
    <!-- extend all pages with nav.coding → Задания -->
  </nav>
```

**JS i18n + gateway-only** (approvals.js lines 1–10; gateway.js 27–35):
```javascript
function t(key, vars) { return UpravaI18n.t(key, vars); }
async function gatewayExecute(tool_id, payload) {
  return UpravaAuth.apiFetch("/v1/gateway/execute", {
    method: "POST",
    body: JSON.stringify({
      tool_id: tool_id,
      payload: payload || {},
      idempotency_key: newIdempotencyKey(),
    }),
  });
}
```

**Deep-link pattern** (approvals.js lines 582–586):
```javascript
var params = new URLSearchParams(window.location.search);
return params.get("id"); // ?id={approval_id}
```

**tool-map extend** (tool-map.js):
```javascript
global.UpravaToolMap = {
  // existing...
  CODING_JOB_LIST: "coding.job.list",
  CODING_JOB_GET: "coding.job.get",
  PREVIEW_GET: "preview.get",
  PREVIEW_DESTROY: "preview.destroy",
};
```

**Apply:** Reuse `approvals.css` tokens; Destroy → `window.confirm` + `preview.destroy`; merge CTA → `/ui/approvals.html?id=`; zero literals in JS (UI-SPEC).

---

### `orchestration/langgraph/client_delivery.py` + runtime dispatch

**Analog:** `orchestration/langgraph/owner_directed.py` + `orchestration/runtime/service.py`

**Gateway-as-agent + task.transition only** (owner_directed lines 51–84):
```python
async def _gw(*, agent_id, tool_id, payload, settings, idempotency_key):
    async with factory() as session:
        return await gateway_as_task_agent(...)

async def _transition_task(...):
    return await _gw(tool_id="task.transition", payload={"task_id": ..., "target": target}, ...)
```

**Type gate today** (service lines 82–88) — **must extend**:
```python
if initiative_type != "OWNER_DIRECTED":
    raise AgentRuntimeError("unsupported", "... only OWNER_DIRECTED")
# Phase 5: allow CLIENT_DELIVERY; else unsupported 4xx
```

**Apply:** Coding node calls `coding.execute` via `_gw`; never UPDATE `tasks.status` from graph/worker. Mirror OWNER_DIRECTED coding nodes into `client_delivery.py`.

---

### Ansible hosts / roles (config, batch)

**Analog:** `infra/ansible/inventory/hosts.ini` + `roles/uprava_core/` + `common/` + `playbooks/site.yml`

**Inventory** (hosts.ini):
```ini
[uprava_core]
uprava-core ansible_host=vm210 ...
[uprava_data]
uprava-data ansible_host=vm211 ...
# Add: uprava_workers (212), uprava_staging (213), uprava_observe (214), uprava_git (215)
```

**common /etc/hosts** (common/tasks lines 17–23) — extend with new IPs:
```yaml
block: |
  {{ uprava_core_ip }} uprava-core
  {{ uprava_data_ip }} uprava-data
  # + workers/staging/observe/git
```

**Kill flags** (`group_vars/all/main.yml` lines 10–19; `core.env.j2`):
```yaml
uprava_disable_workers: "true"
uprava_enable_coding_workers: "false"
```

**site.yml play order** (extend per D-31):
```yaml
# prep → data → core → git → workers → staging → observe
```

**Apply:** New roles `uprava_git` (Omnibus), `uprava_workers` (WC+Podman), `uprava_staging` (nginx+orch), `uprava_observe` (Prom/Grafana scrape); nftables deny workers→data; secrets from `secrets/variant-a/secrets.yml` via `include_vars` (never commit plaintext).

---

### OPA coding tools (config, request-response)

**Analog:** `policies/opa/uprava/authz.rego` lines 32–68

```rego
gateway_domain_tools := {
	"runtime.start",
	"approval.approve",
	# ADD: coding.execute, coding.job.*, browser.execute,
	# preview.create|get|destroy, coding.merge.request|execute, coding.job.list
}
```

**Apply:** Keep in sync with `gateway_tools.seed.json` + registry (Phase 4 pitfall). Stage/action gates for merge via matrix rows / constraints (D-22).

## Shared Patterns

### Authentication / identity
**Source:** `apps/api/auth.py` (Owner/Agent Bearer); `domain/tools/executors/agent_credentials.py` (scoped tokens)
**Apply to:** Gateway coding tools (Owner/Agent); WC API (service token); job callbacks (job-scoped token); GitLab (ephemeral Project Access Token ≠ bot)
```python
# agent_credentials — one-time plaintext, hash at rest
plaintext = secrets.token_urlsafe(32)
row = AgentCredential(agent_id=agent_id, token_hash=hash_agent_token(plaintext), status="active")
```

### Error handling (Gateway executors)
**Source:** `domain/tools/executors/_errors.py` + `runtime.py` `_map_runtime_error`
**Apply to:** All coding/preview/merge executors
```python
def validation_error(tool_id, message) -> GatewayResult:
    return deny(tool_id, code="validation", message=message)
def not_found(tool_id, message) -> GatewayResult:
    return deny(tool_id, code="not_found", message=message)
```

### Idempotency + OPA pipeline
**Source:** `domain/tools/pipeline.py`
**Apply to:** All R2 coding/preview/merge writes — do not bypass Gateway

### Secret redaction
**Source:** `domain/tools/pipeline.py` `_SECRET_KEYS` (lines 40–52)
**Apply to:** Audit payloads for GitLab tokens / WC tokens (`*_token` already redacted)

### Cost best-effort
**Source:** `llm/accounting/writer.py`
**Apply to:** Terminal job/preview cost writes (`kind=worker|infra`); never block isolation on cost failure

### Owner UI transport
**Source:** `apps/web/js/gateway.js` + `tool-map.js` + `ru.json`
**Apply to:** `coding.html` / `coding.js` — Gateway only; Russian dictionary only

### Task.status ownership
**Source:** `orchestration/langgraph/owner_directed.py` (`task.transition` only)
**Apply to:** Workers, adapters, orch — never direct UPDATE `tasks.status`

## No Analog Found

| File | Role | Data Flow | Reason |
|------|------|-----------|--------|
| `workers/controller/podman_runtime.py` | service | transform | No Podman/container runtime code in-repo; implement from Podman CLI/API docs + sandbox profile YAML |
| `workers/adapters/openhands.py` | service | request-response | No OpenHands integration yet; only LiteLLM client pattern for LLM keys via Core |
| `workers/sandbox/profiles/*.yaml` | config | file-I/O | Spec §31 shape documented in RESEARCH; no existing profile YAML files |

Planner should use RESEARCH.md Code Examples + Tech Spec §30–32 for these three.

## Metadata

**Analog search scope:** `domain/tools/`, `orchestration/`, `llm/`, `apps/api/`, `apps/web/`, `storage/`, `policies/opa/`, `infra/ansible/`, `workers/`, `integrations/`, donor `/home/mvoevodskiy/JSProjects/mvOrchestration` (`pathGuard`, `allocator`, `supervisor`, `GitLabHost`)
**Files scanned:** ~60 in-repo + 4 donor modules
**Pattern extraction date:** 2026-09-24
