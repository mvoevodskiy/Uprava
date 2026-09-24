---
phase: 06-channels-shop-intake-m5
plan: 08
subsystem: api
tags: [brief, alerts, telegram, vk, gateway, idempotency, lifespan, chat-01, spec-11]

requires:
  - phase: 06-channels-shop-intake-m5
    provides: CHANNELS_EXECUTORS + channel_settings + notify create path (06-02/06-04/06-06)
  - phase: 04-runtime-gateway-m2-m3
    provides: Gateway idempotency store + lifespan soft-fail startups
provides:
  - settings.brief.get/update (R0/R2) against channel_settings.brief_schedule
  - Approval resolve → one-line TG/VK alerts with deep-link (D-13)
  - Idempotent Core lifespan brief tick brief.daily:{date}:{slot_index} (D-12)
affects: [06-09, 06-10, 06-11]

tech-stack:
  added: []
  patterns:
    - "Brief schedule JSON {timezone, slots[1..4]} default Europe/Moscow 09:00+18:00"
    - "Gateway idempotency.begin/complete for brief.daily slot keys (T-06-13)"
    - "Lifespan asyncio poll loop soft-fail; systemd/cron not SoT"

key-files:
  created:
    - domain/channels/brief.py
  modified:
    - domain/channels/notify.py
    - domain/channels/service.py
    - domain/approvals/service.py
    - domain/tools/executors/channels.py
    - domain/tools/executors/approvals_policies.py
    - domain/tools/registry.py
    - policies/opa/data/gateway_tools.seed.json
    - policies/opa/uprava/authz.rego
    - apps/api/main.py
    - docs/ops/channels-m5.md
    - tests/integration/test_channel_brief.py

key-decisions:
  - "Resolve alerts live in resolve_approve/reject (Web + messenger); removed duplicate channel-service enqueue"
  - "Core lifespan brief_tick_loop is SoT; /ops/outbox/dispatch remains backup-only"
  - "Default brief slots 09:00 and 18:00 Europe/Moscow (D-11)"

patterns-established:
  - "settings.brief.* in CHANNELS_EXECUTORS + registry + OPA seed/authz together"
  - "run_brief_slot test helper bypasses clock wait for idempotency proofs"

requirements-completed: [CHAT-01]

duration: 9min
completed: 2026-09-24
---

# Phase 06 Plan 08: Brief + alerts Summary

**Configurable multi-slot daily brief via Gateway settings + Core lifespan tick with brief.daily idempotency; approve/deny one-line alerts on Telegram and VK**

## Performance

- **Duration:** 9 min
- **Started:** 2026-09-24T15:18:26Z
- **Completed:** 2026-09-24T15:27:47Z
- **Tasks:** 2
- **Files modified:** 12

## Accomplishments

- `settings.brief.get` / `settings.brief.update` persist `{timezone, slots[]}` (1–4) with D-11 defaults
- Approve/reject enqueues `channel.approval.alert` and sends one-line + `/ui/approvals.html?id=` to allowlisted peers
- `run_brief_slot` + lifespan `start_brief_tick_task` fire once per `brief.daily:{YYYY-MM-DD}:{slot_index}`

## Task Commits

Each task was committed atomically:

1. **Task 1: settings.brief tools + alert on resolve** — RED `b706392` / GREEN `5e338aa`
2. **Task 2: Idempotent Core brief tick** — RED `f918f90` / GREEN `bac489f` / fix `1a6c981`

**Plan metadata:** `0c458d2` (docs: complete plan)

## Files Created/Modified

- `domain/channels/brief.py` — schedule load/save, render, `run_brief_slot`, lifespan loop
- `domain/channels/notify.py` — `notify_approval_resolved` + alert text helper
- `domain/approvals/service.py` — soft-fail alert hook on approve/reject (+ optional settings)
- `domain/channels/service.py` — drop duplicate alert enqueue (resolve owns alerts)
- `domain/tools/executors/channels.py` + `registry.py` — `settings.brief.*`
- `policies/opa/data/gateway_tools.seed.json` + `authz.rego` — tool allowlist
- `apps/api/main.py` — soft-fail brief tick start/cancel in lifespan
- `docs/ops/channels-m5.md` — Core tick SoT; systemd not SoT
- `tests/integration/test_channel_brief.py` — get/update/alert/idempotent green

## Decisions Made

- Alerts on SoT resolve path so Web and messenger share one send; messenger callback no longer double-enqueues
- Brief content is counts + top N task titles only (D-13 / T-06-03)

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Unique day/slot in idempotency integration test**
- **Found during:** Task 2 verification re-run
- **Issue:** Fixed `2099-06-15:0` collided with prior Gateway idempotency rows → false replay on first tick
- **Fix:** Randomize day/slot_index per test run
- **Files modified:** `tests/integration/test_channel_brief.py`
- **Commit:** `1a6c981`

**2. [Rule 2 - Missing critical] Remove duplicate alert enqueue from channel callback**
- **Found during:** Task 1 (resolve hook)
- **Issue:** Messenger path would enqueue twice if both service and resolve fired
- **Fix:** Alert send/enqueue only in `resolve_approve` / `resolve_reject`
- **Files modified:** `domain/channels/service.py`, `domain/approvals/service.py`
- **Commit:** `5e338aa`

**Total deviations:** 2 auto-fixed (1 Rule 1, 1 Rule 2)
**Impact on plan:** Necessary for correctness; no scope creep.

## Issues Encountered

None beyond the idempotency key collision above.

## User Setup Required

None - no external service configuration required. Deploy note: `--force-recreate opa` after seed so `settings.brief.*` land in OPA data.

## Next Phase Readiness

- Ready for **06-09** CEO chat tools (depends_on brief tools pattern)
- CHAT-01 alert path closed; SPEC-11 brief SoT in Core

## TDD Gate Compliance

- RED commits: `b706392`, `f918f90`
- GREEN commits: `5e338aa`, `bac489f`
- Optional fix after GREEN: `1a6c981`

## Self-Check: PASSED

- `domain/channels/brief.py` FOUND
- lifespan `start_brief_tick_task` FOUND in `apps/api/main.py`
- seed includes `settings.brief.get` / `settings.brief.update`
- commits `b706392` `5e338aa` `f918f90` `bac489f` `1a6c981` `0c458d2` `2ce5c19` FOUND
- `pytest tests/integration/test_channel_brief.py -q` → 4 passed
- `docs/ops/opa-m1.md` and `05-VERIFICATION.md` intentionally not committed

---
*Phase: 06-channels-shop-intake-m5*
*Completed: 2026-09-24*
