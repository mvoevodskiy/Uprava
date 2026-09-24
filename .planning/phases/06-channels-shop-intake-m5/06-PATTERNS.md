# Phase 6: Channels & shop intake (M5) - Pattern Map

**Mapped:** 2026-09-24
**Files analyzed:** 28 (create + modify clusters)
**Analogs found:** 27 / 28

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match Quality |
|-------------------|------|-----------|----------------|---------------|
| `integrations/channels/protocol.py` | utility (Protocol) | request-response | `workers/adapters/protocol.py` | exact |
| `integrations/channels/types.py` | model / DTO | transform | `workers/adapters/protocol.py` (`CodingHandle`) | role-match |
| `integrations/channels/telegram.py` | service (HTTP adapter) | request-response | `integrations/adapters/gitlab_ce.py` | exact |
| `integrations/channels/vk.py` | service (HTTP adapter) | request-response | `integrations/adapters/gitlab_ce.py` | exact |
| `integrations/channels/fixtures.py` | utility / test helper | request-response | `tests/integration/test_coding_merge.py` MockTransport | exact |
| `domain/channels/service.py` | service | CRUD + event-driven | `domain/approvals/service.py` | role-match |
| `domain/channels/callbacks.py` | utility / crypto | transform | `apps/api/routes/workers_callbacks.py` (`mint_job_token` / hash) | role-match |
| `domain/channels/wizard.py` | service (FSM) | request-response | `domain/initiatives/service.py` + `domain/tools/executors/domain_initiatives.py` | role-match |
| `domain/channels/ceo_chat.py` | service | CRUD | `domain/tools/executors/runtime.py` | role-match |
| `domain/tools/executors/channels.py` | controller (Gateway executor) | request-response | `domain/tools/executors/coding.py` | exact |
| `apps/api/routes/webhooks.py` | route / controller | request-response | `apps/api/routes/workers_callbacks.py` | exact |
| `storage/migrations/versions/0006_channels_m5.py` | migration | CRUD | `storage/migrations/versions/0005_coding_jobs.py` | exact |
| `apps/web/channels.html` + `js/channels.js` | component / UI | request-response | `apps/web/coding.html` + `js/coding.js` | exact |
| `apps/web/ceo-chat.html` + `js/ceo-chat.js` | component / UI | request-response | `apps/web/coding.html` + `js/coding.js` | exact |
| `domain/tools/registry.py` | config | transform | (self) Phase 5 coding promotion | exact |
| `domain/approvals/service.py` | service | event-driven | (self) + `enqueue_outbox` in `_transition_task` | exact |
| `apps/api/settings.py` | config | — | (self) kill flags + `gitlab_bot_token` | exact |
| `apps/api/main.py` | config / lifecycle | event-driven | (self) `lifespan` soft-fail startups | exact |
| `governance/policy_service.py` + `capabilities.py` | middleware / authz | request-response | (self) kill + `_AGENT_GATEWAY_CAPABILITIES` | exact |
| `policies/opa/uprava/authz.rego` + `gateway_tools.seed.json` | config | request-response | (self) `gateway_domain_tools` sync | exact |
| `domain/secrets/store.py` | utility | file-I/O / config | (self) `load_gitlab_bot_token` | exact |
| `apps/web/js/tool-map.js` + `i18n/ru.json` + nav HTML | config / UI | request-response | Phase 5 coding nav/i18n extend | exact |
| `storage/outbox/*` consumers for notify/brief | service | event-driven / pub-sub | `storage/outbox/service.py` + `dispatcher.py` | exact |
| Unit/integration channel tests | test | request-response | `tests/integration/test_gateway_coding.py` / `test_coding_merge.py` | exact |
| Opaque callback unit tests | test | transform | `tests/unit/test_hard_kill.py` + workers token hash | role-match |
| Live messenger smoke (`UPRAVA_MESSENGER_SMOKE=1`) | test | request-response | Phase 5 LAN/opt-in coding smoke pattern | role-match |
| Plain-text VK confirmation response shape | route | request-response | — | **none** (VK-specific; see RESEARCH) |

## Pattern Assignments

