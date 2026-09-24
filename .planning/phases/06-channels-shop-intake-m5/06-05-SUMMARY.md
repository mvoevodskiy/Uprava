---
phase: 06-channels-shop-intake-m5
plan: 05
subsystem: api
tags: [webhooks, telegram, vk, callbacks, hmac, allowlist, chat-01]

requires:
  - phase: 06-channels-shop-intake-m5
    provides: TelegramAdapter/VkAdapter verify/parse (06-03)
  - phase: 06-channels-shop-intake-m5
    provides: channel_callback_tokens ORM + CHANNELS_EXECUTORS bind_link (06-02/06-04)
provides:
  - Public /v1/webhooks/telegram and /v1/webhooks/vk (no Owner Bearer)
  - Opaque mapped callback mint/verify with HMAC + consume (≤64-byte callback_data)
  - Allowlist gate + /start bind upsert via pending bind tokens
  - EDGE webhook URL docs in channels-m5.md
affects: [06-06, 06-07, 06-08, 06-10]

tech-stack:
  added: []
  patterns:
    - "Mapped opaque a:{urlsafe} + channel_callback_tokens HMAC row (not blob in button)"
    - "Public webhook routes; TG secret header / VK secret+confirmation PlainTextResponse"
    - "Pending bind in channel_dialog_sessions step=await_bind; no auto-bind first writer"

key-files:
  created:
    - domain/channels/__init__.py
    - domain/channels/callbacks.py
    - domain/channels/service.py
    - apps/api/routes/webhooks.py
  modified:
    - apps/api/main.py
    - domain/tools/executors/channels.py
    - docs/ops/channels-m5.md
    - tests/unit/test_channel_callbacks.py
    - tests/integration/test_webhooks_channels.py
    - tests/integration/test_channel_allowlist.py

key-decisions:
  - "callback_data = a:{token_urlsafe(18)} (~26 bytes); HMAC binds token_hash|approval|version|action|exp server-side"
  - "Pending bind tokens stored as ChannelDialogSession await_bind (hash only); bind_link registers them"
  - "gateway_execute_side_effect hook for future Gateway mutates; bind is DB-local upsert"

patterns-established:
  - "Public webhooks never use require_owner; platform secret only"
  - "D-18 kill: webhook 2xx + audit channel.webhook.killed; no Gateway side effects"
  - "Callback verify scaffolding returns CallbackPayload; Approval transitions deferred to 06-06"

requirements-completed: [CHAT-01, CHAT-03]

duration: 6min
completed: 2026-09-24
---

# Phase 6 Plan 05: Public webhooks + opaque callbacks Summary

**EDGE webhooks for Telegram/VK with mapped HMAC callbacks (≤64 bytes) and allowlist-gated update handling — no Owner Bearer on ingress.**

## Performance

- **Duration:** 6 min
- **Started:** 2026-09-24T14:49:30Z
- **Completed:** 2026-09-24T14:55:28Z
- **Tasks:** 2/2
- **Files modified:** 10

## Accomplishments

- Opaque callback mint/verify: `a:{urlsafe}` ≤64 UTF-8 bytes; forge/replay/tamper/exp denied without touching Approval
- Public `/v1/webhooks/telegram|vk`: TG secret header; VK confirmation plain string + events plain `ok`
- Allowlist gate audits deny; `/start <bind_token>` upserts `channel_peers` from pending bind; kill flags soft-ack
- EDGE URLs documented in `docs/ops/channels-m5.md`

## Task Commits

Each task was committed atomically (TDD RED→GREEN):

1. **Task 1 RED:** `772fa6c` — failing opaque callback unit tests
2. **Task 1 GREEN:** `e801015` — `domain/channels/callbacks.py` mint/verify/consume
3. **Task 2 RED:** `994f50b` — failing webhook + allowlist integration tests
4. **Task 2 GREEN:** `55c4edd` — webhooks routes, ChannelUpdateService, bind_link persistence, EDGE docs

**Plan metadata:** `2731c51` (docs: complete plan)

## Files Created/Modified

- `domain/channels/callbacks.py` — mint/verify opaque mapped tokens + HMAC
- `domain/channels/service.py` — allowlist, pending bind, handle_update dispatch
- `apps/api/routes/webhooks.py` — public TG/VK POST handlers
- `apps/api/main.py` — include webhooks router
- `domain/tools/executors/channels.py` — bind_link registers pending token (Rule 2)
- `docs/ops/channels-m5.md` — EDGE webhook URL table
- `tests/unit/test_channel_callbacks.py` — unskipped SPEC-3 suite
- `tests/integration/test_webhooks_channels.py` — SPEC-8 / D-19
- `tests/integration/test_channel_allowlist.py` — SPEC-9 / D-17

## Decisions Made

- Mapped token (not full HMAC blob) to satisfy Telegram 64-byte `callback_data` limit while meeting D-04 integrity
- Pending binds live in `channel_dialog_sessions` (`step=await_bind`) so bind_link → /start works without a new migration
- Approval resolve on callback deferred to 06-06; this plan only verifies + consume scaffolding

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical functionality] Persist pending bind tokens from bind_link**
- **Found during:** Task 2 (webhook bind flow)
- **Issue:** `channel.allowlist.bind_link` returned a random token but did not store it, so `/start` could not verify the expected payload
- **Fix:** `register_pending_bind` + call from bind_link executor; consume on successful `/start`
- **Files modified:** `domain/channels/service.py`, `domain/tools/executors/channels.py`
- **Verification:** `test_channel_allowlist_start_bind_upserts_peer` green; gateway channels suite still green
- **Committed in:** `55c4edd`

---

**Total deviations:** 1 auto-fixed (Rule 2)
**Impact on plan:** Necessary for D-17 bind contract; no architectural scope creep

## Issues Encountered

None beyond the bind persistence gap (auto-fixed).

## User Setup Required

None for CI. Live EDGE: set Telegram `setWebhook` / VK Callback URL to `https://uprava-dev.mp.aaa0.ru/v1/webhooks/{telegram|vk}` with SOPS secrets already documented.

## Next Phase Ready

Ready for **06-06** approval notify cards + callback → Gateway `approval.approve`/`reject` with optimistic lock (D-03/D-05).

## Self-Check: PASSED

- `domain/channels/callbacks.py` — FOUND
- `domain/channels/service.py` — FOUND
- `apps/api/routes/webhooks.py` — FOUND
- Commits `772fa6c`, `e801015`, `994f50b`, `55c4edd` — FOUND in git log
- `pytest tests/unit/test_channel_callbacks.py tests/integration/test_webhooks_channels.py tests/integration/test_channel_allowlist.py -q` — 14 passed
