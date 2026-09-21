---
phase: 04-runtime-gateway-m2-m3
plan: 08
subsystem: ui
tags: [gateway, owner-ui, i18n, agents, credentials, tool-map]

requires:
  - phase: 04-10
    provides: Domain JSON 410 + OPA Gateway domain tools
  - phase: 04-05
    provides: agent.list / agent.credential.issue|revoke tools
provides:
  - Owner UI domain ops via gatewayExecute only (D-09/D-12)
  - tool-map.js UI→tool_id table (D-10)
  - Agents credentials page with one-time plaintext reveal (D-15)
  - gateway.* / agents.* / nav.agents i18n keys
affects: [04-07, verify-phase-4, owner-uat]

tech-stack:
  added: []
  patterns:
    - "UpravaGateway.gatewayExecute + fresh UUID idempotency_key per call"
    - "UpravaToolMap as single UI→tool_id source (D-10)"
    - "GatewayBanner for deny / approval_required deep-link / conflict"

key-files:
  created:
    - apps/web/js/gateway.js
    - apps/web/js/tool-map.js
    - apps/web/agents.html
    - apps/web/js/agents.js
  modified:
    - apps/web/js/initiatives.js
    - apps/web/js/approvals.js
    - apps/web/initiatives.html
    - apps/web/approvals.html
    - apps/web/policies.html
    - apps/web/index.html
    - apps/web/i18n/ru.json
    - apps/web/css/approvals.css
    - tests/unit/test_i18n_dictionary.py
    - domain/tools/registry.py
    - domain/tools/executors/approvals_policies.py
    - domain/tools/executors/agent_credentials.py
    - policies/opa/uprava/authz.rego
    - policies/opa/data/gateway_tools.seed.json
    - governance/permissions/capabilities.py

key-decisions:
  - "policy.list + agent.credential.list registered as R0 so Policies/Agents UI work after REST 410"
  - "Deep link /ui/approvals.html?id= on approval_required (D-11)"
  - "Credential plaintext only in DOM after issue — never sessionStorage (T-04-05)"

patterns-established:
  - "callGw(toolKey) → UpravaToolMap → gatewayExecute → parseGatewayResponse → GatewayBanner"
  - "Four-link OwnerNav including Агенты on all pages"

requirements-completed: [PLT-03]

duration: 7min
completed: 2026-09-21
---

# Phase 4 Plan 08: Owner UI Gateway Migration Summary

**Owner static UI speaks Tool Gateway only: Initiatives/Approvals/Policies via `gatewayExecute`, plus Agents credentials page with one-time token reveal and full `ru.json` contract.**

## Performance

- **Duration:** 7 min
- **Started:** 2026-09-21T14:56:57Z
- **Completed:** 2026-09-21T15:04:00Z
- **Tasks:** 2/2
- **Files modified:** 20

## Accomplishments

- Created `gateway.js` + `tool-map.js`; migrated Initiatives/Approvals/Policies off domain REST
- Added Agents master–detail credentials UI (`agent.list` / `credential.list` / issue / revoke)
- Extended `ru.json` + `test_i18n_dictionary.py` for `nav.agents`, `gateway.*`, `agents.*`

## Task Commits

1. **Task 1: gateway.js + tool-map + migrate Initiatives/Approvals/Policies** - `9159235` (feat)
2. **Task 2: Agents page + i18n unit coverage** - `d67ed26` (feat)

**Plan metadata:** _(pending final docs commit)_

## Files Created/Modified

- `apps/web/js/gateway.js` — `gatewayExecute`, parse, GatewayBanner helpers
- `apps/web/js/tool-map.js` — UI op → tool_id table (D-10)
- `apps/web/js/initiatives.js` / `approvals.js` — Gateway-only domain calls
- `apps/web/agents.html` / `js/agents.js` — credentials UX
- `apps/web/i18n/ru.json` — gateway/agents/nav copy
- `domain/tools/*` + OPA seed/rego — `policy.list`, `agent.credential.list` (Rule 2)

## Decisions Made

- Registered missing list tools so Policies matrix and Agents credential status work after 410
- Approval deep-link uses query `?id=` only (UI-SPEC)
- Reveal cleared on navigate/revoke/`pagehide`; no token persistence

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical functionality] policy.list + agent.credential.list**

- **Found during:** Task 1 (Policies/Agents need list after REST 410)
- **Issue:** `/policies/matrix` returns 410; no Gateway list tool. `agent.credential.list` executor existed but was not registered/OPA-allowed
- **Fix:** Added `policy.list` executor; wired `agent.credential.list` into registry, OPA `gateway_domain_tools`, seed JSON, Owner capabilities
- **Files modified:** `domain/tools/executors/approvals_policies.py`, `agent_credentials.py`, `registry.py`, `authz.rego`, `gateway_tools.seed.json`, `capabilities.py`, `policies.py` gone hint
- **Verification:** `get_registry().get("policy.list")` / `agent.credential.list` → R0
- **Committed in:** `9159235`

**Total deviations:** 1 auto-fixed (Rule 2)
**Impact on plan:** Required for Policies/Agents pages after PLT-03 410; no scope creep beyond list reads

## Issues Encountered

None blocking. Plan verify grep for literal `gateway.deny` in nested `ru.json` is a false negative — keys exist as nested objects; pytest flatten check is authoritative.

## Threat Flags

None beyond plan threat model (T-04-05 mitigated by one-time DOM reveal).

## Known Stubs

None — Agents list/credentials wired to live Gateway tools; empty list uses i18n empty state.

## Next Steps

- Continue Phase 4: **04-07** Runtime / **04-09** as roadmap dictates
- Human UAT: Gateway banners + Agents issue/revoke flow

## Self-Check: PASSED

- FOUND: `apps/web/js/gateway.js`, `tool-map.js`, `agents.html`, `agents.js`, `ru.json`
- FOUND: commits `9159235`, `d67ed26`
- pytest `tests/unit/test_i18n_dictionary.py` green
