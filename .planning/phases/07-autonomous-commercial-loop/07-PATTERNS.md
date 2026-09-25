# Phase 7: Autonomous commercial loop - Pattern Map

**Mapped:** 2026-09-25
**Files analyzed:** 32 (create + modify clusters)
**Analogs found:** 31 / 32

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match Quality |
|-------------------|------|-----------|----------------|---------------|
| `orchestration/langgraph/commercial/orchestrator.py` | service (LangGraph) | event-driven / request-response | `orchestration/langgraph/owner_directed.py` | exact |
| `orchestration/langgraph/commercial/research.py` | service (subgraph) | request-response | `orchestration/langgraph/owner_directed.py` (`model_node` + `_gw`) | role-match |
| `orchestration/langgraph/commercial/debate.py` | service (subgraph) | request-response | `orchestration/langgraph/owner_directed.py` (role prompts via LLM) | role-match |
| `orchestration/langgraph/commercial/sales.py` | service (subgraph) | request-response | `orchestration/langgraph/owner_directed.py` (`_gw` → channel tools) | role-match |
| `orchestration/langgraph/commercial/delivery_gate.py` | utility / gate | request-response | coding kill in `domain/tools/executors/coding.py` | role-match |
| `orchestration/runtime/service.py` | service | event-driven | (self) `_SUPPORTED_INITIATIVE_TYPES` + dispatch | exact |
| `orchestration/langgraph/client_delivery.py` | service | request-response | (self) thin reuse of `run_owner_directed` | exact |
| `integrations/payments/tbank.py` | service (HTTP adapter) | request-response | `integrations/channels/telegram.py` | exact |
| `integrations/channels/protocol.py` | utility (Protocol) | request-response | (self) `ChannelAdapter` — extend | exact |
| `integrations/channels/avito.py` | service (HTTP adapter) | request-response | `integrations/channels/telegram.py` | exact |
| `integrations/channels/web.py` | service (HTTP adapter) | request-response | `integrations/channels/telegram.py` | exact |
| `integrations/channels/marketplace.py` | service (HTTP adapter) | request-response | `integrations/channels/telegram.py` | exact |
| `integrations/channels/social.py` | service (HTTP adapter) | request-response | `integrations/channels/telegram.py` | exact |
| `domain/payments/` (service + models) | service / model | CRUD + event-driven | `domain/initiatives/service.py` (cost create) + ledger SoT | role-match |
| `domain/proposals/` (service + models) | service / model | CRUD + event-driven | `domain/approvals/service.py` | exact |
| `domain/economics/` (ratio + stop_loss) | service | batch + event-driven | `commercial_ai_cost_aggregate` + `domain/channels/brief.py` | exact |
| `domain/initiatives/service.py` | service | CRUD | (self) Project 1:1 + aggregate | exact |
| `domain/initiatives/seed_profiles.py` | config | transform | (self) `SEED_PIPELINE_PROFILES` | exact |
| `domain/tools/executors/payments.py` (new) | controller (Gateway) | request-response | `domain/tools/executors/channels.py` | exact |
| `domain/tools/executors/sales.py` or extend channels | controller (Gateway) | request-response | `domain/tools/executors/channels.py` | exact |
| `domain/tools/executors/proposals.py` (new) | controller (Gateway) | request-response | `domain/tools/executors/approvals_policies.py` | exact |
| `domain/tools/executors/domain_initiatives.py` | controller | request-response | (self) `economics.commercial_ai_cost.get` | exact |
| `domain/tools/registry.py` | config | transform | (self) `_LIVE_EXECUTORS` promotion | exact |
| `apps/api/routes/webhooks.py` | route | request-response | (self) `/telegram` `/vk` — add `/payments/{psp}` | exact |
| `apps/api/main.py` | config / lifecycle | event-driven | (self) brief tick lifespan | exact |
| `apps/api/settings.py` | config | — | (self) kill flags | exact |
| `governance/policy_service.py` + `protected_actions/registry.py` | middleware / authz | request-response | (self) `kill_flags` + `FINANCIAL_TOOLS` / `EXTERNAL_WRITE_TOOLS` | exact |
| `policies/opa/uprava/authz.rego` + `gateway_tools.seed.json` | config | request-response | (self) `killed` + tool seed | exact |
| `domain/secrets/store.py` | utility | file-I/O / config | (self) `CHANNEL_SECRET_URIS` / `load_gitlab_bot_token` | exact |
| `storage/migrations/versions/0007_commercial_loop.py` | migration | CRUD | `storage/migrations/versions/0006_channels_m5.py` | exact |
| `apps/web/finance.html` + `js/finance.js` | component / UI | request-response | `apps/web/initiatives.html` + `js/initiatives.js` (metrics) / `channels.html` shell | exact |
| `apps/web/js/tool-map.js` + `i18n/ru.json` + nav | config / UI | request-response | Phase 6 nav/i18n extend | exact |
| Unit/integration commercial/payment tests | test | request-response | `tests/unit/test_commercial_aggregate.py` + `tests/integration/test_gateway_channels.py` | exact |
| T-Bank Notification Token verify | utility | transform | — | **none** (SHA-256 Notification Token; see RESEARCH) |

