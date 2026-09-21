---
phase: 04-runtime-gateway-m2-m3
plan: 03
subsystem: gateway
tags: [gateway, opa, idempotency, fastapi, pep]

requires:
  - phase: 04-runtime-gateway-m2-m3/02
    provides: GatewayIdempotency ORM + Settings.gateway_idempotency_retention_days
  - phase: 02-governance-kernel-m1
    provides: PolicyService fail-closed + Approvals + audit/outbox
provides:
  - POST /v1/gateway/execute in-process PEP (D-01/D-03/D-05)
  - Tool registry + stub/NOT_IMPLEMENTED executors
  - Owner identity resolve + Postgres idempotency begin/complete/purge (D-27..D-30)
  - PolicyService.evaluate_tool without path bypass (D-21)
  - Allowlist shrink: /agents and /projects no longer non-protected
affects:
  - 04-04 domain executors
  - 04-05 agent credentials identity
  - 04-09 §22 via Gateway
  - 04-10 410 + full M3 integration

tech-stack:
  added: []
  patterns:
    - "Shared gateway_execute() for HTTP + Runtime (no loopback)"
    - "UNIQUE idempotency + begin_nested race → in_progress"
    - "evaluate_tool never calls is_non_protected_path"

key-files:
  created:
    - domain/tools/registry.py
    - domain/tools/responses.py
    - domain/tools/identity.py
    - domain/tools/idempotency.py
    - domain/tools/pipeline.py
    - domain/tools/ops.py
    - domain/tools/executors/stubs.py
    - apps/api/routes/gateway.py
  modified:
    - apps/api/main.py
    - governance/policy_service.py
    - governance/protected_actions/registry.py
    - governance/permissions/capabilities.py
    - tests/unit/test_gateway_idempotency.py
    - tests/integration/test_gateway_m3.py
    - tests/unit/test_hard_kill.py

key-decisions:
  - "Smoke tools gateway.echo (R0 read) + gateway.echo_write (R2 write) for PEP/idempotency tests"
  - "D-28 purge wired via lifespan startup + domain.tools.ops.run_idempotency_retention_cleanup"
  - "PLT-03 left open — 410/domain executors still pending in later plans"
  - "FastAPI _IncludedRouter: route reachability asserted via OpenAPI paths"

patterns-established:
  - "GatewayResult unified statuses: ok|deny|approval_required|not_implemented|conflict|in_progress"
  - "Audit events gateway.execute.pre/post with payload_hash + secret redaction (D-31/D-32)"
  - "capabilities_for_subject Owner→actor caps; Agent stub empty until 04-05"

requirements-completed: []  # PLT-03 skeleton only; full boundary in 04-04..04-10

duration: 6min
completed: 2026-09-21
---

# Phase 4 Plan 03: Gateway pipeline + idempotency + evaluate_tool Summary

**In-process Tool Gateway PEP is live: `POST /v1/gateway/execute` with Owner identity, OPA `evaluate_tool`, write idempotency (replay/409), audit pre/post, and D-28 retention cleanup.**

## Performance

- **Duration:** 6 min
- **Started:** 2026-09-21T14:17:02Z
- **Completed:** 2026-09-21T14:23:29Z
- **Tasks:** 2/2
- **Files modified:** 14

## Accomplishments

- Registry catalogs Phase-4 domain/runtime/approval/policy/agent/§22 tools + coding/Telegram stubs as NOT_IMPLEMENTED; smoke echo tools enabled.
- Idempotency begin/complete against `core.gateway_idempotency`; concurrent in_progress raises; `purge_expired_idempotency` callable from lifespan.
- Allowlist no longer bypasses `/agents`|/projects`; Gateway never listed as non-protected; `evaluate_tool` has no path bypass.

## Task Commits

Each task was committed atomically:

1. **Task 1: Registry + responses + Owner identity + idempotency** - `c9caf5e` (feat)
2. **Task 2: Pipeline + evaluate_tool + allowlist shrink + mount router** - `7591e18` (feat)

**Plan metadata:** `cb900e1` (docs: complete plan)

## Files Created/Modified

- `domain/tools/registry.py` — ToolSpec catalog + `get_registry()`
- `domain/tools/responses.py` — unified GatewayResult shapes (D-01/D-04)
- `domain/tools/identity.py` — Owner Bearer → GatewaySubject (Agent TODO 04-05)
- `domain/tools/idempotency.py` — begin/complete/purge (D-27..D-28)
- `domain/tools/pipeline.py` — ordered `gateway_execute`
- `domain/tools/ops.py` — retention cleanup wrapper for lifespan/ops
- `domain/tools/executors/stubs.py` — echo + NOT_IMPLEMENTED factory
- `apps/api/routes/gateway.py` — `POST /v1/gateway/execute`
- `apps/api/main.py` — mount router + lifespan retention
- `governance/policy_service.py` — `evaluate_tool`
- `governance/protected_actions/registry.py` — allowlist shrink + `/ops/*`
- `governance/permissions/capabilities.py` — `capabilities_for_subject`
- Tests: unit idempotency green; integration missing-key 400 + write replay; hard_kill allowlist assertions updated

## Decisions Made

- Smoke write tool `gateway.echo_write` enables idempotency tests without SoT mutate.
- Retention cleanup runs at API lifespan startup (soft-fail) so D-28 is not dead code.
- Keep PLT-03 unchecked until 410 + domain executors land (lesson from 04-02).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Updated `test_hard_kill` allowlist assertions**
- **Found during:** Task 2 allowlist shrink
- **Issue:** Unit test still expected `/agents`|/projects` non-protected
- **Fix:** Assert False for those paths; add `/ops/*` and `/v1/gateway/execute` protected checks
- **Files modified:** `tests/unit/test_hard_kill.py`
- **Commit:** `7591e18`

**2. [Rule 3 - Blocking] Route path scrape vs FastAPI `_IncludedRouter`**
- **Found during:** Task 2 verify
- **Issue:** Plan's `getattr(r,'path') for r in app.routes` no longer sees included router paths
- **Fix:** Assert reachability via `app.openapi()['paths']` (equivalent acceptance)
- **Files modified:** none (verify adaptation only)
- **Commit:** n/a

## Auth Gates

None.

## Threat Flags

None beyond plan register (T-04-01..T-04-05 mitigated in identity/idempotency/evaluate_tool/audit redact).

## Known Stubs

- Domain/runtime/approval/policy/agent/§22/http executors → `not_implemented_executor` until later plans (`domain/tools/registry.py`)
- Agent Bearer resolution → 401 until 04-05 (`domain/tools/identity.py` TODO)
- Agent capabilities empty until 04-05 (`capabilities_for_subject`)

## Self-Check: PASSED

- FOUND: domain/tools/pipeline.py, registry.py, idempotency.py, identity.py, responses.py, ops.py, executors/stubs.py, apps/api/routes/gateway.py
- FOUND: commits c9caf5e, 7591e18
- Verified: OpenAPI has `/v1/gateway/execute`; `evaluate_tool` present; retention cleanup callable; unit idempotency + integration smoke green
