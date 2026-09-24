# Phase 6: Channels & shop intake (M5) - Research

**Researched:** 2026-09-24
**Domain:** Messenger channels (Telegram + VK) + Tool Gateway external writes + Owner Channels/CEO Chat UI
**Confidence:** HIGH

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions
- **D-01:** Общий слой `integrations/channels/` с Protocol (send / verify_webhook / parse_update) + тонкие adapters `telegram` и `vk` (не два независимых стека и не mega-if).
- **D-02:** Webhook HTTP в **Core FastAPI**: `/v1/webhooks/telegram`, `/v1/webhooks/vk` → verify → handler → Gateway tools; без отдельного `uprava-channels` сервиса.
- **D-19:** VK = **Callback API (webhook)** для Groups bot (паритет Telegram webhook + EDGE); не Long Poll как основной режим.
- **D-03:** Approval card уходит на **каждое новое PENDING** Approval (create/post-audit hook), не только R2 и не только ручной notify.
- **D-04:** Callback = **HMAC-signed opaque token** (approval_id + version + exp) в button data; verify на webhook; без голых predictable ids.
- **D-05:** При проигрыше race (optimistic lock): бот отвечает коротко «уже решено в другом канале» + deep-link на актуальную карточку; не silent drop и не retry-spam.
- **D-06:** Tool ids: **`telegram.send`** + **`vk.send`**; payload chat/peer + text + optional reply_markup.
- **D-07:** Вызов send: **Owner + Agent с capability** через Gateway/OPA; **peer allowlist** только Owner-configured (anti-exfil); Agent без raw token.
- **D-08:** Состояние шагов — **Postgres** `channel_dialog_sessions` (user, channel, step, draft JSON, ttl); не Redis-only и не in-memory.
- **D-09:** OWNER_DIRECTED steps: type → name/objective → optional budget → **confirm** → Gateway `initiative.create` (+ task при необходимости); без LLM-parse intake.
- **D-10:** CLIENT_DELIVERY steps: type → **client_source** (3 кнопки) → name/objective → optional economics → confirm; `autonomous_pipeline` недоступен.
- **D-11:** Daily brief — **два слота в сутки по умолчанию**; расписание **легко настраиваемое** (Settings/config: список times + timezone, без redeploy кода). Default suggested: e.g. 09:00 и 18:00 `Europe/Moscow` (точные defaults — усмотрение planner, важна конфигурируемость).
- **D-12:** Запуск brief — **scheduled tick / outbox job в Core** (idempotent `brief.daily` / slot key); не systemd timer и не внешний cron как SoT.
- **D-13:** Brief content: counts pending Approvals + open Tasks (top N titles); Alert: одна строка + deep-link. Не полный dump полей.
- **D-14:** Owner сообщения → **Gateway `runtime.start` / `runtime.resume`** на CEO/Owner agent path (выделенный Task или OWNER_DIRECTED с meta `ceo_chat=true`); **запрещён** прямой LiteLLM из UI в обход Gateway.
- **D-15:** История — **Postgres** (`ceo_chat_messages` или эквивалент, связанный с task_run); UI читает через Gateway list tool.
- **D-16:** Две страницы: `/ui/channels.html` + `/ui/ceo-chat.html`; nav + `ru.json`; **сначала короткий UI-SPEC** (паттерн Phase 5 D-36).
- **D-17:** Allowlist на «Каналы»: показать TG/VK ids, bind (deep-link/start payload), revoke; SoT Settings/DB — не только Ansible и не auto-bind первого писателя.
- **D-18:** Kill flags **`disable_telegram` / `disable_vk`** (+ существующий external-writes kill): webhook может принимать, send/Gateway deny.
- **D-20:** CI: MockTransport/fixtures TG+VK + signed callback tests; live messenger — opt-in LAN (`UPRAVA_MESSENGER_SMOKE=1`); не обязательный live bot в каждом PR.

### Claude's Discretion
- Точные имена таблиц Alembic / path package layout внутри `integrations/channels/` при сохранении D-01/D-08/D-15.
- Default clock times для двух brief-слотов (если Owner не задал) и формат Settings schema для multi-slot schedule.
- Выбор HMAC key material (из SOPS vs derived) при условии D-04 + SecretReference для bot tokens.
- Точная meta/`ceo_chat` wiring vs отдельный graph id — researcher; path обязан остаться Gateway/Runtime (D-14).
- OPA risk_class seed для `telegram.send` / `vk.send` (R1 vs R2) — в рамках CHAT-03 и peer allowlist.

### Deferred Ideas (OUT OF SCOPE)
- Avito / websites / marketplaces intake — backlog
- `autonomous_pipeline` / Phase 7 commercial loop
- Public non-Owner client bot
- Long Poll as primary VK transport (rejected for Phase 6)