## Pattern Assignments

### `orchestration/langgraph/commercial/orchestrator.py` (+ research/debate/sales) (service, event-driven)

**Analog:** `orchestration/langgraph/owner_directed.py`

**Imports + Gateway-as-agent helper** (lines 1–73):
```python
from langgraph.graph import END, START, StateGraph
from langgraph.types import Command, interrupt

from orchestration.runtime.service import gateway_as_task_agent

async def _gw(
    *,
    agent_id: uuid.UUID,
    tool_id: str,
    payload: dict[str, Any],
    settings: Settings,
    idempotency_key: str,
) -> Any:
    factory = get_session_factory()
    async with factory() as session:
        return await gateway_as_task_agent(
            session=session,
            agent_id=agent_id,
            tool_id=tool_id,
            payload=payload,
            settings=settings,
            idempotency_key=idempotency_key,
        )
```

**Approval interrupt before side effect** (lines 137–190, 292–308):
```python
        if status == "approval_required":
            return {
                "section22_awaiting": True,
                "section22_approval_id": str(getattr(result, "approval_id", "")),
                "last_gateway_status": status,
            }
        # ...
        approved = interrupt(
            {
                "approval_id": state.get("section22_approval_id"),
                "tool_id": state.get("section22_tool_id"),
            }
        )
        if not approved:
            return {"status": TaskStatus.FAILED.value, "error": "approval rejected"}
```

**Thin DELIVERY reuse analog** — `orchestration/langgraph/client_delivery.py` lines 23–54:
```python
async def run_client_delivery(...) -> dict[str, Any]:
    return await run_owner_directed(
        task_id=task_id,
        # ... same kwargs
        enable_coding=enable_coding,
    )
```

**Runtime unlock analog** — `orchestration/runtime/service.py` lines 65–91, 380–394:
```python
_SUPPORTED_INITIATIVE_TYPES = frozenset({"OWNER_DIRECTED", "CLIENT_DELIVERY"})
# Phase 7: add AUTONOMOUS_COMMERCIAL, OWNER_SPONSORED_COMMERCIAL

            if initiative_type == "CLIENT_DELIVERY":
                from orchestration.langgraph.client_delivery import run_client_delivery
                result = await run_client_delivery(**run_kwargs)
            else:
                from orchestration.langgraph.owner_directed import run_owner_directed
                result = await run_owner_directed(**run_kwargs)
# Phase 7: branch commercial → run_commercial_orchestrator(..., skip_opportunity=...)
```