### `integrations/channels/protocol.py` (utility, request-response)

**Analog:** `workers/adapters/protocol.py`

**Imports + Protocol pattern** (lines 1–45):
```python
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Protocol


class CodingRuntime(Protocol):
    """Adapter interface behind Worker Controller (start / cancel / collect_artifacts)."""

    async def start(self, job: dict[str, Any]) -> CodingHandle: ...

    async def cancel(self, job_id: str) -> None: ...

    async def collect_artifacts(self, job_id: str) -> list[ArtifactRef]: ...
```

**Copy for Phase 6:** Same `typing.Protocol` + dataclass DTOs in `types.py`; methods `verify_webhook` / `parse_update` / `send` / `answer_callback` per RESEARCH Pattern 1. Do not invent a second mega-if dispatcher.

---

### `integrations/channels/telegram.py` + `vk.py` (service/adapter, request-response)

**Analog:** `integrations/adapters/gitlab_ce.py`

**Imports + injectable httpx client** (lines 1–76):
```python
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

import httpx


class GitLabCeClient:
    def __init__(
        self,
        base_url: str | None = None,
        *,
        bot_token: str | None = None,
        timeout: float = 10.0,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        self.base_url = (base_url or DEFAULT_GITLAB_BASE_URL).rstrip("/")
        self.bot_token = (bot_token or "").strip() or None
        self._timeout = timeout
        self._client = client

    @classmethod
    def from_settings(cls, settings: Any, **kwargs: Any) -> GitLabCeClient:
        url = getattr(settings, "gitlab_base_url", None) or DEFAULT_GITLAB_BASE_URL
        token = kwargs.pop("bot_token", None)
        if token is None:
            token = getattr(settings, "gitlab_bot_token", None) or None
        return cls(base_url=str(url), bot_token=token, **kwargs)
```

**Core `_request` / MockTransport-ready** (lines 77–108):
```python
    async def _request(...) -> httpx.Response:
        # ...
        if self._client is not None:
            return await self._client.request(**kwargs)
        async with httpx.AsyncClient(timeout=self._timeout) as client:
            return await client.request(**kwargs)
```

**Copy for Phase 6:**
- Fixed hosts only (`api.telegram.org`, `api.vk.ru`) — mirror SSRF discipline of `external_read.py` allowlist.
- Token from Settings/SOPS via `from_settings` — never Agent payload.
- Constructor accepts injected `httpx.AsyncClient` for CI MockTransport.
- Custom `*Error` with optional `status_code` like `GitLabCeError`.

---

### `integrations/channels/fixtures.py` + gateway send tests (test, request-response)

**Analog:** `tests/integration/test_coding_merge.py` (MockTransport + override)

**Core pattern** (lines 191–229):
```python
    mock = _MockGitLabMerge()
    gl_http = httpx.AsyncClient(
        transport=httpx.MockTransport(mock.handler), base_url="http://gitlab.test"
    )
    gl_client = GitLabCeClient(
        base_url="http://gitlab.test", bot_token=mock.bot_token, client=gl_http
    )
    # ...
    coding_mod.set_gitlab_client_override(gl_client)
    try:
        # gateway_execute(...)
        assert mock.merge_calls == 1
    finally:
        coding_mod.set_gitlab_client_override(None)
        await gl_http.aclose()
```

**Copy for Phase 6:** `set_telegram_client_override` / `set_vk_client_override` on `domain/tools/executors/channels.py` exactly like `set_gitlab_client_override` in `coding.py` lines 60–63, 81–86.

---

### `domain/tools/executors/channels.py` (Gateway executor, request-response)

**Analog:** `domain/tools/executors/coding.py`

**Kill-switch before side effect** (lines 96–106):
```python
def _coding_disabled(ctx: Any, tool_id: str) -> GatewayResult | None:
    settings = ctx.settings
    if not getattr(settings, "enable_coding_workers", False) or getattr(
        settings, "disable_workers", True
    ):
        return deny(
            tool_id,
            code="coding.disabled",
            message="coding workers disabled by kill switch",
        )
    return None
```