None else — discussion stayed within phase scope.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| CHAT-01 | Telegram (then VK) for Owner approvals | Protocol adapters + approval cards + HMAC/mapped callbacks + Gateway `approval.approve`/`reject` + deep-link; VK parity closes backlog 999.1 |
| CHAT-02 | Shop-style intake OWNER_DIRECTED / CLIENT_DELIVERY through Gateway | Postgres wizard sessions + button steps → `initiative.create` / related tools; reject `autonomous_pipeline` |
| CHAT-03 | No Agent→messenger side effects bypassing Tool Gateway | Live `telegram.send`/`vk.send` only via Gateway; tokens Core-only; peer allowlist; OPA + kill flags |
</phase_requirements>

## Summary

Phase 6 turns the locked M5 surface into code on the existing Core FastAPI monolith: public EDGE webhooks (`/v1/webhooks/telegram|vk`), a shared `integrations/channels/` Protocol with thin Telegram/VK adapters over **httpx** (no aiogram/vk_api), Gateway tools `telegram.send`/`vk.send` promoted out of `_NOT_IMPLEMENTED_IDS`, Postgres session/allowlist/CEO history tables, and Owner UI pages already contracted in `06-UI-SPEC.md`. Approvals SoT, optimistic `version` lock, Gateway pipeline, outbox enqueue helpers, SOPS `secrets.yml`, and EDGE `https://uprava-dev.mp.aaa0.ru` → `:8000` already exist — the gaps are messenger adapters, notify hooks on Approval create/resolve, channel ACL, scheduled brief tick, and UI. [VERIFIED: codebase + CONTEXT/SPEC + EDGE health 200]

Critical constraint: Telegram `callback_data` is **1–64 UTF-8 bytes**. A naive HMAC over UUID+version+exp will not fit. Research recommends **opaque mapped tokens** (random ≤32 chars in button) with server-side row holding approval_id/version/exp + HMAC mint integrity — satisfies Tech Spec §47 (“opaque/signed **or** mapped server-side”) and D-04 intent without breaking Telegram limits. [CITED: core.telegram.org/bots/api InlineKeyboardButton.callback_data]

**Primary recommendation:** Plan Wave 0 schema+stubs → webhook+adapters+Gateway send → approval notify/callbacks → wizard+allowlist → brief tick → CEO Chat+Owner UI; **zero new PyPI deps**; MockTransport CI + `UPRAVA_MESSENGER_SMOKE=1` opt-in.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Webhook ingress verify/parse | API / Backend (Core FastAPI) | EDGE / CDN (TLS terminate only) | D-02; EDGE already reverse-proxies to core:8000 |
| Channel Protocol + HTTP adapters | API / Backend (`integrations/channels/`) | — | Trusted Core-only; Agent never holds tokens |
| Messenger send side effects | API / Backend (Tool Gateway) | OPA | CHAT-03; D-06/D-07 |
| Approval Approve/Reject SoT | API / Backend (`domain/approvals`) | Browser / Messenger (UX only) | Bootstrap §30; messenger not SoT |
| Shop wizard state | Database / Storage (`channel_dialog_sessions`) | API handler | D-08 |
| Initiative/Task create from wizard | API / Backend (Gateway tools) | — | CHAT-02; no direct DB from bot |
| Peer allowlist / brief schedule | Database / Storage + Gateway tools | Browser Owner UI | D-11/D-17; UI-SPEC Channels |
| Daily brief tick | API / Backend (Core scheduler + outbox) | — | D-12; not systemd SoT |
| CEO Chat history + send | API / Backend (Gateway Runtime) | Browser | D-14/D-15; no LiteLLM from UI |
| Kill switches | API / Backend (Settings + OPA) | Ops/Ansible | D-18; no kill UI this phase |

## Project Constraints (from .cursor/rules/)

| Directive | Implication for Phase 6 |
|-----------|-------------------------|
| Commit after each significant change (Owner-authorized; no ask-per-commit) | Planner/executor: atomic commits per plan task; use repo HEREDOC / `gsd-tools commit` style |
| Never commit secrets (`.env`, `secrets.yml`) | Bot tokens / HMAC / VK secrets only in gitignored `secrets/variant-a/secrets.yml` |
| Interaction language: Russian (`response_language: ru`) | Owner UI copy via `ru.json` only (UI-SPEC); RESEARCH planner notes may be EN; executor user-facing RU |

No `.cursor/skills/` or `.agents/skills/` in this repo — skip project skill overlays. [VERIFIED: glob]

## Standard Stack

### Core

| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| FastAPI | ≥0.115 (in-tree) | Webhook routes + existing Gateway | Already Core spine [VERIFIED: pyproject.toml] |
| httpx | **0.28.1** | Telegram Bot API + VK API HTTP | Phase 4/5 MockTransport pattern; no new bot SDK [VERIFIED: `.venv` + `pip index`] |
| SQLAlchemy async + Alembic | in-tree; head `0005_coding_jobs` | New channel tables migration `0006_*` | Existing schema path `storage/migrations/versions/` [VERIFIED: codebase] |
| stdlib `hmac` / `hashlib` / `secrets` | stdlib | Opaque callback mint/verify | No crypto hand-roll beyond HMAC [ASSUMED: stdlib stable] |
| OPA Rego + `gateway_tools.seed.json` | in-tree | Allow `telegram.send`/`vk.send` + channel.* | Same sync pattern as Phase 4/5 [VERIFIED: policies/opa] |
| Static Owner UI | in-tree | `channels.html` / `ceo-chat.html` | UI-SPEC locked; reuse `gateway.js` [VERIFIED: 06-UI-SPEC] |

