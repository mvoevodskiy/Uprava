---
phase: 07-autonomous-commercial-loop
plan: 09
subsystem: economics
tags: [ai-cost-ratio, commercial-aggregate, gateway, finance, threshold-bps, SPEC-13]

requires:
  - phase: 07-01
    provides: Wave 0 commercial aggregate stubs + COMMERCIAL_TYPES frozenset
  - phase: 07-02
    provides: Settings commercial_ai_cost_ratio_threshold_bps default 2500
  - phase: 07-03
    provides: PaymentLedgerEntry confirm/refund SoT for revenue_minor
  - phase: 07-07
    provides: economics stage already calling economics.commercial_ai_cost.get
provides:
  - Numeric AI Cost Ratio + threshold_bps + breach on commercial_ai_cost_aggregate
  - Full §15.1 metric bag (zeros allowed) for Finance binding
  - Gateway economics.commercial_ai_cost.get returns full bag
  - settings.commercial_ai_cost_ratio_threshold.get/update + tool-map aliases
affects:
  - 07-10
  - 07-13
  - finance UI

tech-stack:
  added: []
  patterns:
    - "Server-side Ratio only — Finance never divides client-side (D-19/Q2)"
    - "revenue_minor = SUM confirmed ledger LTD for COMMERCIAL_TYPES (D-17)"
    - "threshold_bps from Settings (default 2500); Owner save via Gateway (D-18)"
    - "tool-map alias ECONOMICS_COMMERCIAL_AGGREGATE → same tool id (no parallel SoT)"

key-files:
  created: []
  modified:
    - domain/initiatives/service.py
    - domain/tools/executors/domain_initiatives.py
    - domain/tools/registry.py
    - policies/opa/data/gateway_tools.seed.json
    - governance/permissions/capabilities.py
    - apps/web/js/tool-map.js
    - tests/unit/test_commercial_aggregate.py

key-decisions:
  - "Extend commercial_ai_cost_aggregate in-place — no parallel client Ratio API"
  - "threshold update mutates process Settings cache until durable DB store (Finance-ready)"
  - "tool-map alias maps UI-SPEC economics.commercial.aggregate name to existing get id"

patterns-established:
  - "§15.1 bag always numeric (0 allowed); ratio null when revenue=0 → Finance shows 0%"
  - "OWNER_DIRECTED / INTERNAL costs excluded via COMMERCIAL_TYPES join (COST-02)"

requirements-completed: [SPEC-13]

duration: 7min
completed: 2026-09-25
---

# Phase 07 Plan 09: AI Cost Ratio Aggregate + Gateway Economics Summary

**Server-side commercial AI Cost Ratio with revenue_minor/threshold_bps/breach and §15.1 metrics via extended `commercial_ai_cost_aggregate` and `economics.commercial_ai_cost.get`.**

## Performance

- **Duration:** 7 min
- **Started:** 2026-09-25T18:43:52Z
- **Completed:** 2026-09-25T18:51:18Z
- **Tasks:** 2/2
- **Files modified:** 7

## Accomplishments

- Numeric Ratio from confirmed ledger revenue vs commercial cost attributions; OWNER_DIRECTED excluded
- Full §15.1 bag (revenue, margin, ai_cost, cac, conversion, pipeline, refunds, payback, capital_efficiency, development_cost_per_delivery) as numbers
- Gateway `economics.commercial_ai_cost.get` returns full bag; threshold get/update tools + Finance tool-map aliases
- Wave 0 aggregate stubs unskipped — 8 unit tests green

## Task Commits

Each task was committed atomically:

1. **Task 1: Extend commercial_ai_cost_aggregate (§15.1 bag)** - `91dc0f4` (feat)
2. **Task 2: economics.* Gateway tool + tool-map for Finance** - `f8c521d` (feat)

**Plan metadata:** docs(07-09) SUMMARY commit on `main`

## Files Created/Modified

- `domain/initiatives/service.py` — Ratio aggregate + threshold get/set helpers
- `domain/tools/executors/domain_initiatives.py` — economics get + threshold get/update executors
- `domain/tools/registry.py` — R0/R2 registration for threshold tools
- `policies/opa/data/gateway_tools.seed.json` — Owner allow for threshold tools
- `governance/permissions/capabilities.py` — Owner Gateway capabilities
- `apps/web/js/tool-map.js` — Finance aliases (aggregate → same get id)
- `tests/unit/test_commercial_aggregate.py` — unskipped ratio/threshold/economics tests

## Decisions Made

- Kept single SoT `economics.commercial_ai_cost.get` (Q2); tool-map-only alias for UI-SPEC name
- Threshold Owner save mutates Settings cache (process-local) — durable DB store deferred if needed later
- Executor returns entire aggregate dict (no field cherry-pick) so Finance binds one bag

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Executor full-bag return in Task 1**
- **Found during:** Task 1 (unskipped `test_commercial_aggregate_economics_get_tool`)
- **Issue:** Wave 0 stub required Gateway tool fields, but executor still hard-coded `ratio: None`
- **Fix:** Forward full aggregate bag from Task 1 so pytest acceptance stays green
- **Files modified:** `domain/tools/executors/domain_initiatives.py`
- **Verification:** `pytest tests/unit/test_commercial_aggregate.py -q` → 8 passed
- **Committed in:** `91dc0f4` (Task 1)

**2. [Rule 2 - Missing Critical] Threshold get/update tools for Finance save**
- **Found during:** Task 2 (D-18 / UI-SPEC tool-map)
- **Issue:** Aggregate read Settings threshold, but Finance save path had no Gateway tool
- **Fix:** Added `settings.commercial_ai_cost_ratio_threshold.get/update` + OPA/registry/capabilities/tool-map
- **Files modified:** executor, registry, OPA seed, capabilities, tool-map, service helpers
- **Verification:** registry resolves both tool ids; rg greps pass
- **Committed in:** `f8c521d` (Task 2)

---

**Total deviations:** 2 auto-fixed (1 blocking, 1 missing critical)
**Impact on plan:** Required for SPEC-13 acceptance and Finance readiness; no scope creep beyond plan optional threshold wiring.

## Issues Encountered

- Host Postgres on `:5434` unreachable from sandbox; verification re-run with full host permissions (`8 passed`).

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- Finance UI (07-10) can bind `ECONOMICS_COMMERCIAL_AI_COST_GET` / threshold tools
- Stop-loss / proposals (07-13) can consume `breach` + `ratio` from the same aggregate

## Self-Check: PASSED

- FOUND: `domain/initiatives/service.py`
- FOUND: `domain/tools/executors/domain_initiatives.py`
- FOUND: `apps/web/js/tool-map.js`
- FOUND: `tests/unit/test_commercial_aggregate.py`
- FOUND: commit `91dc0f4`
- FOUND: commit `f8c521d`
- VERIFY: `pytest tests/unit/test_commercial_aggregate.py -q` → 8 passed
- VERIFY: `rg economics.commercial_ai_cost.get` in executors + tool-map ≥ 2

---
*Phase: 07-autonomous-commercial-loop*
*Completed: 2026-09-25*
