---
phase: 07-autonomous-commercial-loop
plan: 06
subsystem: sales-channels
tags: [httpx, avito, gateway, opa, outbound-kill, sales-adapters]

requires:
  - phase: 07-autonomous-commercial-loop
    provides: "payments Gateway + disable_payments pattern; channel Protocol/telegram analog"
  - phase: 06-channels-shop-intake-m5
    provides: "CHANNELS_EXECUTORS + MockTransport channel tests"
provides:
  - "§16 adapters avito/web/marketplace/social with real httpx clients"
  - "Gateway tools avito.send / web.publish / marketplace.send / social.send"
  - "disable_outbound_network fail-closed for commercial sends (Core+OPA+executor)"
affects:
  - 07-07 commercial orchestrator sales stage
  - 07-12 E2E / opt-in smoke

tech-stack:
  added: []
  patterns:
    - "Outbound-only ChannelAdapter (supports_inbound=False / UnsupportedWebhook)"
    - "Sales tools in EXTERNAL_WRITE_TOOLS + OUTBOUND_NETWORK_TOOLS"
    - "Client overrides set_*_client_override for MockTransport CI"

key-files:
  created:
    - integrations/channels/avito.py
    - integrations/channels/web.py
    - integrations/channels/marketplace.py
    - integrations/channels/social.py
    - integrations/channels/sales_registry.py
  modified:
    - integrations/channels/protocol.py
    - domain/tools/executors/channels.py
    - domain/tools/registry.py
    - governance/policy_service.py
    - governance/protected_actions/registry.py
    - policies/opa/uprava/authz.rego
    - policies/opa/data/gateway_tools.seed.json
    - tests/unit/test_sales_adapters_registry.py
    - tests/integration/test_gateway_sales.py

key-decisions:
  - "D-16 social = one generic HTTP profile (social_network config), not FB/IG/X zoo"
  - "disable_outbound_network blocks §16 tools via OUTBOUND_NETWORK_TOOLS (not only outbound_inside_limit)"
  - "Replace Wave 0 sales.outbound.send placeholder with four D-14 tool ids"
  - "PSP remains T-Bank — no payment path changes in this plan"

patterns-established:
  - "§16 sales_registry maps channel_id → adapter class; unknown denied"
  - "Commercial send kill: Settings → hard_kill → OPA killed → executor _sales_outbound_disabled"

requirements-completed: [SPEC-09, SPEC-10, SPEC-11, SPEC-12]

duration: 5min
completed: 2026-09-25
---

# Phase 07 Plan 06: §16 Sales Adapters Summary

**Four httpx §16 sales adapters (Avito/web/marketplace/social) wired through Gateway tools with disable_outbound_network fail-closed — T-Bank PSP path untouched**

## Performance

- **Duration:** 5 min
- **Started:** 2026-09-25T18:25:52Z
- **Completed:** 2026-09-25T18:30:29Z
- **Tasks:** 2
- **Files modified:** 21

## Accomplishments

- Real httpx adapters for Avito Messenger, website publish template, marketplace HTTP, generic social profile
- Gateway tools `avito.send` / `web.publish` / `marketplace.send` / `social.send` + OPA seed + Owner caps (Agent excluded)
- Outbound kill defense-in-depth: Core `OUTBOUND_NETWORK_TOOLS`, Rego `outbound_network_tools`, executor `_sales_outbound_disabled`
- Unskipped CI tests green: registry SPEC-09 + gateway send/kill SPEC-10/11

## Task Commits

1. **Task 1: §16 channel adapters (httpx)** - `9132a17` (feat)
2. **Task 2: Gateway sales tools + outbound kill + unskip tests** - `65065e3` (feat)

**Plan metadata:** `00af986` (docs: complete plan)

## Files Created/Modified

- `integrations/channels/avito.py` — Avito Messenger httpx client (`api.avito.ru`)
- `integrations/channels/web.py` — Owner publish URL + API key httpx client
- `integrations/channels/marketplace.py` — Generic marketplace HTTP send
- `integrations/channels/social.py` — Generic social HTTP profile (D-16)
- `integrations/channels/sales_registry.py` — §16 channel_id → adapter class map
- `integrations/channels/protocol.py` — `supports_inbound` + `UnsupportedWebhook`
- `domain/tools/executors/channels.py` — four sales executors + client overrides
- `domain/tools/registry.py` / OPA seed / `authz.rego` — tool registration + kills
- `governance/policy_service.py` + `OUTBOUND_NETWORK_TOOLS` — hard_kill for §16
- `tests/unit/test_sales_adapters_registry.py` / `tests/integration/test_gateway_sales.py` — unskipped

## Decisions Made

- Social v1 = single configurable HTTP profile (`social_network`), not multi-network product matrix
- Extended `disable_outbound_network` hard_kill/Rego beyond `outbound_inside_limit` to all four sales tools (Pitfall 5)
- Removed placeholder `sales.outbound.send` in favor of D-14 stable ids
- Preserved T-Bank payment Gateway/secrets; no PSP changes

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical functionality] OUTBOUND_NETWORK_TOOLS for disable_outbound_network**
- **Found during:** Task 2
- **Issue:** Plan/SPEC-11 require outbound kill on commercial sends; Core only killed `outbound_inside_limit`
- **Fix:** Added `OUTBOUND_NETWORK_TOOLS` frozenset; wired hard_kill + Rego `outbound_network_tools`; executor-level `_sales_outbound_disabled`
- **Files modified:** `governance/protected_actions/registry.py`, `governance/policy_service.py`, `policies/opa/uprava/authz.rego`, `domain/tools/executors/channels.py`
- **Verification:** `test_gateway_sales_outbound_kill_disable_outbound_network` green
- **Committed in:** `65065e3`

**2. [Rule 2 - Missing critical functionality] sales_registry + Settings/secret URIs**
- **Found during:** Task 1
- **Issue:** Unit test needs unknown-id deny + Settings attrs for from_settings; plan listed adapters only
- **Fix:** Added `sales_registry.py`, Settings §16 fields, CHANNEL_SECRET_URIS extensions
- **Files modified:** `integrations/channels/sales_registry.py`, `apps/api/settings.py`, `domain/secrets/store.py`
- **Verification:** `test_sales_adapters_registry_*` green
- **Committed in:** `9132a17`

---

**Total deviations:** 2 auto-fixed (Rule 2 × 2)
**Impact on plan:** Required for SPEC-09/11 correctness; no scope creep beyond D-13..D-16.

## Issues Encountered

None

## User Setup Required

None for CI/mocks. Live Avito/web/marketplace/social UAT remains opt-in later; Owner fills SOPS `avito_*` / `web_publish_*` / `marketplace_*` / `social_*` when enabling outbound on a contour. TG+VK live smoke stays Phase 6 (`UPRAVA_MESSENGER_SMOKE=1`).

## Next Phase Readiness

- Commercial orchestrator (07-07+) can call §16 Gateway tools for sales stage
- Payments remain T-Bank via `payment.*` (07-03..05); outbound kill independent of `disable_payments`
- No stubs blocking SPEC-09..12 must-haves

## Self-Check: PASSED

- FOUND: `integrations/channels/avito.py`, `web.py`, `marketplace.py`, `social.py`
- FOUND: commits `9132a17`, `65065e3`
- FOUND: pytest sales registry + gateway sales — 4 passed

---
*Phase: 07-autonomous-commercial-loop*
*Completed: 2026-09-25*