### Supporting

| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| pytest + pytest-asyncio | ≥8.3 / in-tree 9.1.1 | Unit/integration | All CHAT reqs [VERIFIED: `.venv` pytest] |
| Redis + OutboxDispatcher | in-tree | Publish notify/brief events | Durability alongside in-process handlers [VERIFIED: storage/outbox] |
| Pydantic Settings | in-tree | `disable_telegram`/`disable_vk`, bot tokens, webhook secrets | Mirror existing kill flags [VERIFIED: apps/api/settings.py] |

### Alternatives Considered

| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| httpx raw Bot API | aiogram / python-telegram-bot | Heavier deps, polling bias; **reject** — CHAT CI uses MockTransport |
| httpx VK API | vk_api / vkbottle | Extra deps; Long Poll culture; **reject** — D-19 webhook |
| Mapped callback tokens | Full HMAC blob in `callback_data` | Exceeds Telegram **64-byte** limit [CITED: Telegram Bot API] |
| Separate `uprava-channels` service | In-process Core | Violates D-02 |
| Redis-only wizard FSM | Postgres sessions | Violates D-08 |
| systemd timer for brief | Core tick + outbox | Violates D-12 SoT |

**Installation:**

```bash
# No new packages — use existing httpx/FastAPI stack
# (Do NOT npm/pip install aiogram, vk_api, python-telegram-bot)
```

**Version verification:** `httpx==0.28.1` via `pip index versions httpx` and `.venv` import (2026-09-24). [VERIFIED: npm N/A — Python]

## Package Legitimacy Audit

> Phase installs **no** new external packages. Existing `httpx` already approved in Phase 4.

| Package | Registry | Age | Downloads | Source Repo | slopcheck | Disposition |
|---------|----------|-----|-----------|-------------|-----------|-------------|
| _(none new)_ | — | — | — | — | — | N/A |

**Packages removed due to slopcheck [SLOP] verdict:** none  
**Packages flagged as suspicious [SUS]:** none  

*slopcheck 0.6.1 available locally; not run against new installs because none recommended.*

## Architecture Patterns

### System Architecture Diagram

```text
Telegram / VK platforms
        │ HTTPS POST (EDGE)
        ▼
https://uprava-dev.mp.aaa0.ru
        │ nginx TLS → 192.168.33.210:8000
        ▼
┌── Core FastAPI ──────────────────────────────────────────┐
│  /v1/webhooks/telegram|vk  (public; no Owner Bearer)     │
│       verify_webhook → parse_update                      │
│       allowlist gate → ChannelHandler                    │
│            ├─ callback → mint/verify opaque token        │
│            │         → Gateway approval.approve|reject   │
│            ├─ wizard steps → Gateway initiative.create   │
│            └─ bind/start → allowlist upsert (Owner only) │
│                                                          │
│  Approval.create ──hook──► outbox channel.approval.notify│
│       └─► ChannelNotify → Gateway telegram.send|vk.send  │
│                                                          │
│  BriefTick (lifespan) → idempotent brief.daily:{day}:{i} │
│       └─► Gateway send short summary                     │
│                                                          │
│  POST /v1/gateway/execute ← Owner UI / Agent Runtime     │
│       OPA + peer allowlist + kill flags                  │
│       telegram.send / vk.send → integrations/channels/*  │
│         └─► secret from Settings/SOPS (never Agent)      │
└──────────────────────────────────────────────────────────┘
        │
        ▼
   Postgres: approvals, channel_*, ceo_chat_messages
```

### Recommended Project Structure

```text
integrations/channels/
├── __init__.py
├── protocol.py          # ChannelAdapter Protocol: send, verify_webhook, parse_update, answer_callback
├── types.py             # NormalizedUpdate, SendRequest, SendReceipt
├── telegram.py          # httpx → api.telegram.org
├── vk.py                # httpx → api.vk.ru (Callback API + messages.send)
└── fixtures.py          # CI MockTransport helpers

domain/channels/
├── service.py           # allowlist, sessions, notify, brief, callbacks
├── callbacks.py         # mint/verify opaque tokens (HMAC + mapped row)
├── wizard.py            # step machine OWNER_DIRECTED / CLIENT_DELIVERY
└── ceo_chat.py          # ensure_session + message persist

domain/tools/executors/
└── channels.py          # telegram.send, vk.send, channel.*, settings.brief.*, ceo_chat.*

apps/api/routes/
└── webhooks.py          # /v1/webhooks/telegram|vk

storage/migrations/versions/
└── 0006_channels_m5.py

apps/web/
├── channels.html + js/channels.js
└── ceo-chat.html + js/ceo-chat.js
```