**Copy for Phase 7:**
- One compiled orchestrator `StateGraph`; nodes call `_gw` only (never Task SoT writes).
- CEO Proposal / investment / scale: Gateway tool → `approval_required` → `interrupt` → apply after resume (Pitfall 6).
- DELIVERY node: create/start child `CLIENT_DELIVERY` Task then reuse `run_client_delivery` (D-01/D-24).
- `skip_opportunity` flag for `OWNER_SPONSORED_COMMERCIAL` (D-02) — same graph, different entry edge.
- Research: **three** separate TaskRuns via Gateway/runtime — not one LiteLLM multi-persona call (D-05).

---

### `domain/initiatives/service.py` — Project 1:1 + `commercial_ai_cost_aggregate` (service, CRUD / transform)

**Analog:** (self)

**Auto-create linked Project** (lines 114–125) — extend for commercial types (D-04):
```python
    linked_project: Project | None = None
    if itype == InitiativeType.CLIENT_DELIVERY.value:
        linked_project = Project(
            name=initiative.name,
            initiative_id=initiative.id,
            acceptance_status="none",
            order_value_minor=None,
            rework_cost_minor=None,
            acceptance_at=None,
        )
        session.add(linked_project)
        await session.flush()
# Phase 7: also AUTONOMOUS_COMMERCIAL + OWNER_SPONSORED_COMMERCIAL (payment SoT on Project)
```

**Aggregate placeholder to extend** (lines 523–562) — D-19:
```python
async def commercial_ai_cost_aggregate(session: AsyncSession) -> dict[str, Any]:
    # ... existing by_kind / by_initiative_type via COMMERCIAL_TYPES ...
    total_minor = sum(by_kind.values())
    return {
        "currency": "RUB",
        "total_minor": total_minor,
        "by_kind": by_kind,
        "by_initiative_type": by_initiative_type,
        "ratio": None,  # → numeric + revenue_minor + threshold_bps + breach
    }
```

**Gateway executor passthrough** — `domain/tools/executors/domain_initiatives.py` lines 258–272:
```python
async def execute_economics_commercial_ai_cost_get(
    ctx: Any, payload: dict[str, Any]
) -> GatewayResult:
    tool_id = "economics.commercial_ai_cost.get"
    data = await commercial_ai_cost_aggregate(ctx.session)
    return ok(tool_id, {
        "currency": data["currency"],
        "total_minor": data["total_minor"],
        "by_kind": data["by_kind"],
        "by_initiative_type": data["by_initiative_type"],
        "ratio": None,  # return full §15.1 bag from aggregate — never recompute in JS
    })
```

**Copy for Phase 7:** Evolve aggregate **in-place**; executor forwards new fields; Finance UI never divides costs/revenue client-side (D-19/D-27).

---

### `domain/initiatives/seed_profiles.py` (config, transform)

**Analog:** (self) lines 14–115

```python
SEED_PIPELINE_PROFILES: dict[str, dict[str, Any]] = {
    "OWNER_DIRECTED": {"name": "Owner Directed", "config": _OWNER_DIRECTED_CONFIG},
    "CLIENT_DELIVERY": {"name": "Client Delivery", "config": _CLIENT_DELIVERY_CONFIG},
}

async def seed_profiles(session: AsyncSession) -> list[PipelineProfile]:
    """Insert missing PipelineProfile rows by code; do not overwrite existing config."""
    # ... select by code; skip if exists; insert JSONB config with stages[]
```

**Copy for Phase 7:** Add `AUTONOMOUS_COMMERCIAL` + `OWNER_SPONSORED_COMMERCIAL` entries with §15-style JSONB + `stages[]` (D-03); insert-missing-only (never overwrite Owner-edited configs).

---

### `integrations/payments/tbank.py` + §16 channel adapters (service/adapter, request-response)

**Analog:** `integrations/channels/telegram.py`

