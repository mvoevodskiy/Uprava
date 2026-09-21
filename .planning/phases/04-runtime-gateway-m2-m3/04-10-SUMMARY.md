---
phase: 04-runtime-gateway-m2-m3
plan: 10
subsystem: gateway
tags: [opa, gateway, gone-410, platos, domain-tools, capabilities]

requires:
  - phase: 04-runtime-gateway-m2-m3/04
    provides: Live domain/approvals/policies ToolSpecs + executors
  - phase: 04-runtime-gateway-m2-m3/03
    provides: evaluate_tool + POST /v1/gateway/execute pipeline
provides:
  - OPA Rego Owner allow on Gateway domain tools (tool_id + risk + subject.type)
  - gateway_tools.seed.json risk metadata reference
  - Hard 410 Gone on former Owner domain JSON + /actions/request + /approvals/* + /policies/matrix*
  - Green gateway_allow_deny + gone_410 integration tests
affects:
  - 04-05 agent credentials (Agent deny still empty caps)
  - 04-08 Owner UI on Gateway
  - 04-09 §22 Gateway wrappers
  - test_governance_audit rewrite (deferred)

tech-stack:
  added: []
  patterns:
    - "OPA domain path: subject.type=owner + action.tool in gateway_domain_tools + action.risk R0|R1|R2"
    - "Hard 410 via raise_gone — no thin-proxy dual-run (D-35)"
    - "Health/version/ui + /audit/events + /ops/* stay direct (SPEC req 6 / RESEARCH Q1)"

key-files:
  created:
    - policies/opa/data/gateway_tools.seed.json
    - apps/api/routes/gone.py
    - .planning/phases/04-runtime-gateway-m2-m3/deferred-items.md
  modified:
    - policies/opa/uprava/authz.rego
    - policies/opa/uprava/authz_test.rego
    - governance/permissions/capabilities.py
    - apps/api/routes/api.py
    - apps/api/routes/initiatives.py
    - apps/api/routes/actions.py
    - apps/api/routes/approvals.py
    - apps/api/routes/policies.py
    - tests/integration/test_gateway_m3.py
    - tests/integration/test_api_m0.py
    - tests/integration/test_initiatives_m2.py
    - tests/integration/test_approvals_m1.py

key-decisions:
  - "Domain tools use embedded Rego set + seed JSON; do not expand §22 ACTION_TYPES (D-21)"
  - "OPA seed JSON omits _comment to avoid merge conflict with approval_matrix.seed.json under data/"
  - "project.create still via Core commands in tests — not a Gateway tool yet"
  - "main.py unchanged — existing routers already mount gone stubs"

patterns-established:
  - "gone.raise_gone(tool_hint=...) for retired REST"
  - "M0/M1/M2 tests: gateway_execute OR assert 410; ops stay direct"

requirements-completed: [PLT-03]

duration: 8min
completed: 2026-09-21
---

# Phase 4 Plan 10: OPA domain seed + 410 Gone Summary

**Domain JSON only via Gateway: OPA Owner allow on tool_id+risk+subject, hard 410 on former Owner CRUD /actions/request /approvals JSON, allow/deny + gone_410 green.**

## Performance

- **Duration:** 8 min
- **Started:** 2026-09-21T14:32:07Z
- **Completed:** 2026-09-21T14:40:05Z
- **Tasks:** 2/2
- **Files modified:** 15

## Accomplishments

- Extended `authz.rego` for Gateway domain tools (D-21/D-22/D-23); Owner allow R0/R1/R2; §22 matrix path preserved.
- Added `gateway_tools.seed.json` + Owner Gateway capabilities in `capabilities_for_subject`.
- Replaced retired REST handlers with hard 410; kept health/version and `/audit`/`/ops` direct.
- Unskipped and greened `gateway_allow_deny` + `gone_410`; rewrote M0/M1/M2 integration tests for Gateway/410.

## Task Commits

Each task was committed atomically:

1. **Task 1: OPA Rego seed + Owner capabilities** - `3012ff2` (feat)
2. **Task 2: 410 Gone + rewrite M0/M1/M2 tests + unskip allow/deny** - `599363c` (feat)

**Plan metadata:** `2b1c289` (docs: complete plan)

## Files Created/Modified

- `policies/opa/uprava/authz.rego` — Owner Gateway domain allow rules
- `policies/opa/data/gateway_tools.seed.json` — tool risk metadata reference
- `governance/permissions/capabilities.py` — Owner domain tool capabilities
- `apps/api/routes/gone.py` — 410 helper
- `apps/api/routes/{api,initiatives,actions,approvals,policies}.py` — 410 stubs
- `tests/integration/test_gateway_m3.py` — allow/deny + gone_410 live
- `tests/integration/test_{api_m0,initiatives_m2,approvals_m1}.py` — Gateway/410 rewrite

## Decisions Made

- Rego embeds `gateway_domain_tools` set (synced with seed JSON) so runtime does not depend on Data API PUT for domain tools.
- Seed JSON under `policies/opa/data/` cannot share `_comment` key with `approval_matrix.seed.json` (OPA merge error).
- `apps/api/main.py` left unchanged — routers already included.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] OPA data merge error on seed JSON**
- **Found during:** Task 1
- **Issue:** `gateway_tools.seed.json` `_comment` collided with `approval_matrix.seed.json` under OPA `data/` load
- **Fix:** Removed `_comment` from gateway seed; documented intent in Rego header
- **Files modified:** `policies/opa/data/gateway_tools.seed.json`
- **Committed in:** `3012ff2`

**2. [Rule 2 - Critical] M0/M2 tests need project without Gateway tool**
- **Found during:** Task 2
- **Issue:** No `project.create` ToolSpec after 410 on POST /projects
- **Fix:** Test helper seeds projects via `commands.create_project`; domain flows use Gateway
- **Files modified:** `tests/integration/test_initiatives_m2.py`
- **Committed in:** `599363c`

---

**Total deviations:** 2 auto-fixed (Rule 3 ×1, Rule 2 ×1)
**Impact on plan:** Necessary for OPA load + integration green; no scope creep into new production tools.

## Issues Encountered

None beyond deviations above.

## Known Stubs

- Runtime/agent/§22/external Gateway tools remain NOT_IMPLEMENTED (owned by later plans).
- Agent capabilities empty until 04-05.

## Deferred Issues

- `tests/integration/test_governance_audit.py` still calls retired REST — see `deferred-items.md`.

## Threat Flags

None beyond plan threat model (T-04-01/02/03 mitigated by evaluate_tool + hard 410 + default-deny Rego).

## Next Phase Readiness

- PLT-03 domain boundary closed for Owner JSON path.
- Ready for 04-05 (Agent credentials / deny), 04-08 UI on Gateway, 04-09 §22 tools.

## Self-Check: PASSED

- FOUND: `policies/opa/data/gateway_tools.seed.json`
- FOUND: `apps/api/routes/gone.py`
- FOUND: `3012ff2`, `599363c`
- Verified: `pytest … -k 'gateway_allow_deny or gone_410'` → 2 passed