Move/retire empty `integrations/telegram/` placeholder into `integrations/channels/telegram.py` (discretion layout; D-01 wins over empty stub dir). [VERIFIED: integrations/telegram empty]

### Pattern 1: ChannelAdapter Protocol (D-01)

**What:** Shared typing.Protocol; adapters only know HTTP shapes.  
**When to use:** All messenger I/O.  
**Example:**

```python
# Source: Tech Spec §57 IntegrationAdapter + CONTEXT D-01 (adapted)
from typing import Protocol, Any

class ChannelAdapter(Protocol):
    channel_id: str  # "telegram" | "vk"

    async def verify_webhook(self, headers: dict[str, str], body: bytes) -> bool: ...
    async def parse_update(self, body: dict[str, Any]) -> "NormalizedUpdate": ...
    async def send(self, req: "SendRequest", *, idempotency_key: str) -> "SendReceipt": ...
    async def answer_callback(self, callback_id: str, text: str | None = None) -> None: ...
```

### Pattern 2: Gateway-only send (CHAT-03 / D-06)

**What:** Promote tools from `_NOT_IMPLEMENTED_IDS`; executor resolves token via Settings; enforces peer allowlist before HTTP.  
**When to use:** Any outbound messenger message (cards, alerts, brief, wizard prompts).

```python
# Source: domain/tools/registry.py pattern (Phase 5 coding promotion)
# Remove "telegram.send" from _NOT_IMPLEMENTED_IDS; register live executor;
# Add "vk.send" as live R2 write — never Agent-visible token fields in result.
```

### Pattern 3: Opaque callback within 64 bytes (D-04)

**What:** Store mapping row; put short opaque id in button; HMAC binds mint.  
**When to use:** Approve/Reject inline buttons (Telegram + VK payload buttons).

```python
# Source: Telegram Bot API callback_data 1-64 bytes [CITED: core.telegram.org/bots/api]
# callback_data = f"a:{token_urlsafe_24}"  # ~26 chars
# DB: channel_callback_tokens(token_hash, approval_id, version, exp, action, hmac)
# Verify: lookup + compare_digest(hmac) + exp + then Gateway approval.* with version
```

### Pattern 4: Webhook → in-process Gateway (D-02)

**What:** After verify+allowlist, call `gateway_execute` with `GatewaySubject(type="owner", id="owner")` and fresh idempotency keys — same as trusted Core paths, **not** HTTP loopback.  
**When to use:** Approve/Reject, wizard confirm, bind completion.

### Pattern 5: Approval notify hook (D-03)

**What:** Today `create_action_request_with_approval` audits `approval.created` but **does not** enqueue messenger notify. [VERIFIED: domain/approvals/service.py]  
**When to use:** After every PENDING create — `enqueue_outbox(event_type="channel.approval.notify", …)` + best-effort in-process notify (fail soft; outbox retry via dispatch).

### Anti-Patterns to Avoid

- **aiogram/Long Poll in Core** — violates D-02/D-19 and CI mockability  
- **Raw approval UUID in callback_data** — fails §47 / forged-id tests  
- **Bot writing Initiative rows directly** — fails CHAT-02 acceptance  
- **LiteLLM from `ceo-chat.js`** — fails D-14 / UI-SPEC  
- **Auto-bind first writer** — fails D-17  
- **Putting bot token in Agent credential / job env** — fails Tech Spec §54–56  
- **Silent drop on ConflictError** — fails D-05  

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Bot framework FSM | Custom mega-if per channel | Protocol + thin adapters + Postgres sessions | D-01/D-08 |
| Approval race | Messenger-local status | Existing `conditional_resolve` + ConflictError | §46 already shipped [VERIFIED: domain/approvals] |
| Secret storage | Ciphertext in JSONB | SOPS `secrets.yml` + Settings env + URI refs | §54–56; Phase 5 pattern |
| HTTP to messengers | urllib ad-hoc | httpx + MockTransport | Phase 4/5 CI discipline |
| Owner UI design system | New CSS framework | `approvals.css` tokens + UI-SPEC | 06-UI-SPEC locked |
| Scheduled brief SoT | systemd/cron only | Core tick + outbox idempotency key | D-12 |
| CEO Chat transport | Direct model HTTP | `runtime.start`/`resume` | D-14 |

**Key insight:** Messenger is an **ingress/egress adapter**; Core Approval/Initiative/Gateway remain SoT. Hand-rolling a second truth in the bot is the failure mode Tech Spec §47 and CHAT-* exist to prevent.

## Common Pitfalls

### Pitfall 1: Telegram callback_data 64-byte overflow
**What goes wrong:** HMAC(uuid+version+exp) or JSON in button → Telegram `Button_data_invalid`; cards never work.  
**Why it happens:** D-04 wording looks like “put signed blob in button”.  
**How to avoid:** Mapped opaque token ≤64 bytes + server HMAC row (see Pattern 3).  
**Warning signs:** Integration test sendMessage 400; live bot buttons inert.

