---
phase: 07-autonomous-commercial-loop
plan: 13
subsystem: economics
tags: [stop-loss, proposals, hard-block, kill-flags, gateway, approval, SPEC-14, SPEC-15]

requires:
  - phase: 07-01
    provides: Wave 0 stubs test_stop_loss / test_proposals
  - phase: 07-02
    provides: Settings commercial_external_spend_blocked + proposals table migration
  - phase: 07-09
    provides: commercial_ai_cost_aggregate ratio/breach + threshold_bps
provides:
  - Stop-loss evaluate on cost/payment writes + Core lifespan tick
  - Settings.commercial_external_spend_blocked → OPA kill_flags + Core hard_kill
  - Proposal entity scale|pivot|close|pause with Approval-gated execute
  - Gateway proposal.list/get/create/apply/execute for Finance (D-26)
affects:
  - 07-10
  - Finance UI deep-link
  - commercial outbound/payment denies on breach

tech-stack:
  added: []
  patterns:
    - "Stop-loss tick mirrors brief_tick_loop in FastAPI lifespan (D-20)"
    - "Q3 hard-block = Settings boolean + kill_flags + initiative soft_hold"
    - "Proposal create always approval_required; scale never auto"

key-files:
  created:
    - domain/economics/stop_loss.py
    - domain/proposals/models.py
    - domain/proposals/service.py
    - domain/tools/executors/proposals.py
  modified:
    - apps/api/main.py
    - apps/api/settings.py
    - governance/policy_service.py
    - policies/opa/uprava/authz.rego
    - policies/opa/data/gateway_tools.seed.json
    - domain/tools/registry.py
    - apps/web/js/tool-map.js
    - tests/integration/test_stop_loss.py
    - tests/integration/test_proposals.py

key-decisions:
  - "commercial_hard_budget_minor=0 disables spend cap; ratio breach still trips"
  - "Clear hard-block only via Owner-approved pause/close execute (clear_hard_block payload)"
  - "proposal.execute is alias of proposal.apply for Finance callers"

patterns-established:
  - "evaluate_commercial_stop_loss idempotent while PENDING Approval exists"
  - "soft_hold commercial Initiatives/Projects pending Owner decision"
  - "Gateway proposal.create → approval_required → approve → proposal.apply"

requirements-completed: [SPEC-14, SPEC-15]

duration: 8min
completed: 2026-09-25
---

# Phase 07 Plan 13: Stop-loss + Proposal Gateway Summary

**Stop-loss hard-block via Settings/OPA kill_flags with pause Proposal→Approval, plus proposal.* Gateway tools for scale/pivot/close (Finance-ready).**

## Performance

- **Duration:** 8 min
- **Started:** 2026-09-25T18:52:23Z
- **Completed:** 2026-09-25T18:59:50Z
- **Tasks:** 2/2
- **Files modified:** 20

## Accomplishments

- Ratio/hard-budget breach flips `commercial_external_spend_blocked`, soft-holds commercial portfolio, creates pause Proposal + PENDING Approval
- Lifespan `start_stop_loss_tick_task` + write hooks on cost attribution and payment confirm
- Proposal domain + Gateway `proposal.list|get|create|apply|execute`; scale always Approval-gated
- Wave 0 stubs unskipped — stop_loss + proposals integration tests green

## Task Commits

Each task was committed atomically:

1. **Task 1: Stop-loss tick + hard-block (Q3)** - `4c65027` (feat)
2. **Task 2: Proposal entity + proposal.* Gateway + unskip** - `042b2eb` (feat)

**Plan metadata:** docs(07-13) SUMMARY commit on `main`

## Files Created/Modified

- `domain/economics/stop_loss.py` — evaluate + lifespan tick
- `domain/proposals/` — ORM + create/list/get/execute + soft-hold helpers
- `domain/tools/executors/proposals.py` — Gateway executors
- `apps/api/main.py` — stop-loss tick beside brief
- `apps/api/settings.py` — `commercial_hard_budget_minor`
- `governance/policy_service.py` — kill_flags + hard_kill for spend block
- `policies/opa/uprava/authz.rego` — killed rules + gateway tool ids
- `policies/opa/data/gateway_tools.seed.json` — proposal.* seeds
- `apps/web/js/tool-map.js` — Finance PROPOSAL_* aliases
- `tests/integration/test_stop_loss.py` / `test_proposals.py` — unskipped

## Decisions Made

- Kept Q3 storage as Settings boolean mirrored into OPA `kill_flags.commercial_external_spend_blocked`
- Spend hard budget optional (`0` = off); breach also from aggregate `breach` (ratio)
- Minimal proposals domain landed in Task 1 so stop-loss can create pause/close (Rule 2)

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing Critical] Proposals domain in Task 1**
- **Found during:** Task 1 (stop-loss must create Proposal + Approval)
- **Issue:** Plan listed proposals files only under Task 2, but D-21 path requires Proposal SoT on breach
- **Fix:** Created `domain/proposals` models/service in Task 1; Task 2 added Gateway executors
- **Files modified:** `domain/proposals/*`
- **Verification:** `pytest tests/integration/test_stop_loss.py -q` → 2 passed
- **Committed in:** `4c65027` (Task 1)

**2. [Rule 1 - Bug] Stale PENDING proposals polluted override test**
- **Found during:** Task 1 clear-after-approve test
- **Issue:** Idempotent find_open returned prior-test proposals with already-APPROVED Approvals
- **Fix:** Join Approval.status=PENDING; cancel stale opens in test; `force` + initiative_id targeting
- **Files modified:** `domain/proposals/service.py`, `domain/economics/stop_loss.py`, tests
- **Verification:** both stop_loss tests green
- **Committed in:** `4c65027` (Task 1)

**3. [Rule 1 - Bug] MissingGreenlet on proposal_to_dict after flush**
- **Found during:** Task 2 Gateway create/apply
- **Issue:** expired `updated_at` triggered lazy IO outside greenlet
- **Fix:** read from `__dict__` + refresh after flush; dict before commit in executors
- **Files modified:** `domain/proposals/service.py`, `domain/tools/executors/proposals.py`
- **Verification:** `pytest tests/integration/test_proposals.py -q` → 2 passed
- **Committed in:** `042b2eb` (Task 2)

---

**Total deviations:** 3 auto-fixed (1× Rule 2, 2× Rule 1)
**Impact on plan:** Necessary for SPEC-14/15 correctness; no scope creep beyond plan must-haves.

## Issues Encountered

None beyond auto-fixed deviations above.

## User Setup Required

None — uses existing Settings/OPA; no new secrets.

## Next Phase Readiness

- Finance UI (07-10) can `gatewayExecute` `proposal.list` / `proposal.get` via tool-map
- Hard-block deny path ready for commercial outbound/payment tools when breached

## Self-Check: PASSED

- FOUND: `domain/economics/stop_loss.py`
- FOUND: `domain/proposals/service.py`
- FOUND: `domain/tools/executors/proposals.py`
- FOUND: `4c65027` (Task 1)
- FOUND: `042b2eb` (Task 2)
- VERIFY: `pytest tests/integration/test_stop_loss.py tests/integration/test_proposals.py -q` → 4 passed
- VERIFY: `rg proposal\.(list|get)` in domain/tools + tool-map ≥ 2