**Injectable httpx + from_settings** (lines 26–77):
```python
class TelegramAdapter:
    channel_id: str = "telegram"

    def __init__(
        self,
        *,
        bot_token: str,
        webhook_secret: str = "",
        timeout: float = 30.0,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        self._client = client
        # ...

    @classmethod
    def from_settings(cls, settings: Any, **kwargs: Any) -> TelegramAdapter:
        token = kwargs.pop("bot_token", None)
        if token is None:
            token = getattr(settings, "telegram_bot_token", None) or ""
        return cls(bot_token=str(token), ...)

    async def _request(...) -> httpx.Response:
        if self._client is not None:
            return await self._client.request(**kwargs)
        async with httpx.AsyncClient(timeout=self._timeout) as client:
            return await client.request(**kwargs)
```

**Protocol extend** — `integrations/channels/protocol.py` lines 10–26:
```python
class ChannelAdapter(Protocol):
    channel_id: str
    async def verify_webhook(self, headers: dict[str, str], body: bytes) -> bool: ...
    async def parse_update(self, body: dict[str, Any]) -> NormalizedUpdate: ...
    async def send(self, req: SendRequest, *, idempotency_key: str) -> SendReceipt: ...
    async def answer_callback(self, callback_id: str, text: str | None = None) -> None: ...
```

**Copy for Phase 7:**
- T-Bank client: same injectable `httpx.AsyncClient` + `from_settings` + SecretReference/Settings tokens; amount convert `minor/100` **only** at PSP boundary.
- Avito/web/marketplace/social: implement real `send()` HTTP; webhook methods may no-op / raise `UnsupportedWebhook` if `supports_inbound=False` (RESEARCH Pitfall 6).
- Test overrides: `set_tbank_client_override` / `set_avito_client_override` mirroring `set_telegram_client_override` in `channels.py` lines 27–36.

---

### `domain/tools/executors/payments.py` + sales tools (Gateway executor, request-response)

**Analog:** `domain/tools/executors/channels.py`

**Kill before side effect** (lines 49–80):
```python
def _telegram_disabled(ctx: Any, tool_id: str) -> GatewayResult | None:
    settings = ctx.settings
    if getattr(settings, "disable_telegram", True):
        return deny(tool_id, code="telegram.disabled", message="telegram disabled by kill switch")
    if getattr(settings, "disable_all_external_writes", True):
        return deny(tool_id, code="external_writes.disabled", message="...")
    return None
```

**Executor dict export** (lines 460–471):
```python
CHANNELS_EXECUTORS: dict[str, Any] = {
    "telegram.send": execute_telegram_send,
    "vk.send": execute_vk_send,
    # ...
}
```

**Registry merge** — `domain/tools/registry.py` lines 29–39:
```python
_LIVE_EXECUTORS: dict[str, Executor] = {
    **DOMAIN_INITIATIVE_EXECUTORS,
    # ...
    **CHANNELS_EXECUTORS,
    # Phase 7: **PAYMENT_EXECUTORS, **SALES_EXECUTORS / **PROPOSAL_EXECUTORS
}
```

**Idempotency** — Gateway pipeline already requires `idempotency_key`; payment tools must pass it through + map to T-Bank `paymentLinkId` (D-32). See `domain/tools/idempotency.py` UNIQUE key race handling.

**Copy for Phase 7:**
- Tools: `payment.create_invoice`, `payment.confirm`, `payment.ledger.refund` (D-09) — **not** mega `payment.execute`.
- Sales: `avito.send`, `web.publish`, `marketplace.send`, `social.send` (D-14).
- `_payments_disabled` checks **`disable_payments`** (new; D-12) — distinct from `disable_financial_actions`.
- Never return PSP/channel tokens in `ok(...)` result.
- Refund over authority → Approval path (mirror §22 / coding merge Approval), not silent PSP call.

---

### `apps/api/routes/webhooks.py` — `/payments/{psp}` (route, request-response)

**Analog:** (self) Telegram/VK webhooks lines 33–65

```python
router = APIRouter(prefix="/v1/webhooks", tags=["webhooks"])

@router.post("/telegram")
async def webhook_telegram(...):
    body = await request.body()
    adapter = TelegramAdapter.from_settings(settings)
    ok = await adapter.verify_webhook(_headers_dict(request), body)
    if not ok:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="...")
    # parse → domain handle → commit → 200
```