### Pitfall 2: VK confirmation vs event response shapes
**What goes wrong:** Returning JSON on `confirmation` or non-`ok` on events → VK disables server.  
**Why it happens:** Telegram always JSON; VK Callback expects **plain string** confirmation code and body `"ok"`. [CITED: dev.vk.com Callback API / community examples]  
**How to avoid:** Adapter `verify_webhook` + route branch: confirmation → Response(plain); else process → `"ok"`.  
**Warning signs:** VK admin “server not confirmed”.

### Pitfall 3: Notify hook missing on Approval create
**What goes wrong:** Cards only appear if someone manually calls send.  
**Why it happens:** Current create path has audit only, no outbox notify. [VERIFIED: create_action_request_with_approval]  
**How to avoid:** D-03 hook in create (+ resolve alerts for D-11).  
**Warning signs:** E2E “create Approval → no message”.

### Pitfall 4: Webhook authenticated as Owner Bearer
**What goes wrong:** Platforms cannot send Owner token → 401.  
**Why it happens:** Copy-paste `require_owner` from ops routes.  
**How to avoid:** Public routes; platform secret only (TG header `X-Telegram-Bot-Api-Secret-Token`; VK `secret` field). [CITED: core.telegram.org setWebhook secret_token]  
**Warning signs:** All webhook POSTs 401 in EDGE logs.

### Pitfall 5: Agent default caps include telegram.send
**What goes wrong:** Any Agent exfils to arbitrary chats if allowlist weak.  
**Why it happens:** Copying Owner capability list wholesale.  
**How to avoid:** Keep send **out** of `_AGENT_GATEWAY_CAPABILITIES` by default; grant only via explicit agent caps; **always** enforce Owner peer allowlist in executor (D-07).  
**Warning signs:** Agent can send without allowlist row.

### Pitfall 6: Wizard allows `autonomous_pipeline`
**What goes wrong:** Phase 7 scope leaks into Phase 6.  
**Why it happens:** `ClientSource` enum already includes it [VERIFIED: domain/initiatives/enums.py].  
**How to avoid:** Wizard UI omits button; handler rejects before Gateway; optional create-path guard when `meta.channel_intake=true`.  
**Warning signs:** Fixture E2E creates autonomous intake.

### Pitfall 7: Brief tick double-send
**What goes wrong:** Multiple Core replicas / dispatch spam Owner.  
**Why it happens:** No idempotency key on slot.  
**How to avoid:** Outbox/idempotency key `brief.daily:{YYYY-MM-DD}:{slot_index}`; Gateway write idempotency.  
**Warning signs:** Duplicate briefs same slot.

### Pitfall 8: OPA seed/registry drift
**What goes wrong:** Gateway deny / NOT_IMPLEMENTED after deploy.  
**Why it happens:** Phase 5 required force-recreate OPA after seed.  
**How to avoid:** Same change-set: registry + `authz.rego` `gateway_domain_tools` + `gateway_tools.seed.json` + capabilities.py; Ansible recreate opa.  
**Warning signs:** `telegram.send` still stub or OPA default-deny.

### Pitfall 9: Kill flag semantics inverted
**What goes wrong:** Kill blocks webhooks (lost updates) or send still works.  
**Why it happens:** Ambiguous D-18.  
**How to avoid:** Webhook **accepts** (2xx) but handler no-ops side effects when kill; Gateway send **deny**.  
**Warning signs:** Platform retries / send succeeds while kill on.

## Code Examples

### Telegram webhook secret verify

```python
# Source: https://core.telegram.org/bots/api#setwebhook
# Header: X-Telegram-Bot-Api-Secret-Token must equal configured secret_token
import secrets

def verify_telegram_secret(header_value: str | None, expected: str) -> bool:
    if not header_value or not expected:
        return False
    return secrets.compare_digest(header_value, expected)
```

### Telegram sendMessage (httpx)

```python
# Source: https://core.telegram.org/bots/api#sendmessage
async def telegram_send(client: httpx.AsyncClient, token: str, chat_id: int, text: str, reply_markup: dict | None):
    url = f"https://api.telegram.org/bot{token}/sendMessage"
    payload = {"chat_id": chat_id, "text": text, "disable_web_page_preview": True}
    if reply_markup:
        payload["reply_markup"] = reply_markup
    r = await client.post(url, json=payload, timeout=30.0)
    r.raise_for_status()
    return r.json()
```

### VK Callback confirmation + messages.send

