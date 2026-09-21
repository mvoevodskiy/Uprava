---
phase: 04-runtime-gateway-m2-m3
plan: 05
subsystem: auth
tags: [agent-credentials, bearer, sha256, opa, capabilities, gateway, D-14]

requires:
  - phase: 04-runtime-gateway-m2-m3
    provides: gateway_idempotency + agent_credentials schema (0004); Gateway pipeline; OPA domain seed
provides:
  - per-Agent credential issue/revoke/list tools (hash-at-rest)
  - Gateway subject.type=agent via SHA-256 lookup
  - Agent capability allowlist + OPA agent_gateway_domain_allow
  - agent_deny integration green
affects: [04-06 cost, 04-07 runtime D-14 Task agent credential, 04-08 Agents UI]

tech-stack:
  added: []
  patterns: [Owner-first then Agent hash identity, secrets.token_urlsafe + sha256 hex, capability-aware OPA mock]

key-files:
  created:
    - domain/tools/executors/agent_credentials.py
    - tests/unit/test_agent_credentials.py
  modified:
    - domain/tools/identity.py
    - domain/tools/registry.py
    - apps/api/auth.py
    - governance/permissions/capabilities.py
    - policies/opa/uprava/authz.rego
    - tests/conftest.py
    - tests/integration/test_gateway_m3.py

key-decisions:
  - "D-14: every credential row has agent_id FK; Runtime (04-07) must use Task's agent credential, not a shared token"
  - "Identity order: exact Owner Bearer match first, else active Agent token_hash lookup (D-16)"
  - "Agent caps: runtime.* + http.get_allowlisted + selected task reads; deny credential/policy tools (D-22)"

patterns-established:
  - "Issue returns plaintext once under key token (audit redacts); DB stores token_hash only"
  - "OPA mock mode capability mirrors Rego tool∈caps for Agent principals"

requirements-completed: [PLT-03]

duration: 5min
completed: 2026-09-21
---

# Phase 4 Plan 05: Agent credentials Summary

**Per-Agent opaque credentials (hash-at-rest, D-14 FK) with Gateway subject.type=agent and OPA deny on Owner-only tools.**

## Performance

- **Duration:** 5 min
- **Started:** 2026-09-21T14:41:48Z
- **Completed:** 2026-09-21T14:47:24Z
- **Tasks:** 2
- **Files modified:** 9

## Accomplishments

- Owner issues Agent credentials via `agent.credential.issue` — plaintext once; DB stores SHA-256 + `agent_id` FK (D-13/D-14/D-15).
- Gateway resolves Agent Bearer → `subject.type=agent` / `id=agent_id`; revoked tokens → 401 (D-16).
- Agent capabilities exclude credential issue/revoke and policy tools; `agent_deny` integration green (D-22).

## Task Commits

1. **Task 1 (RED):** `752f45c` — test(04-05): add failing tests for agent credentials
2. **Task 1 (GREEN):** `2dbd9fa` — feat(04-05): implement per-Agent credentials + identity resolve
3. **Task 2:** `f15b10f` — feat(04-05): Agent capabilities + OPA deny + unskip agent_deny

**Plan metadata:** `f7a1b05` (docs: complete plan)

## Files Created/Modified

- `domain/tools/executors/agent_credentials.py` — issue/revoke/list executors + `hash_agent_token`
- `domain/tools/identity.py` — Owner-first then Agent hash resolve
- `domain/tools/registry.py` — wire agent.* live executors
- `apps/api/auth.py` — docstring: Gateway identity vs require_owner
- `governance/permissions/capabilities.py` — `_AGENT_GATEWAY_CAPABILITIES`
- `policies/opa/uprava/authz.rego` — `agent_gateway_domain_allow`
- `tests/unit/test_agent_credentials.py` — unit coverage
- `tests/conftest.py` — `issue_agent_token`, capability OPA mock
- `tests/integration/test_gateway_m3.py` — unskipped `test_agent_deny`

## Decisions Made

- **D-14 cited:** Credential is always per-Agent via FK; Runtime will load the Task's agent credential later (04-07), never a global shared token.
- Identity resolve order locked: Owner exact match → Agent active hash → 401.
- Capability mock mode added so integration tests exercise D-22 without live OPA.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical functionality] Capability-aware OPA mock**
- **Found during:** Task 2 (`agent_deny`)
- **Issue:** Existing `allow` mock always allows, so Agent deny on Owner-only tools could not be verified in ASGI tests.
- **Fix:** Added `capability` mock mode mirroring Rego (owner + non-empty caps allow; agent allow iff `tool ∈ caps`).
- **Files modified:** `tests/conftest.py`
- **Verification:** `pytest … -k agent_deny` green
- **Committed in:** `2dbd9fa` / used by `f15b10f`

**Total deviations:** 1 auto-fixed (Rule 2)
**Impact on plan:** Necessary for correct integration verification; no scope creep.

## Issues Encountered

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- Ready for **04-06** (cost) and **04-07** (Runtime must present Task agent credential per D-14).
- **04-08** Agents UI can call issue/revoke/list tools.
- Soft-fail OPA lifespan unchanged; sync seed optional for live OPA (`agent_gateway_domain_allow` in Rego).

## Self-Check: PASSED

- FOUND: `domain/tools/executors/agent_credentials.py`
- FOUND: `tests/unit/test_agent_credentials.py`
- FOUND: `04-05-SUMMARY.md` (this file)
- FOUND commits: `752f45c`, `2dbd9fa`, `f15b10f`
- VERIFY: `pytest tests/unit -q -k 'credential or agent'` → 6 passed
- VERIFY: `pytest tests/integration/test_gateway_m3.py -q -k agent_deny` → 1 passed

---
*Phase: 04-runtime-gateway-m2-m3*
*Completed: 2026-09-21*