**Copy for Phase 7:**
- Add `POST /v1/webhooks/payments/{psp}` — **no** Owner Bearer (D-11 / channels D-02).
- Verify T-Bank JWS (SHA-256 Notification Token — no in-tree analog; use RESEARCH Code Examples).
- On success: idempotent ledger confirm + Project payment status; duplicate PSP id → 200 (Pitfall 3).
- Prefer in-process domain/`gateway_execute` as Owner/system subject — not Agent holding T-Bank token.

---

### `domain/proposals/` + CEO/stop-loss Approvals (service, CRUD + event-driven)

**Analog:** `domain/approvals/service.py` lines 42–100

```python
async def create_action_request_with_approval(
    session: AsyncSession,
    *,
    action_type: str,
    actor_id: str,
    resource: dict[str, Any] | None = None,
    # ...
) -> tuple[Any, Approval]:
    ar = await approvals_repo.create_action_request(...)
    approval = await approvals_repo.create_approval(...)
    await write_audit(session, event_type="approval.created", ...)
    # Phase 6: enqueue channel.approval.notify after PENDING
```

**ConflictError** (lines 23–24, used by resolve):
```python
class ConflictError(Exception):
    """Optimistic-lock / already-decided conflict — routes map to HTTP 409."""
```

**Copy for Phase 7:**
- Proposal entity (scale|pivot|close|pause) is domain SoT; **execute** always goes through Approval create + Owner resolve.
- CEO proposal payload = structured JSON + immutable hash in Approval `resource`/`constraints` (D-07) — not markdown-only.
- Messenger notify via existing outbox `channel.approval.notify` (no new card SoT).

---

### `domain/economics/` stop-loss tick (service, event-driven)

**Analog:** `domain/channels/brief.py` lines 295–326 + `apps/api/main.py` lifespan 117–141

```python
async def brief_tick_loop(*, poll_seconds: int = BRIEF_TICK_POLL_SECONDS) -> None:
    factory = get_session_factory()
    while True:
        try:
            async with factory() as session:
                await tick_due_brief_slots(session, settings=settings)
                await session.commit()
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.warning("brief tick loop soft-fail (continuing)", exc_info=True)
        await asyncio.sleep(poll_seconds)

async def start_brief_tick_task() -> asyncio.Task[None] | None:
    task = asyncio.create_task(brief_tick_loop(), name="brief-tick")
    return task
```

```python
# apps/api/main.py lifespan
        brief_task = await start_brief_tick_task()
    try:
        yield
    finally:
        if brief_task is not None:
            brief_task.cancel()
```

**Copy for Phase 7:**
- `start_stop_loss_tick_task()` beside brief in lifespan (D-20).
- Also call `evaluate_commercial_stop_loss(session)` after cost attribution writes and payment confirm.
- On breach: flip Settings/DB hard-block, create Proposal pause/close, enqueue Approval — not alert-only (D-21).

---

### OPA / kills / secrets (config / middleware)

**Analog:** `governance/policy_service.py` lines 29–62 + `protected_actions/registry.py` 28–61 + `authz.rego` 134–168

```python
def kill_flags_from_settings(settings: Settings) -> dict[str, bool]:
    return {
        "disable_all_external_writes": settings.disable_all_external_writes,
        "disable_financial_actions": settings.disable_financial_actions,
        "disable_outbound_network": settings.disable_outbound_network,
        "disable_telegram": settings.disable_telegram,
        "disable_vk": settings.disable_vk,
        # Phase 7: "disable_payments": settings.disable_payments,
    }

def hard_kill_applies(settings: Settings, action_type: str) -> bool:
    if settings.disable_financial_actions and action_type in FINANCIAL_TOOLS:
        return True
    # Phase 7: if settings.disable_payments and action_type in PAYMENT_TOOLS: return True
    # Phase 7: add avito.send / web.publish / marketplace.send / social.send to EXTERNAL_WRITE_TOOLS
```