```python
# Source: https://dev.vk.com/method/groups.getCallbackConfirmationCode
# confirmation → return plain confirmation string
# events → verify body["secret"]; return plain "ok"
# Source: https://dev.vk.com/method/messages.send — peer_id + random_id required
async def vk_send(client: httpx.AsyncClient, token: str, peer_id: int, text: str, random_id: int, keyboard: str | None):
    data = {
        "access_token": token,
        "v": "5.199",
        "peer_id": peer_id,
        "message": text,
        "random_id": random_id,
    }
    if keyboard:
        data["keyboard"] = keyboard
    r = await client.post("https://api.vk.ru/method/messages.send", data=data, timeout=30.0)
    r.raise_for_status()
    return r.json()
```

### Gateway subject for messenger-as-Owner

```python
# Source: domain/tools/identity.py + pipeline GatewayContext (in-process)
from domain.tools.identity import GatewaySubject
subject = GatewaySubject(type="owner", id="owner")
# Then gateway_execute(ctx, tool_id="approval.approve", payload={...}, idempotency_key=...)
```

## Discretion Recommendations (for planner)

| Topic | Recommendation | Confidence |
|-------|----------------|------------|
| Tables | `core.channel_peers`, `core.channel_dialog_sessions`, `core.channel_callback_tokens`, `core.channel_settings` (JSONB brief schedule), `core.ceo_chat_messages`; migration `0006_channels_m5` | HIGH |
| Package layout | `integrations/channels/{protocol,telegram,vk,fixtures}.py` + `domain/channels/*` | HIGH |
| Brief defaults | `["09:00","18:00"]` + `Europe/Moscow`; schema `{timezone: str, slots: ["HH:MM", …]}` max 4 slots (UI-SPEC) | HIGH |
| HMAC key | `channel_callback_hmac_key` in secrets.yml → Settings (like `gitlab_bot_token`); not derived from bot token | HIGH |
| Bot secrets + SecretReference | Long-lived tokens via Settings/env from SOPS; DB stores URI strings `secret_store://telegram/prod/bot_token` for status/audit **without** extending job-scoped `SecretReference` provider CHECK unless planner explicitly wants NULL `job_id` rows | MEDIUM |
| CEO Chat wiring | Singleton/reuse Task with `metadata.ceo_chat=true` on OWNER_DIRECTED; tool `ceo_chat.ensure_session` then `runtime.start`/`resume`; persist turns in `ceo_chat_messages` linked to `task_run_id` | HIGH |
| OPA risk | **`telegram.send` / `vk.send` = R2**; also list in `external_write_tools` OR dedicated kill via `disable_telegram`/`disable_vk` in PolicyService (prefer dedicated kills + external-writes kill) | HIGH |
| Channel UI tools | Exact ids from UI-SPEC: `channel.status.get`, `channel.allowlist.list|bind_link|revoke`, `settings.brief.get|update`, `ceo_chat.message.list` | HIGH |

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| Messenger as company SoT (SQLite orch) | Core Approval/Initiative SoT; bot parallel UX | Project constitution / Bootstrap §30 | Phase 6 must not invent messenger SoT |
| Long Poll bots | Webhook + EDGE HTTPS | CONTEXT D-19 | Simpler Core deploy |
| `telegram.send` NOT_IMPLEMENTED | Live Gateway tool | This phase | Closes CHAT-03 |
| Approvals Web-only | Web ∥ Telegram ∥ VK | This phase | Closes CHAT-01 + 999.1 |

**Deprecated/outdated:**
- Empty `integrations/telegram/` stub as home for logic — replace with `integrations/channels/`
- Treating VK as “later backlog 999.1” — absorbed here

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | stdlib HMAC sufficient; no cryptography package needed | Standard Stack | Low — add `cryptography` only if planner disagrees |
| A2 | Job-scoped `SecretReference` should not hold long-lived bot tokens; Settings+URI is enough for SPEC acceptance | Discretion — **RESOLVED in 06-02** | Low — verifier accepts Settings URI path |
| A3 | In-process lifespan asyncio tick is acceptable “Core scheduled tick” under D-12 | Architecture — **RESOLVED in 06-08** | Low — idempotent slot keys handle multi-replica |
| A4 | VK API host `api.vk.ru` + version `5.199` acceptable defaults | Code Examples | Low — pin from live VK docs at execute |
| A5 | Default Agent must **not** get `telegram.send`/`vk.send` in base caps | Pitfalls | High if wrong — exfil risk |

## Open Questions (RESOLVED)

1. **SecretReference literal rows for bot tokens?** — **RESOLVED** (plan **06-02**)
   - What we know: SPEC req 10 names `secret_store://…`; Phase 5 table is job mint-receipt with `provider IN ('gitlab_ce')`.
   - **Decision:** Settings + URI resolve only — `secret_store://telegram/prod/bot_token` / `secret_store://vk/prod/bot_token` map to Settings fields via `resolve_channel_secret_uri`; `channel_settings` stores URI strings for status/audit. **No** Alembic widen of job-scoped `SecretReference.provider` / nullable `job_id` for long-lived bot tokens (A2 locked).
   - Plan: **06-02** Task 2 (Settings kills + SOPS URI secrets contract).