**Executor registry export** (lines 947–958):
```python
CODING_EXECUTORS: dict[str, Any] = {
    "coding.execute": execute_coding_execute,
    # ...
}
```

**Peer allowlist deny (secondary analog):** `domain/tools/executors/external_read.py` lines 56–63:
```python
    if host not in allowed:
        return deny(
            tool_id,
            code="host_not_allowlisted",
            message=f"host {host!r} is not in external_read_allowlist",
        )
```

**Copy for Phase 6:**
- `CHANNEL_EXECUTORS` dict with `telegram.send`, `vk.send`, `channel.*`, `settings.brief.*`, `ceo_chat.*`.
- `_telegram_disabled` / `_vk_disabled` mirroring `_coding_disabled` (D-18: Gateway deny; webhook still 2xx).
- Peer allowlist check **before** HTTP, same deny shape as `host_not_allowlisted`.
- Never return bot token in `ok(...)` result (mirror coding/GitLab: Core-only secrets).

**Registry promotion analog** — `domain/tools/registry.py` lines 93–98, 27–37:
```python
_NOT_IMPLEMENTED_IDS: tuple[str, ...] = (
    "telegram.send",
    "git.write",
)
_LIVE_EXECUTORS: dict[str, Executor] = {
    **CODING_EXECUTORS,
    # add **CHANNEL_EXECUTORS
}
```
Remove `telegram.send` from `_NOT_IMPLEMENTED_IDS`; add live entries to `_DOMAIN_WRITES` / `_DOMAIN_READS` + OPA seed in same change-set.

---

### `apps/api/routes/webhooks.py` (route, request-response)

**Analog:** `apps/api/routes/workers_callbacks.py`

**Public-ish route without Owner Bearer; opaque token verify** (lines 34–80, 83–89):
```python
router = APIRouter(prefix="/v1/workers", tags=["workers-callbacks"])
_bearer = HTTPBearer(auto_error=False)

def mint_job_token() -> str:
    """Opaque job-scoped callback token (return once; store hash only)."""
    return secrets.token_urlsafe(32)

async def _require_job_token(...) -> Job:
    # ...
    if not secrets.compare_digest(provided, expected):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "invalid job token")
```

**Mount pattern** — `apps/api/main.py` lines 130–137:
```python
    app.include_router(gateway_router)
    app.include_router(workers_callbacks_router)
```

**Copy for Phase 6:**
- `APIRouter(prefix="/v1/webhooks")` — **no** `require_owner` / `resolve_gateway_subject`.
- Telegram: compare `X-Telegram-Bot-Api-Secret-Token` with `secrets.compare_digest`.
- VK: branch confirmation → plain string Response; events → verify `secret` → process → `"ok"`.
- After verify+allowlist: in-process `gateway_execute` (not HTTP loopback).

**In-process Gateway call analog** — `domain/tools/pipeline.py` + `identity.py`:
```python
# domain/tools/identity.py lines 32–37, 51–52
@dataclass(frozen=True, slots=True)
class GatewaySubject:
    type: SubjectType
    id: str
# trusted Core path:
subject = GatewaySubject(type="owner", id="owner")

# domain/tools/pipeline.py lines 174–180
async def gateway_execute(
    ctx: GatewayContext,
    *,
    tool_id: str,
    payload: dict[str, Any] | None,
    idempotency_key: str,
) -> GatewayResult:
```

---

### `domain/channels/callbacks.py` (utility, transform)

**Analog:** `apps/api/routes/workers_callbacks.py` mint/hash + `secrets.compare_digest`

**Opaque mint / hash-at-rest** (lines 34–40, 74–79):
```python
def hash_job_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()

def mint_job_token() -> str:
    return secrets.token_urlsafe(32)
# verify:
if not secrets.compare_digest(provided, expected):
    raise HTTPException(...)
```

**Copy for Phase 6:** Store `token_hash` (+ HMAC mint integrity) in `channel_callback_tokens`; put short opaque id in Telegram `callback_data` (≤64 bytes). Do **not** put full HMAC(uuid+version+exp) in the button.

---

### `domain/channels/service.py` + approval notify hook (service, event-driven)