```rego
killed if {
	input.kill_flags.disable_financial_actions == true
	financial_tools[input.action.tool]
}

killed if {
	input.kill_flags.disable_telegram == true
	input.action.tool == "telegram.send"
}
# Phase 7: dedicated killed for disable_payments + payment.* tool ids
```

**Secrets** — `domain/secrets/store.py` lines 12–50:
```python
CHANNEL_SECRET_URIS: dict[str, str] = {
    "telegram": "secret_store://telegram/prod/bot_token",
    "vk": "secret_store://vk/prod/bot_token",
}
def resolve_channel_secret_uri(uri: str, settings: Any) -> str:
    # fail closed on unknown URI
```

**Copy for Phase 7:**
- New Settings: `disable_payments`, `commercial_ai_cost_ratio_threshold_bps=2500`, `payment_refund_authority_minor=100000`, T-Bank SecretReference attrs.
- Sync Core hard_kill + Rego `killed` + seed JSON + `FINANCIAL_TOOLS`/`PAYMENT_TOOLS`/`EXTERNAL_WRITE_TOOLS` in **same** change-set.
- Extend secret URI map for T-Bank token / channel publish API keys; Core-only resolution.

---

### `storage/migrations/versions/0007_commercial_loop.py` (migration, CRUD)

**Analog:** `storage/migrations/versions/0006_channels_m5.py` (header/pattern from Phase 6 PATTERNS)

```python
revision: str = "0006_channels_m5"
down_revision: Union[str, None] = "0005_coding_jobs"

def upgrade() -> None:
    op.create_table(..., schema="core")
```

**Copy for Phase 7:** `revision = "0007_commercial_loop"`, `down_revision = "0006_channels_m5"`; tables for payment invoices/ledger, proposals, settings keys; unique `(psp, psp_payment_id)`; money columns `*_minor` int.

---

### `apps/web/finance.html` + `js/finance.js` (component, request-response)

**Analog:** `apps/web/js/initiatives.js` `callGw` + `apps/web/channels.html` / `coding.html` shell

**callGw + i18n** (`initiatives.js` lines 23–25, 230+):
```javascript
  function t(key, vars) {
    return UpravaI18n.t(key, vars);
  }
  async function callGw(toolKey, payload, onReload) {
    // UpravaGateway.gatewayExecute + parseGatewayResponse
    // unauthorized → token gate; deny / approval_required → banner
  }
```

**tool-map** — `apps/web/js/tool-map.js` lines 7–20 (extend):
```javascript
  global.UpravaToolMap = {
    // ...
    PIPELINE_PROFILE_LIST: "pipeline_profile.list",
    // Phase 7: ECONOMICS_COMMERCIAL_GET, PROPOSAL_LIST, PROPOSAL_GET, ...
  };
```

**Copy for Phase 7:**
- Clone channels/coding page bootstrap: `approvals.css`, nav, token-gate, error-banner, `data-i18n` only (D-25).
- Finance reads **only** `gatewayExecute` for `economics.*` / `proposal.*` (D-26).
- Metrics: display `0` when null/empty — never `n/a` or fake demos (D-27); Ratio/threshold/`breach` from server.
- Deep-link Approvals: `/ui/approvals.html?id=` pattern from `approvals.js`.
- Keep wizard reject of `autonomous_pipeline` — `domain/channels/wizard.py` line 76 (`PROMPT_BAD_SOURCE`); system path creates child only via Gateway (D-23).

---

### Tests (test, request-response)

**Analogs:**
- Aggregate: `tests/unit/test_commercial_aggregate.py`
- Gateway kills/adapters: `tests/integration/test_gateway_channels.py` + MockTransport overrides
- Hard kill: `tests/unit/test_hard_kill.py`
- Opt-in smoke: `UPRAVA_MESSENGER_SMOKE=1` → mirror `UPRAVA_PAYMENTS_SMOKE=1` (D-30)