2. **Brief tick trigger mechanism** — **RESOLVED** (plan **06-08**)
   - What we know: D-12 forbids systemd as SoT; outbox exists; `/ops/outbox/dispatch` Owner-auth exists.
   - **Decision:** Core lifespan asyncio tick is SoT; idempotency key `brief.daily:{YYYY-MM-DD}:{slot_index}` prevents multi-replica double-send. Optional Ansible curl to `/ops/outbox/dispatch` is **backup only**, not SoT (A3 locked).
   - Plan: **06-08** Task 2 (Idempotent Core brief tick).

3. **CEO agent / Task bootstrap identity** — **RESOLVED** (plan **06-09**)
   - What we know: `runtime.start` requires `task_id`; coding graphs exist for OWNER_DIRECTED.
   - **Decision:** Reuse existing Owner-directed CEO/default agent if present; else seed a documented system Agent. **Fail closed** with clear Gateway deny if agent missing (no silent 500 / no LiteLLM bypass).
   - Plan: **06-09** Tasks 1–2 (CEO session persistence + Gateway/Runtime send).

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Python 3.12+ | Core | ✓ | 3.13.7 | — |
| httpx (venv) | Adapters | ✓ | 0.28.1 | — |
| pytest | Validation | ✓ | 9.1.1 | — |
| Postgres/Redis (dev) | Sessions/outbox | ✓ (compose/dev defaults) | via Settings URLs | — |
| EDGE `uprava-dev.mp.aaa0.ru` | Webhook HTTPS | ✓ | `/health/live` → **200** | LAN :8000 for non-EDGE tests |
| Live Telegram/VK bots | Smoke | ✗ (opt-in) | — | MockTransport fixtures; `UPRAVA_MESSENGER_SMOKE=1` |
| aiogram / vk_api | — | N/A | — | **Do not install** |

**Missing dependencies with no fallback:**
- None for CI path (mocks sufficient).

**Missing dependencies with fallback:**
- Live messenger bots → MockTransport + optional LAN smoke.

## Validation Architecture

> `workflow.nyquist_validation` absent in `.planning/config.json` → treated as **enabled**.

### Test Framework

| Property | Value |
|----------|-------|
| Framework | pytest 9.1.1 + pytest-asyncio (asyncio_mode=auto) |
| Config file | `pyproject.toml` `[tool.pytest.ini_options]` |
| Quick run command | `pytest tests/unit/test_channel_callbacks.py tests/unit/test_channel_wizard.py -q` |
| Full suite command | `pytest tests/unit tests/integration -q -m "not lan"` |

### Phase Requirements → Test Map

| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| CHAT-01 | Approval card notify + Approve/Reject → SoT | integration | `pytest tests/integration/test_channels_approvals.py -q` | ❌ Wave 0 |
| CHAT-01/VK | VK fixture Approve/Reject parity | integration | `pytest tests/integration/test_channels_approvals.py -k vk -q` | ❌ Wave 0 |
| SPEC-3 | Forged/replayed/tampered callback denied | unit | `pytest tests/unit/test_channel_callbacks.py -q` | ❌ Wave 0 |
| SPEC-4 | Messenger Approve + Web Reject → one winner | integration | `pytest tests/integration/test_channels_race.py -q` | ❌ Wave 0 |
| CHAT-03 | `telegram.send`/`vk.send` via Gateway; no token in Agent | integration | `pytest tests/integration/test_gateway_channels.py -q` | ❌ Wave 0 |
| CHAT-02 | Wizard OWNER_DIRECTED both transports | integration | `pytest tests/integration/test_channel_wizard.py -k owner_directed -q` | ❌ Wave 0 |
| CHAT-02 | CLIENT_DELIVERY ×3 sources; autonomous rejected | integration | `pytest tests/integration/test_channel_wizard.py -k client_delivery -q` | ❌ Wave 0 |
| SPEC-8 | Webhook invalid signature → 4xx; valid → 2xx | integration | `pytest tests/integration/test_webhooks_channels.py -q` | ❌ Wave 0 |
| SPEC-9 | Non-allowlisted → no Gateway side effect | integration | `pytest tests/integration/test_channel_allowlist.py -q` | ❌ Wave 0 |
| SPEC-10 | No plaintext tokens in git; adapter uses Settings | unit + gitignore | `pytest tests/unit/test_channel_secrets.py -q` | ❌ Wave 0 |
| SPEC-11 | Alert on approve/deny; brief tick idempotent | integration | `pytest tests/integration/test_channel_brief.py -q` | ❌ Wave 0 |
| SPEC-12/13 | Channels + CEO Chat UI i18n + gateway-only | unit | `pytest tests/unit/test_i18n_dictionary.py -q` (extend keys) | ⚠️ extend existing |
| SPEC-14 | Web Approve still works without bot | integration | reuse `test_approvals_m1` / gateway approvals | ✅ existing |
| Live smoke | Optional real bot | lan/smoke | `UPRAVA_MESSENGER_SMOKE=1 pytest -m lan …` | ❌ Wave 0 marker |

### Sampling Rate