**Analog:** `domain/approvals/service.py` create + outbox enqueue

**Create audits but currently no messenger notify** (lines 90–105):
```python
    await write_audit(
        session,
        event_type="approval.created",
        # ...
    )
    await session.flush()
    return ar, approval
```

**Outbox enqueue pattern** (lines 134–139, 300–307):
```python
    await enqueue_outbox(
        session,
        event_type="approval.expired",
        payload={"approval_id": str(approval.id)},
        actor_type="system",
    )
    # ...
    await enqueue_outbox(
        session,
        event_type="task.transitioned",
        payload={"task_id": str(task.id), "from": current.value, "to": target.value},
        correlation_id=task.correlation_id,
        actor_type="owner",
        actor_id=actor_id,
    )
```

**Enqueue helper** — `storage/outbox/service.py` lines 13–33:
```python
async def enqueue_outbox(
    session: AsyncSession,
    *,
    event_type: str,
    payload: dict[str, Any],
    ...
) -> OutboxEvent:
```

**Race / ConflictError SoT** (lines 20–21, 171–179):
```python
class ConflictError(Exception):
    """Optimistic-lock / already-decided conflict — routes map to HTTP 409."""

    updated = await approvals_repo.conditional_resolve(...)
    if updated is None:
        raise ConflictError("approval version conflict or already decided")
```

**Copy for Phase 6:**
- After PENDING create: `enqueue_outbox(event_type="channel.approval.notify", …)` + best-effort in-process notify (fail soft).
- On resolve: alert event similarly.
- Messenger Approve/Reject → Gateway `approval.approve`/`reject`; on `ConflictError` → short bot reply + deep-link (D-05), map via `map_exc` → `conflict`.

**Conflict → Gateway conflict** — `domain/tools/executors/_errors.py` lines 46–55 + `approvals_policies.py` lines 92–109.

---

### `domain/channels/wizard.py` (service FSM, request-response)

**Analog:** `domain/tools/executors/domain_initiatives.py` + Initiative create SoT

**Gateway wrap, no direct bot DB entity write for Initiative** (pattern from lines 85–91 create path — use `initiative.create` tool):
```python
async def execute_initiative_list(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "initiative.list"
    # ...
    return ok(tool_id, {"items": items})
```

**Session persistence analog:** Postgres JSONB `meta` columns from `0005_coding_jobs.py` jobs.meta (lines 52–57).

**Copy for Phase 6:** Wizard steps mutate `channel_dialog_sessions` only; confirm calls in-process `gateway_execute(..., tool_id="initiative.create", ...)`. Reject `autonomous_pipeline` before Gateway (enum exists in `domain/initiatives/enums.py`).

---

### `domain/channels/ceo_chat.py` + runtime tools (service, CRUD / request-response)

**Analog:** `domain/tools/executors/runtime.py`

**runtime.start / resume with metadata passthrough** (lines 30–48, 68–75):
```python
async def execute_runtime_start(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "runtime.start"
    task_id, err = require_uuid(tool_id, payload.get("task_id"), field="task_id")
    # ...
    handle = await _service().start_run(
        RunRequest(
            task_id=task_id,
            enable_external_read=enable_er,
            actor_id=str(ctx.subject.id),
            metadata={
                k: v
                for k, v in payload.items()
                if k not in {"task_id", "enable_external_read"}
            },
        )
    )
```

**Copy for Phase 6:** CEO Chat send → `runtime.start`/`resume` with `ceo_chat=true` in metadata; persist turns in `ceo_chat_messages`; list via new `ceo_chat.message.list` executor. UI must never call LiteLLM.

---

### `storage/migrations/versions/0006_channels_m5.py` (migration, CRUD)

**Analog:** `storage/migrations/versions/0005_coding_jobs.py`

**Header + schema=core tables** (lines 1–68):
```python
revision: str = "0005_coding_jobs"
down_revision: Union[str, None] = "0004_runtime_gateway"

def upgrade() -> None:
    op.create_table(
        "jobs",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        # ...
        sa.Column(
            "meta",
            postgresql.JSONB(),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
        schema="core",
    )
```