**Copy for Phase 7:** MockTransport fixtures for `securepay.tinkoff.ru` + `api.avito.ru`; mark live with `lan` + env gate; never charge in default CI.

---

## Shared Patterns

### Gateway-only side effects
**Source:** `orchestration/langgraph/owner_directed.py` `_gw` + `domain/tools/pipeline.py` `gateway_execute`  
**Apply to:** commercial orchestrator nodes, payment confirm, sales sends, proposal execute  
All mutating commercial effects go through Gateway + OPA; SecretReference/Settings resolve on Core only.

### Authentication / subject
**Source:** `domain/tools/identity.py` + webhook pattern  
**Apply to:** payment webhooks, Finance UI, system child CLIENT_DELIVERY create  
- Webhooks: platform/JWS verify only — never `require_owner`.  
- Owner UI: Bearer via `resolve_gateway_subject`.  
- Trusted Core/system path: `GatewaySubject(type="owner", id="owner")` for confirm/notify.

### Kill switches (defense in depth)
**Source:** executor `_telegram_disabled` + `hard_kill_applies` + Rego `killed`  
**Apply to:** `payment.*`, new §16 tools, outbound commercial path  
Add `disable_payments` as **separate** flag from `disable_financial_actions` (D-12 / Pitfall 4). Put new tool ids in `EXTERNAL_WRITE_TOOLS` so `disable_outbound_network` / `disable_all_external_writes` still bite (Pitfall 5).

### Error handling
**Source:** `domain/tools/executors/_errors.py` `map_exc` + Approvals `ConflictError`  
**Apply to:** payment/proposal executors, webhook confirm races  
Map domain conflicts → Gateway `conflict`; webhook duplicates → HTTP 200 + no double ledger.

### Idempotency
**Source:** `domain/tools/idempotency.py` + channels send `idempotency_key`  
**Apply to:** `payment.create_invoice`, `payment.confirm`, refund, sales sends (D-32)  
Gateway UNIQUE key **and** PSP external id unique — both required.

### Outbox / notify
**Source:** `storage/outbox/service.py` + approval create notify  
**Apply to:** CEO proposal, stop-loss pause/close, scale Approvals  
`enqueue_outbox(...);` + existing messenger card path; soft-fail never rolls back Approval.

### Owner UI transport
**Source:** `apps/web/js/gateway.js` + initiatives/channels `callGw`  
**Apply to:** `finance.js`  
Only `gatewayExecute`; new UUID idempotency per call; `t()` only; numeric zeros for empty metrics.

### MockTransport CI
**Source:** `channels.py` client overrides + Phase 6 gateway tests  
**Apply to:** T-Bank + Avito/web/marketplace/social  
`UPRAVA_PAYMENTS_SMOKE=1` for live money UAT only.

## No Analog Found

| File / concern | Role | Data Flow | Reason |
|----------------|------|-----------|--------|
| T-Bank webhook Token verify (PyJWT + JWKS + `aud`/`client_id`) | utility | transform | No Token verifier in-tree; implement from RESEARCH + developer.tbank.ru Notification docs |

Planner should use RESEARCH.md T-Bank verify snippet for that branch only; webhook **routing** still follows `apps/api/routes/webhooks.py`.

## Metadata

**Analog search scope:** `orchestration/langgraph/`, `orchestration/runtime/`, `integrations/channels/`, `domain/initiatives/`, `domain/approvals/`, `domain/channels/`, `domain/tools/`, `domain/secrets/`, `apps/api/`, `apps/web/`, `governance/`, `policies/opa/`, `storage/migrations/`, `tests/`  
**Files scanned:** ~40 primary + grep hits  
**Pattern extraction date:** 2026-09-25  
**Strong analogs used (≤5 families):** (1) `owner_directed` LangGraph + `_gw`/interrupt, (2) channels httpx adapters + Gateway executors/kills, (3) `commercial_ai_cost_aggregate` + economics executor, (4) Approvals create/notify + brief lifespan tick, (5) Owner UI gateway.js / initiatives metrics + OPA kill_flags/secrets