- **Per task commit:** quick unit command for touched module  
- **Per wave merge:** `pytest tests/unit tests/integration -q -m "not lan"`  
- **Phase gate:** Full suite green + CHAT-01/02/03 mapped tests green before `/gsd-verify-work`

### Wave 0 Gaps

- [ ] `tests/unit/test_channel_callbacks.py` — opaque token mint/verify/forge/replay  
- [ ] `tests/unit/test_channel_wizard.py` — step transitions + autonomous reject  
- [ ] `tests/unit/test_channel_secrets.py` — redaction + Settings resolve  
- [ ] `tests/integration/test_webhooks_channels.py` — TG header + VK confirmation/secret  
- [ ] `tests/integration/test_channels_approvals.py` — notify + approve/reject both adapters  
- [ ] `tests/integration/test_channels_race.py` — §46 conflict path  
- [ ] `tests/integration/test_gateway_channels.py` — send tools live + allowlist + kills  
- [ ] `tests/integration/test_channel_wizard.py` — Gateway initiative.create path  
- [ ] `tests/integration/test_channel_allowlist.py` — ACL  
- [ ] `tests/integration/test_channel_brief.py` — alerts + brief idempotency  
- [ ] `tests/integration/test_ceo_chat.py` — list/send via Gateway Runtime path  
- [ ] pytest marker `messenger_smoke` or reuse `lan` + env `UPRAVA_MESSENGER_SMOKE=1`  
- [ ] httpx.MockTransport fixtures for `api.telegram.org` and `api.vk.ru`  

## Security Domain

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | yes (Owner UI) | Existing Bearer `sessionStorage` / `require_owner` for ops; webhooks use platform secrets not Owner token |
| V3 Session Management | partial | Owner token gate unchanged; messenger sessions = allowlist + dialog TTL |
| V4 Access Control | yes | Peer allowlist; OPA; Agent caps exclude send by default; kill flags |
| V5 Input Validation | yes | Pydantic payloads; wizard enums; callback token verify; VK/TG parse fail-closed |
| V6 Cryptography | yes | HMAC-SHA256 + `secrets.compare_digest`; no custom ciphers |

### Known Threat Patterns for messenger + Gateway

| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Forged approval callback | Spoofing / Tampering | Opaque mapped token + HMAC + exp; audit deny |
| Replay callback | Replay | One-time consume or version check → ConflictError |
| Agent exfil via send | Information Disclosure | Peer allowlist; no raw token; caps + OPA R2 |
| Webhook spoofing | Spoofing | TG secret header; VK secret field; 4xx on fail |
| SSRF via adapter | Elevation | Fixed API hosts only (`api.telegram.org`, `api.vk.ru`); no user URLs |
| XSS in CEO Chat / cards | Tampering | `textContent` only (UI-SPEC); no HTML in messenger cards beyond platform markup |
| Race Approve/Reject | Tampering | Existing optimistic `version` lock (§46) |
| Secret leakage in audit/Gateway result | Information Disclosure | pipeline `_redact` + never return bot token in tool result |

## Sources

### Primary (HIGH confidence)

- Codebase: `domain/tools/registry.py`, `domain/approvals/service.py`, `apps/api/settings.py`, `policies/opa/uprava/authz.rego`, `storage/outbox/*`, `infra/edge/uprava-dev.conf`, `06-SPEC.md` / `06-CONTEXT.md` / `06-UI-SPEC.md`
- [CITED: https://core.telegram.org/bots/api] — setWebhook `secret_token`, `callback_data` 1–64 bytes, sendMessage, answerCallbackQuery
- [CITED: https://dev.vk.com/method/groups.getCallbackConfirmationCode] — confirmation string
- [CITED: https://dev.vk.com/method/messages.send] — peer_id / random_id
- [CITED: spec/Uprava_TECHNICAL_SPEC_v0.2.md] §46–47, §54–57, M5 DoD
- EDGE probe: `GET https://uprava-dev.mp.aaa0.ru/health/live` → 200 (2026-09-24)

### Secondary (MEDIUM confidence)

- VK Callback community examples (confirmation/`ok`/`secret` field shapes) — cross-checked with official method pages
- Phase 5 RESEARCH patterns (MockTransport, opt-in smoke, OPA seed sync)

### Tertiary (LOW confidence)

- Exact VK API `v=` pin (`5.199`) — re-check at execute against current VK docs

## Metadata

**Confidence breakdown:**
- Standard stack: **HIGH** — no new deps; httpx verified; UI-SPEC locked  
- Architecture: **HIGH** — CONTEXT decisions map cleanly onto existing Gateway/Approvals  
- Pitfalls: **HIGH** — 64-byte callback + VK confirmation + missing notify hook verified  

**Research date:** 2026-09-24  
**Valid until:** 2026-10-24 (re-check Telegram/VK API pins within 7 days of execute if delayed)

## Graphify

Graphify disabled in project config — no graph queries run. [VERIFIED: gsd-tools graphify status]