**Copy for Phase 6:** `revision = "0006_channels_m5"`, `down_revision = "0005_coding_jobs"`; tables `channel_peers`, `channel_dialog_sessions`, `channel_callback_tokens`, `channel_settings`, `ceo_chat_messages` in `schema="core"` with CheckConstraints / indexes like jobs.

---

### `apps/web/channels.html` / `ceo-chat.html` + JS (component, request-response)

**Analog:** `apps/web/coding.html` + `apps/web/js/coding.js`

**HTML shell** (`coding.html` lines 1–42):
```html
<html lang="ru">
  <head>
    <link rel="stylesheet" href="css/approvals.css" />
  </head>
  <body data-page="coding">
    <main class="page">
      <nav class="nav" data-i18n-aria-label="nav.ariaLabel">
        <!-- seven links: add Каналы + CEO Chat -->
      </nav>
      <h1 class="page-title" data-i18n="coding.title"></h1>
      <section id="token-gate" class="token-gate surface" hidden>...</section>
      <div id="app-main" hidden>
        <div id="error-banner" class="error-banner" hidden></div>
        <div id="status-toast" class="status-toast" aria-live="polite"></div>
```

**gatewayExecute-only + i18n** (`coding.js` lines 13–15, 101–122):
```javascript
  function t(key, vars) {
    return UpravaI18n.t(key, vars);
  }

  async function callGw(toolKey, payload) {
    var map = UpravaToolMap;
    var toolId = map[toolKey] || toolKey;
    var res = await UpravaGateway.gatewayExecute(toolId, payload || {});
    var parsed = await UpravaGateway.parseGatewayResponse(res);
    if (parsed.status === "unauthorized") {
      showTokenGate(t("common.error401"));
      return { ok: false, unauthorized: true };
    }
    // showGatewayBanner on deny / approval_required
  }
```

**Deep-link target for messenger cards** — `apps/web/js/approvals.js` lines 580–597:
```javascript
  function deepLinkId() {
    var params = new URLSearchParams(window.location.search);
    return params.get("id");
  }
  // openDetail(id) → /ui/approvals.html?id=…
```

**tool-map extend** — `apps/web/js/tool-map.js` lines 7–35: add `CHANNEL_*`, `SETTINGS_BRIEF_*`, `CEO_CHAT_*`, `RUNTIME_*`.

**i18n extend** — `apps/web/i18n/ru.json` lines 2–8: add `nav.channels`, `nav.ceoChat`, `channels.*`, `ceoChat.*` per UI-SPEC (zero literals in JS/HTML).

**Copy for Phase 6:** Clone coding page bootstrap; Channels = stacked status/allowlist/brief sections; CEO Chat = history list + composer; destructive revoke via `window.confirm` + dictionary key; `textContent` only for chat bodies.

---

### Settings / kills / secrets (config)

**Analog:** `apps/api/settings.py` lines 27–54 + `domain/secrets/store.py`

```python
    disable_all_external_writes: bool = True
    # ...
    gitlab_bot_token: str = ""
```

```python
def load_gitlab_bot_token(settings: Any | None = None) -> str:
    if settings is not None:
        value = getattr(settings, "gitlab_bot_token", None)
        if value is not None and str(value).strip():
            return str(value).strip()
    return (os.environ.get("GITLAB_BOT_TOKEN") or "").strip()
```

**Kill mirror into OPA** — `governance/policy_service.py` lines 29–38:
```python
def kill_flags_from_settings(settings: Settings) -> dict[str, bool]:
    return {
        "disable_all_external_writes": settings.disable_all_external_writes,
        # ...
    }
```

**Agent caps exclusion** — `governance/permissions/capabilities.py` lines 74–90: keep `telegram.send` / `vk.send` **out** of `_AGENT_GATEWAY_CAPABILITIES` by default (A5).

**Copy for Phase 6:** Add `disable_telegram`, `disable_vk`, bot tokens, webhook secrets, `channel_callback_hmac_key`; extend `kill_flags_from_settings`; executor-level deny like `_coding_disabled`; sync `authz.rego` `gateway_domain_tools` + seed JSON.

---

### Brief tick / lifespan (event-driven)

