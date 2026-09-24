# Phase 6: Channels & shop intake (M5) - Context

**Gathered:** 2026-09-24
**Status:** Ready for planning

<domain>
## Phase Boundary

Telegram **и** VK (паритет): approval cards → Core Approval SoT, shop wizard для `OWNER_DIRECTED` / `CLIENT_DELIVERY` через Tool Gateway, alerts + configurable multi-slot daily brief, Owner UI «Каналы» + «CEO Chat». Messenger side effects только через Gateway; webhook на EDGE `https://uprava-dev.mp.aaa0.ru`. Bot параллелен Web UI, не заменяет его.

</domain>

<spec_lock>
## Requirements (locked via SPEC.md)

**14 requirements are locked.** See `06-SPEC.md` for full requirements, boundaries, and acceptance criteria.

Downstream agents MUST read `06-SPEC.md` before planning or implementing. Requirements are not duplicated here.

**In scope (from SPEC.md):**
- Telegram + VK: approvals, shop wizard (OWNER_DIRECTED + CLIENT_DELIVERY), alerts, daily brief
- Gateway tools: `telegram.send` + VK-эквивалент live; CHAT-03 enforce
- Webhook ingress через EDGE `uprava-dev.mp.aaa0.ru`
- Opaque/signed callbacks; optimistic locking race
- Owner allowlist; SOPS + SecretReference для bot credentials
- Owner UI: «Каналы» + «CEO Chat»
- Закрытие backlog 999.1 (VK parity)

**Out of scope (from SPEC.md):**
- Avito / сайты / биржи / прочие каналы — отдельный backlog
- Phase 7 autonomous commercial loop и `client_source=autonomous_pipeline` intake — Phase 7
- Публичный клиентский бот (не-Owner) — не Owner trust boundary
- Замена или удаление Owner Approvals Web UI — бот параллелен
- `git.write` и прочие non-messenger NOT_IMPLEMENTED — не эта фаза
- Полный Tech Spec §110 E2E self-mod / M6 — вне Phase 6

</spec_lock>

<decisions>
## Implementation Decisions

### Channel adapters & ingress
- **D-01:** Общий слой `integrations/channels/` с Protocol (send / verify_webhook / parse_update) + тонкие adapters `telegram` и `vk` (не два независимых стека и не mega-if).
- **D-02:** Webhook HTTP в **Core FastAPI**: `/v1/webhooks/telegram`, `/v1/webhooks/vk` → verify → handler → Gateway tools; без отдельного `uprava-channels` сервиса.
- **D-19:** VK = **Callback API (webhook)** для Groups bot (паритет Telegram webhook + EDGE); не Long Poll как основной режим.

### Approval cards & callbacks
- **D-03:** Approval card уходит на **каждое новое PENDING** Approval (create/post-audit hook), не только R2 и не только ручной notify.
- **D-04:** Callback = **HMAC-signed opaque token** (approval_id + version + exp) в button data; verify на webhook; без голых predictable ids.
- **D-05:** При проигрыше race (optimistic lock): бот отвечает коротко «уже решено в другом канале» + deep-link на актуальную карточку; не silent drop и не retry-spam.

### Gateway messenger tools
- **D-06:** Tool ids: **`telegram.send`** + **`vk.send`**; payload chat/peer + text + optional reply_markup.
- **D-07:** Вызов send: **Owner + Agent с capability** через Gateway/OPA; **peer allowlist** только Owner-configured (anti-exfil); Agent без raw token.

### Shop wizard
- **D-08:** Состояние шагов — **Postgres** `channel_dialog_sessions` (user, channel, step, draft JSON, ttl); не Redis-only и не in-memory.
- **D-09:** OWNER_DIRECTED steps: type → name/objective → optional budget → **confirm** → Gateway `initiative.create` (+ task при необходимости); без LLM-parse intake.
- **D-10:** CLIENT_DELIVERY steps: type → **client_source** (3 кнопки) → name/objective → optional economics → confirm; `autonomous_pipeline` недоступен.

### Brief & alerts
- **D-11:** Daily brief — **два слота в сутки по умолчанию**; расписание **легко настраиваемое** (Settings/config: список times + timezone, без redeploy кода). Default suggested: e.g. 09:00 и 18:00 `Europe/Moscow` (точные defaults — усмотрение planner, важна конфигурируемость).
- **D-12:** Запуск brief — **scheduled tick / outbox job в Core** (idempotent `brief.daily` / slot key); не systemd timer и не внешний cron как SoT.
- **D-13:** Brief content: counts pending Approvals + open Tasks (top N titles); Alert: одна строка + deep-link. Не полный dump полей.

### CEO Chat
- **D-14:** Owner сообщения → **Gateway `runtime.start` / `runtime.resume`** на CEO/Owner agent path (выделенный Task или OWNER_DIRECTED с meta `ceo_chat=true`); **запрещён** прямой LiteLLM из UI в обход Gateway.
- **D-15:** История — **Postgres** (`ceo_chat_messages` или эквивалент, связанный с task_run); UI читает через Gateway list tool.

