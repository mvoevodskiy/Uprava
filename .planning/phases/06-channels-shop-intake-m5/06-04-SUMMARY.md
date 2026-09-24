---
phase: 06-channels-shop-intake-m5
plan: 04
subsystem: gateway
tags: [telegram, vk, tool-gateway, opa, kill-flags, allowlist, chat-03]

requires:
  - phase: 06-channels-shop-intake-m5
    provides: TelegramAdapter/VkAdapter + MockTransport fixtures (06-03)
  - phase: 06-channels-shop-intake-m5
    provides: channel_peers ORM + disable_telegram/vk Settings (06-02)
provides:
  - CHANNELS_EXECUTORS telegram.send vk.send + channel.* allowlist/status tools
  - Live registry registration; telegram.send removed from _NOT_IMPLEMENTED_IDS
  - PolicyService hard_kill + OPA seed/Rego for messenger sends (R2)
  - Green test_gateway_channels send/allowlist/kill suite
affects: [06-05, 06-06, 06-08, 06-10]

tech-stack:
  added: []
  patterns:
    - "CHANNELS_EXECUTORS + set_*_client_override MockTransport (mirrors coding)"
    - "Peer allowlist before HTTP; hard_kill disable_telegram/vk + EXTERNAL_WRITE_TOOLS"
    - "Agent caps explicitly exclude telegram.send/vk.send (Pitfall 5)"

key-files:
  created:
    - domain/tools/executors/channels.py
  modified:
    - domain/tools/registry.py
    - governance/policy_service.py
    - governance/protected_actions/registry.py
    - governance/permissions/capabilities.py
    - policies/opa/uprava/authz.rego
    - policies/opa/data/gateway_tools.seed.json
    - tests/integration/test_gateway_channels.py
    - tests/unit/test_hard_kill.py

key-decisions:
  - "Dedicated hard_kill for disable_telegram/vk plus EXTERNAL_WRITE_TOOLS membership for disable_all_external_writes"
  - "Owner caps include messenger send + channel.*; Agent caps document exclusion of send"
  - "channel.allowlist.bind_link returns deep-link + bind_token; bind completes in 06-05 webhooks"

patterns-established:
  - "Executor deny codes telegram.disabled/vk.disabled + PolicyService hard_kill before OPA"
  - "Gateway send result returns external_message_id + safe raw only (no bot token)"

requirements-completed: [CHAT-03]

duration: 5min
completed: 2026-09-24
---

# Phase 6 Plan 04: Gateway telegram.send / vk.send Summary

**Live CHANNELS_EXECUTORS for telegram.send/vk.send with peer allowlist, OPA R2 seed, and disable_telegram/vk/external_writes hard_kill — Agent never holds bot tokens.**

## Performance

- **Duration:** 5 min
- **Started:** 2026-09-24T14:42:00Z
- **Completed:** 2026-09-24T14:47:00Z
- **Tasks:** 2/2
- **Files modified:** 9

## Accomplishments

- `domain/tools/executors/channels.py` — send + channel.status/allowlist tools; MockTransport overrides
- Registry: removed `telegram.send` from `_NOT_IMPLEMENTED_IDS`; kept `git.write`; merged CHANNELS_EXECUTORS
- PolicyService + Rego + seed: dedicated messenger kills, EXTERNAL_WRITE_TOOLS includes sends, Owner caps updated
- Integration suite green (send_live, allowlist, kill); LAN smoke still skipped until 06-11

## Task Commits

Each task was committed atomically (TDD RED→GREEN):

1. **Task 1 RED:** `b128d4b` — failing send/allowlist tests
2. **Task 1 GREEN:** `ac3c1b9` — CHANNELS_EXECUTORS + registry
3. **Task 2 RED:** `100abd0` — failing kill-flag tests
4. **Task 2 GREEN:** `166b46f` — OPA seed + PolicyService kills

**Plan metadata:** `fcd39c2` (docs: complete plan)

## Files Created/Modified

- `domain/tools/executors/channels.py` — CHANNELS_EXECUTORS
- `domain/tools/registry.py` — live registration + ToolSpec R0/R2
- `governance/policy_service.py` — kill_flags + hard_kill for messenger
- `governance/protected_actions/registry.py` — EXTERNAL_WRITE_TOOLS + sends
- `governance/permissions/capabilities.py` — Owner caps; Agent exclusion comment
- `policies/opa/uprava/authz.rego` — gateway_domain_tools + killed rules
- `policies/opa/data/gateway_tools.seed.json` — telegram.send/vk.send R2 + channel.*
- `tests/integration/test_gateway_channels.py` — unskipped send/allowlist/kill
- `tests/unit/test_hard_kill.py` — assert disable_telegram/vk in kill_flags

## Decisions Made

- Dual kill surface: Core `hard_kill` (PolicyService) before OPA, plus executor-level deny as defense-in-depth
- `channel.allowlist.bind_link` is a thin deep-link stub; webhook upsert of peers lands in 06-05
- settings.brief.* / ceo_chat.* deferred to 06-08 (plan allowed stubs-or-later)

## Deviations from Plan

None - plan executed exactly as written.

## Ops note (Pitfall 8)

After deploying OPA seed/Rego changes, recreate the OPA container so seed data remounts:

```bash
podman compose -f compose.yml up -d --force-recreate opa
# or: docker compose up -d --force-recreate opa
```

Without `--force-recreate`, live OPA may keep a stale gateway_tools / Rego bundle and deny `telegram.send` / `vk.send`.

## Issues Encountered

None

## User Setup Required

None - no new external secrets beyond Settings fields from 06-02. Enable messengers in env when ready (`DISABLE_TELEGRAM=false`, `DISABLE_VK=false`) and recreate OPA as above.

## Next Phase Readiness

- Ready for **06-05** webhooks: adapters + Gateway send + allowlist query/revoke/bind_link stubs available
- CHAT-03 send path closed for Gateway; Agent default caps exclude messenger send

## TDD Gate Compliance

- RED commits: `b128d4b`, `100abd0`
- GREEN commits: `ac3c1b9`, `166b46f`

## Self-Check: PASSED

- `domain/tools/executors/channels.py` FOUND
- Commits `b128d4b`, `ac3c1b9`, `100abd0`, `166b46f` FOUND
- `pytest tests/integration/test_gateway_channels.py -q` → 5 passed, 1 skipped

---
*Phase: 06-channels-shop-intake-m5*
*Completed: 2026-09-24*