**Analog:** `apps/api/main.py` lifespan soft-fail startups (lines 93–124)

```python
async def _startup_idempotency_retention() -> None:
    try:
        # ...
    except Exception:
        logger.warning("... (continuing)", exc_info=True)

@asynccontextmanager
async def lifespan(_app: FastAPI):
    await _startup_seed_and_sync_opa()
    # ...
    try:
        yield
    finally:
        await teardown_checkpointer()
```

**Ops backup dispatch (not SoT)** — `apps/api/routes/api.py` lines 143–157 (`/ops/outbox/dispatch`, Owner-auth).

**Copy for Phase 6:** Lifespan asyncio tick that enqueues/idempotent-keys `brief.daily:{date}:{slot}`; use Gateway send; optional Ansible curl to `/ops/...` is backup only (D-12).

---

## Shared Patterns

### Authentication / subject
**Source:** `domain/tools/identity.py`  
**Apply to:** Webhook→Gateway side effects; Owner UI Gateway calls  
```python
GatewaySubject(type="owner", id="owner")  # trusted Core / messenger-as-Owner
# Owner UI: Bearer via resolve_gateway_subject — never body-supplied subject
```
Webhooks: platform secret only — never copy `require_owner`.

### Error handling
**Source:** `domain/tools/executors/_errors.py` + `approvals_policies.py`  
**Apply to:** approval callbacks, wizard confirm, channel executors  
```python
except (ApprovalNotFoundError, ApprovalExpiredError, ConflictError, Exception) as exc:
    mapped = map_exc(tool_id, exc)
```
Messenger race (D-05): map ConflictError → user-facing short message + `/ui/approvals.html?id=`.

### Outbox / notify
**Source:** `storage/outbox/service.py`  
**Apply to:** approval create notify, resolve alerts, brief.daily  
```python
await enqueue_outbox(session, event_type="channel.approval.notify", payload={...})
```

### Secrets
**Source:** `domain/secrets/store.py` + Settings  
**Apply to:** telegram/vk bot tokens, HMAC key  
Load on Core only; adapters `from_settings`; never Agent env / Gateway result.

### OPA / registry sync
**Source:** `domain/tools/registry.py` + `policies/opa/uprava/authz.rego` `gateway_domain_tools` + `gateway_tools.seed.json`  
**Apply to:** every new tool id (`telegram.send`, `vk.send`, `channel.*`, …)  
Same change-set as Phase 5 coding promotion; force-recreate OPA after seed.

### Owner UI transport
**Source:** `apps/web/js/gateway.js` + `coding.js` `callGw`  
**Apply to:** channels.js, ceo-chat.js  
Only `gatewayExecute`; new UUID `idempotency_key` per call; `t()` only; `textContent` for user data.

### MockTransport CI
**Source:** `coding.py` client overrides + `test_coding_merge.py`  
**Apply to:** TG/VK adapters and gateway channel tests  
`UPRAVA_MESSENGER_SMOKE=1` opt-in for live bots (D-20).

## No Analog Found

| File / concern | Role | Data Flow | Reason |
|----------------|------|-----------|--------|
| VK Callback confirmation plain-string HTTP response | route | request-response | Existing FastAPI routes always return JSON; RESEARCH specifies plain confirmation / `"ok"` — implement per VK docs, not by copying JSON route bodies |

Planner should use RESEARCH.md «VK Callback confirmation» for that branch only; all other webhook structure still follows `workers_callbacks.py`.

## Metadata

**Analog search scope:** `integrations/`, `domain/tools/`, `domain/approvals/`, `domain/secrets/`, `apps/api/`, `apps/web/`, `storage/`, `governance/`, `policies/opa/`, `workers/adapters/`, `tests/integration/`, `tests/unit/`  
**Files scanned:** ~45 primary + grep hits  
**Pattern extraction date:** 2026-09-24  
**Strong analogs used (≤5 families):** (1) GitLabCeClient httpx, (2) coding Gateway executors + registry, (3) workers_callbacks + opaque tokens, (4) approvals service + outbox + ConflictError, (5) coding/approvals Owner UI + gateway.js
