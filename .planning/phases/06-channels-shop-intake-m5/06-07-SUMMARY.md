---
phase: 06-channels-shop-intake-m5
plan: 07
subsystem: api
tags: [wizard, shop-intake, telegram, vk, initiative, gateway, chat-02, fsm]

requires:
  - phase: 06-channels-shop-intake-m5
    provides: CHANNELS_EXECUTORS telegram.send/vk.send + allowlist webhooks (06-04/06-05)
  - phase: 06-channels-shop-intake-m5
    provides: channel_dialog_sessions ORM + Gateway initiative.create (06-02 / Phase 3)
provides:
  - Postgres-backed shop wizard FSM (OWNER_DIRECTED + CLIENT_DELIVERY)
  - Confirm → Gateway initiative.create only (no direct Initiative ORM from bot)
  - autonomous_pipeline rejected at client_source step (D-10)
  - TG+VK parity for OWNER_DIRECTED intake
affects: [06-08, 06-09, 06-10, 06-11]

tech-stack:
  added: []
  patterns:
    - "Pure FSM in wizard.py (draft+step); persist ChannelDialogSession; confirm via gateway_execute_side_effect"
    - "wiz: callback_data prefix routes before approval HMAC verify"
    - "Telegram inline_keyboard adapted to VK Callback keyboard on send"

key-files:
  created:
    - domain/channels/wizard.py
  modified:
    - domain/channels/service.py
    - tests/unit/test_channel_wizard.py
    - tests/integration/test_channel_wizard.py

key-decisions:
  - "Wizard buttons use wiz: opaque payloads (not HMAC approval tokens) so callbacks do not collide with CHAT-01 path"
  - "task.create not invoked on confirm — initiative.create enough for CHAT-02; CLIENT_DELIVERY still auto-projects in domain SoT"
  - "Budget/economics optional via skip; Russian messenger prompts as module constants"

patterns-established:
  - "Messenger intake mutates session draft only; Initiative SoT exclusively through Gateway"
  - "Allowlist gate before wizard; TTL expires_at → restart prompt /new"

requirements-completed: [CHAT-02]

duration: 7min
completed: 2026-09-24
---

# Phase 06 Plan 07: Shop wizard intake Summary

**Postgres shop wizard FSM for OWNER_DIRECTED and CLIENT_DELIVERY×3 via Gateway `initiative.create` on Telegram and VK; `autonomous_pipeline` rejected before any write**

## Performance

- **Duration:** 7 min
- **Started:** 2026-09-24T15:09:34Z
- **Completed:** 2026-09-24T15:16:29Z
- **Tasks:** 2
- **Files modified:** 4

## Accomplishments

- Pure step machine (`type` → … → `confirm`) with session helpers on `channel_dialog_sessions`
- OWNER_DIRECTED and CLIENT_DELIVERY paths; three allowed `client_source` values; autonomous rejected
- `handle_update` wires `/new`, `/cancel`, and `wiz:` callbacks → Gateway create on confirm (TG+VK)

## Task Commits

Each task was committed atomically:

1. **Task 1: Wizard step machine unit tests** — RED `997bc06` / GREEN `ca31829`
2. **Task 2: Webhook wizard → Gateway initiative.create** — RED `189c996` / GREEN `83a9e6e`

**Plan metadata:** `6d03a5b` (docs: complete plan)

## Files Created/Modified

- `domain/channels/wizard.py` — FSM, prompts/keyboards, session load/save/clear, VK markup adapter
- `domain/channels/service.py` — `_handle_wizard` + allowlisted dispatch; confirm via `gateway_execute_side_effect`
- `tests/unit/test_channel_wizard.py` — OWNER_DIRECTED / CLIENT_DELIVERY / autonomous / expired
- `tests/integration/test_channel_wizard.py` — TG+VK OWNER_DIRECTED, CLIENT_DELIVERY×3, autonomous reject

## Decisions Made

- `wiz:` callback prefix before approval HMAC verify (avoids false `callback_denied`)
- No `task.create` on wizard confirm — CHAT-02 satisfied by `initiative.create` (+ existing CLIENT_DELIVERY project auto-create in domain)
- Optional budget/economics via skip button; RU short prompts as constants

## Deviations from Plan

None - plan executed exactly as written.

## Issues Encountered

None

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- CHAT-02 closed for messenger shop intake
- Ready for 06-08 brief/alerts and later Owner UI channels page

## Self-Check: PASSED

- FOUND: `domain/channels/wizard.py`
- FOUND: `tests/unit/test_channel_wizard.py`
- FOUND: `tests/integration/test_channel_wizard.py`
- FOUND: commits `997bc06`, `ca31829`, `189c996`, `83a9e6e`
- `rg` gate: no `Initiative(` / `initiatives.insert` in `wizard.py`
- `pytest` unit+integration wizard: 7 passed; approvals regression: 4 passed

---
*Phase: 06-channels-shop-intake-m5*
*Completed: 2026-09-24*
