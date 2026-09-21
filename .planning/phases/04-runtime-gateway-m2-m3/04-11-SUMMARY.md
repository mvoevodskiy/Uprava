---
phase: 04-runtime-gateway-m2-m3
plan: 11
subsystem: ui
tags: [gateway, auth, i18n, token-gate, deny-ux]

requires:
  - phase: 04-runtime-gateway-m2-m3
    provides: Owner UI gateway.js showGatewayBanner + per-page #token-gate (04-08)
provides:
  - Discoverable «Сменить токен» on Gateway policy deny
  - clearToken + showTokenGate(changeTokenHint) without /login
  - i18n keys gateway.changeToken / gateway.changeTokenHint in CI dictionary gate
affects: [UAT Gap B test 2, Owner auth recovery UX]

tech-stack:
  added: []
  patterns:
    - "Deny banner optional onChangeToken callback (pages own clearToken + showTokenGate)"
    - "Policy deny only (not validation/not_found) gets change-token control"

key-files:
  created: []
  modified:
    - apps/web/js/gateway.js
    - apps/web/js/agents.js
    - apps/web/js/approvals.js
    - apps/web/js/initiatives.js
    - apps/web/i18n/ru.json
    - tests/unit/test_i18n_dictionary.py

key-decisions:
  - "No auto-clear on deny — Owner must click «Сменить токен» (avoids surprising logout on true policy deny)"
  - "No /login route; recovery stays per-page #token-gate (Phase 3/4 lock)"
  - "changeTokenHint warns to paste Owner API token, not agent credential (T-04-11-03 accept)"

patterns-established:
  - "Thread onChangeToken through callTool bannerOptions beside onReload"
  - "Policy-deny branch appends i18n-labeled link; pages supply clearToken + showTokenGate"

requirements-completed: [PLT-03]

duration: 2min
completed: 2026-09-21
---

# Phase 4 Plan 11: Auth UX «Сменить токен» on Gateway deny Summary

**Owner can recover from stale/wrong Bearer on Gateway policy deny via «Сменить токен» (clear sessionStorage + reopen #token-gate) without DevTools or a /login route.**

## Performance

- **Duration:** 2 min
- **Started:** 2026-09-21T21:26:21Z
- **Completed:** 2026-09-21T21:28:03Z
- **Tasks:** 2/2
- **Files modified:** 6

## Accomplishments

- Added RU `gateway.changeToken` / `gateway.changeTokenHint` and CI REQUIRED_KEYS coverage
- Policy-deny banners append clickable «Сменить токен»; click clears Owner token and reopens token-gate with hint on Agents / Approvals(+Policies) / Initiatives
- UAT Gap B (test 2) closable without manual sessionStorage clear

## Task Commits

Each task was committed atomically:

1. **Task 1: i18n keys for change-token + dictionary gate** — TDD
   - `6b60abf` test(04-11): add failing gate for gateway.changeToken keys (RED)
   - `4813bfa` feat(04-11): add RU gateway.changeToken i18n strings (GREEN)
2. **Task 2: Deny banner «Сменить токен» + wire Owner pages** — `686922a` (feat)

**Plan metadata:** `934ac94` (docs: complete plan)

## Files Created/Modified

- `apps/web/i18n/ru.json` — changeToken + changeTokenHint RU copy
- `tests/unit/test_i18n_dictionary.py` — REQUIRED_KEYS for new gateway.* keys
- `apps/web/js/gateway.js` — `_appendChangeToken` on policy deny; thread `onChangeToken` in `callTool`
- `apps/web/js/agents.js` — `callGw` onChangeToken → clearToken + showTokenGate(hint)
- `apps/web/js/approvals.js` — same (covers list + policies path via shared callGw)
- `apps/web/js/initiatives.js` — same (UAT test 2 surface)

## Decisions Made

- Clear token only on explicit Owner click (not auto on every deny)
- Keep validation/not_found deny messages without change-token link (policy deny only)
- Hint text distinguishes Owner Bearer from agent credential; identity resolution unchanged

## Deviations from Plan

None - plan executed exactly as written.

## Issues Encountered

None

## User Setup Required

None — frontend-only; no new env vars or services.

## Next Phase Ready

- Manual UAT retest test 2 (wrong/stale token → deny → «Сменить токен» → paste Owner token)
- Gap A ops (04-12): OPA recreate / live Rego verify remains separate

## Self-Check: PASSED

- Files: ru.json, test_i18n_dictionary.py, gateway.js, agents.js, approvals.js, initiatives.js, 04-11-SUMMARY.md — FOUND
- Commits: 6b60abf, 4813bfa, 686922a — FOUND
