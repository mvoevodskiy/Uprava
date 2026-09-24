---
phase: 06-channels-shop-intake-m5
plan: 06
subsystem: api
tags: [approvals, telegram, vk, notify, callbacks, race, chat-01, gateway]

requires:
  - phase: 06-channels-shop-intake-m5
    provides: Opaque HMAC callbacks + public webhooks (06-05)
  - phase: 06-channels-shop-intake-m5
    provides: CHANNELS_EXECUTORS telegram.send/vk.send (06-04)
provides:
  - PENDING Approval → channel.approval.notify + messenger cards (TG+VK)
  - Messenger Approve/Reject → in-process Gateway approval.* → Core SoT
  - §46 race D-05 messaging with approvals.html?id= deep-link
  - channel.approval.alert outbox enqueue for 06-08
affects: [06-07, 06-08, 06-10, 06-11]

tech-stack:
  added: []
  patterns:
    - "create_action_request_with_approval enqueues channel.approval.notify + soft-fail notify_approval_created"
    - "Card send via CHANNELS_EXECUTORS (not nested full gateway_execute) to avoid R2 recursion"
    - "Callback → gateway_execute_side_effect(Owner) → approval.approve|reject; conflict → D-05 RU + deep-link"

key-files:
  created:
    - domain/channels/notify.py
  modified:
    - domain/approvals/service.py
    - domain/channels/service.py
    - domain/tools/pipeline.py
    - tests/integration/test_channels_approvals.py
    - tests/integration/test_channels_race.py

key-decisions:
  - "Notify uses execute_telegram_send/execute_vk_send directly (Core-trusted) instead of nested gateway_execute to avoid approval_required recursion and mid-create commits"
  - "handle_update accepts optional policy= for in-process OPA mock in tests; production webhooks use PolicyService(settings)"
  - "On conflict: send D-05 message via channel send + answer_callback toast; enqueue channel.approval.alert only on success"

patterns-established:
  - "D-03 notify hook lives in Approval create SoT (enqueue + soft-fail card)"
  - "Messenger-as-Owner: GatewaySubject(type=owner,id=owner) via gateway_execute_side_effect"
  - "Deep-link path /ui/approvals.html?id={uuid} in card text and conflict replies"

requirements-completed: [CHAT-01]

duration: 9min
completed: 2026-09-24
---

# Phase 6 Plan 06: Approval cards + SoT callbacks Summary

**Every PENDING Approval notifies allowlisted TG/VK peers with opaque Approve/Reject cards; messenger resolves via Gateway into Core SoT with §46 D-05 race messaging.**

## Performance

- **Duration:** 9 min
- **Started:** 2026-09-24T14:56:55Z
- **Completed:** 2026-09-24T15:06:10Z
- **Tasks:** 2/2
- **Files modified:** 6

## Accomplishments

- `notify_approval_created` mints opaque approve/reject tokens and sends brief cards (deep-link + inline buttons) to all active allowlisted peers
- `create_action_request_with_approval` always enqueues `channel.approval.notify` and soft-fails card send without rolling back Approval
- Callback branch calls in-process `approval.approve`/`reject`; ConflictError → RU «Уже решено в другом канале» + `/ui/approvals.html?id=`
- VK Approve/Reject parity with Telegram; race suite asserts one terminal state + loser messaging
- Success path enqueues `channel.approval.alert` for 06-08 alerts/brief

## Task Commits

Each task was committed atomically (TDD RED→GREEN):

1. **Task 1 RED:** `b021303` — failing notify/card integration tests
2. **Task 1 GREEN:** `f1e0f12` — `domain/channels/notify.py` + create hook + pipeline settings pass-through
3. **Task 2 RED:** `a0a8f2b` — failing Approve/Reject SoT + race tests
4. **Task 2 GREEN:** `cfcf1d4` — callback → Gateway SoT + D-05 conflict UX

**Plan metadata:** `3fc9e09` (docs: complete plan)

## Files Created/Modified

- `domain/channels/notify.py` — card builder, peer fan-out send, conflict text, alert enqueue
- `domain/approvals/service.py` — D-03 outbox notify + soft-fail hook; optional settings/policy kwargs
- `domain/channels/service.py` — Gateway approval resolve on verified callback; conflict reply
- `domain/tools/pipeline.py` — pass settings/policy into Approval create (production notify)
- `tests/integration/test_channels_approvals.py` — notify + TG/VK SoT + forge deny
- `tests/integration/test_channels_race.py` — messenger vs Web §46 race

## Decisions Made

- Card HTTP goes through CHANNELS_EXECUTORS with a minimal `_SendCtx` (still CHAT-03 Gateway tools) rather than nested `gateway_execute`, so notify cannot spawn recursive Approvals or commit mid-create
- Optional `policy` on `handle_update` keeps webhook routes unchanged while tests inject OPA MockTransport PolicyService
- Alerts: enqueue-only in 06-06 (`channel.approval.alert`); full one-line alert send deferred to 06-08

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical functionality] Pass settings/policy from pipeline into Approval create**
- **Found during:** Task 1 (notify hook)
- **Issue:** Gateway `approval_required` create path had no settings → production notify would skip HMAC/send after enqueue
- **Fix:** `create_action_request_with_approval(..., settings=ctx.settings, policy=ctx.policy)` from `pipeline.gateway_execute`
- **Files modified:** `domain/tools/pipeline.py`
- **Verification:** notify tests pass with settings; create without settings still soft-skips send when hmac empty
- **Committed in:** `f1e0f12`

---

**Total deviations:** 1 auto-fixed (Rule 2)
**Impact on plan:** Required for D-03 production path; no architectural scope creep

## Issues Encountered

None blocking. Integration suite ~75s when DB has many accumulated `channel_peers` (notify fans out to all active peers) — acceptable for CI fixtures.

## Threat Flags

None — callback still requires opaque verify before Gateway; no new public endpoints; version lock unchanged.

## Known Stubs

None — cards and SoT transitions are wired; alert *send* intentionally enqueue-only until 06-08.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- CHAT-01 closed for cards + SoT transitions (TG+VK)
- Ready for 06-07 wizard / 06-08 brief+alerts consumption of `channel.approval.alert`
- Web Approvals path untouched (SPEC-14)

## Self-Check: PASSED

- FOUND: `domain/channels/notify.py`
- FOUND: `domain/channels/service.py` callback Gateway path
- FOUND: commits `b021303`, `f1e0f12`, `a0a8f2b`, `cfcf1d4`
- FOUND: pytest approvals+race green (5 passed)

---
*Phase: 06-channels-shop-intake-m5*
*Completed: 2026-09-24*