### Owner UI
- **D-16:** Две страницы: `/ui/channels.html` + `/ui/ceo-chat.html`; nav + `ru.json`; **сначала короткий UI-SPEC** (паттерн Phase 5 D-36).
- **D-17:** Allowlist на «Каналы»: показать TG/VK ids, bind (deep-link/start payload), revoke; SoT Settings/DB — не только Ansible и не auto-bind первого писателя.

### Ops, kills, tests
- **D-18:** Kill flags **`disable_telegram` / `disable_vk`** (+ существующий external-writes kill): webhook может принимать, send/Gateway deny.
- **D-20:** CI: MockTransport/fixtures TG+VK + signed callback tests; live messenger — opt-in LAN (`UPRAVA_MESSENGER_SMOKE=1`); не обязательный live bot в каждом PR.

### Claude's Discretion
- Точные имена таблиц Alembic / path package layout внутри `integrations/channels/` при сохранении D-01/D-08/D-15.
- Default clock times для двух brief-слотов (если Owner не задал) и формат Settings schema для multi-slot schedule.
- Выбор HMAC key material (из SOPS vs derived) при условии D-04 + SecretReference для bot tokens.
- Точная meta/`ceo_chat` wiring vs отдельный graph id — researcher; path обязан остаться Gateway/Runtime (D-14).
- OPA risk_class seed для `telegram.send` / `vk.send` (R1 vs R2) — в рамках CHAT-03 и peer allowlist.

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Locked phase requirements
- `.planning/phases/06-channels-shop-intake-m5/06-SPEC.md` — Locked requirements — MUST read before planning
- `.planning/REQUIREMENTS.md` — CHAT-01, CHAT-02, CHAT-03

### Product / tech specs
- `spec/Uprava_TECHNICAL_SPEC_v0.2.md` §46 (approval concurrency), §47 (Telegram approvals), §54–57 (secrets / adapters), M5 External write DoD
- `spec/Uprava_v0.2_Bootstrap_Specification.md` §14 Tool Gateway, §30 UI/Telegram not SoT, §32 emergency controls

### Prior phase patterns (carry forward)
- `.planning/phases/04-runtime-gateway-m2-m3/04-CONTEXT.md` — Gateway `/v1/gateway/execute`, idempotency, D-35 approval tools, gateway.js, audit/outbox
- `.planning/phases/05-shared-coding-kernel-m4/05-CONTEXT.md` — SOPS+SecretReference (D-19), Owner UI + UI-SPEC (D-33..D-36), stub/opt-in smoke (D-39/D-40)
- `.planning/phases/02-governance-kernel-m1/02-CONTEXT.md` — Approval SoT, optimistic version lock foundation

### Roadmap / backlog
- `.planning/ROADMAP.md` — Phase 6 goal; backlog 999.1 absorbed by this phase

</canonical_refs>

<code_context>
## Existing Code Insights

### Reusable Assets
- `domain/tools/registry.py` — `telegram.send` in `_NOT_IMPLEMENTED_IDS`; promote + add `vk.send`
- `domain/tools/executors/approvals_policies.py` + Approval service — SoT transitions for messenger Approve/Reject
- `domain/secrets/*` + SecretReference pattern — bot tokens (не plaintext в Agent)
- `storage/outbox/*` + `/ops/outbox/dispatch` — scheduled brief ticks / notify enqueue
- `apps/web/js/gateway.js`, `tool-map.js`, `i18n/ru.json`, nav on all Owner pages — extend for Channels + CEO Chat
- `apps/web/approvals.js` — deep-link `?id=` pattern for messenger cards

### Established Patterns
- Gateway-only domain/messenger side effects + OPA + idempotency (Phase 4)
- Static Owner UI + sessionStorage Bearer; i18n dictionaries only
- CI mocks + opt-in LAN smoke (Phase 5 messenger analogue)
- EDGE reverse-proxy already points `uprava-dev.mp.aaa0.ru` → core:8000

### Integration Points
- New webhook routes under `apps/api/routes/` (public verify, not Owner Bearer)
- Approval create path → outbox/event → channel notify
- Wizard → existing `initiative.create` / related Gateway tools
- CEO Chat → `runtime.start` / `runtime.resume`
- Ansible/SOPS secrets.yml for telegram/vk bot tokens + HMAC key
- Kill flags in Settings alongside existing disable_* 

</code_context>

<specifics>
## Specific Ideas

- EDGE hostname уже работает: `https://uprava-dev.mp.aaa0.ru` → `192.168.33.210:8000` — webhook target без ожидания cutover.
- Owner: brief **дважды в день** и расписание должно быть **легко настраиваемым** (не hardcoded константа в коде).
- Все прочие HOW-решения — recommended defaults из discuss batch (accepted as-is).

</specifics>

<deferred>
## Deferred Ideas

- Avito / websites / marketplaces intake — backlog
- `autonomous_pipeline` / Phase 7 commercial loop
- Public non-Owner client bot
- Long Poll as primary VK transport (rejected for Phase 6)

None else — discussion stayed within phase scope.

</deferred>

---

*Phase: 06-channels-shop-intake-m5*
*Context gathered: 2026-09-24*
