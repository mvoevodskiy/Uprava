---
phase: 04-runtime-gateway-m2-m3
plan: 12
subsystem: infra, testing, ops
tags: [opa, rego, ansible, force-recreate, owner_gateway, gap_closure]

requires:
  - phase: 04-runtime-gateway-m2-m3
    provides: owner_gateway_domain_allow in policies/opa/uprava/authz.rego
  - phase: diagnostic DEBUG-04
    provides: Gap A root cause (stale OPA memory + mock-only CI)
provides:
  - Ansible --force-recreate opa on every core deploy after policies rsync
  - Ops Decision probe for Owner agent.list / approval.list
  - Real-Rego pytest (opa eval / docker opa:1.20.2) for owner_gateway allow path
affects: [UAT Gap A tests 4+6, Variant A deploy]

tech-stack:
  added: []
  patterns:
    - "Deploy: rsync policies then docker compose up -d --force-recreate opa (no Rego hot-reload)"
    - "CI Rego gate: subprocess opa eval or docker openpolicyagent/opa:1.20.2 against policies/opa"

key-files:
  created:
    - tests/unit/test_authz_rego_owner_gateway.py
  modified:
    - infra/ansible/roles/uprava_core/tasks/main.yml
    - docs/ops/opa-m1.md

key-decisions:
  - "Split Start API/OPA into force-recreate opa then up -d api (avoid unnecessary API recreate)"
  - "Real Rego eval prefers local opa binary, else pinned docker image 1.20.2; skip only if both missing"

patterns-established:
  - "Gap A regression net: unit test loads repo policies/opa, never opa_mock_transport"
  - "Ops probe: POST /v1/data/uprava/authz/decision from api container on compose network"

requirements-completed: [PLT-03]

duration: 3min
completed: 2026-09-21
---

# Phase 04 Plan 12: OPA force-recreate + real-Rego owner_gateway Summary

**Ansible deploy force-recreates OPA after policy rsync, ops doc adds Decision probe, and CI evaluates real `policies/opa` Rego for Owner `agent.list` / `approval.list` allow (Gap A).**

## Performance

- **Duration:** ~3 min
- **Started:** 2026-09-21T21:26:22Z
- **Completed:** 2026-09-21T21:29:25Z
- **Tasks:** 2/2
- **Files modified:** 3

## Accomplishments

- Deploy path cannot leave OPA on stale in-memory Rego after rsync (`--force-recreate opa`)
- Ops runbook documents recreate + live Decision probe for Owner domain tools
- Automated non-mock Rego coverage: Owner allow for `agent.list`/`approval.list`; agent without capability denied

## Task Commits

Each task was committed atomically:

1. **Task 1: Ansible force-recreate OPA + ops Decision probe** - `d36bf13` (feat)
2. **Task 2: Real-Rego test for owner_gateway_domain_allow** - `f7dcdbd` (test RED) → `604aa67` (feat GREEN)

**Plan metadata:** see final `docs(04-12): complete ...` commit

## Files Created/Modified

- `infra/ansible/roles/uprava_core/tasks/main.yml` — force-recreate opa, then start api
- `docs/ops/opa-m1.md` — force-recreate requirement + Decision probe samples
- `tests/unit/test_authz_rego_owner_gateway.py` — real Rego eval via opa/docker

## Decisions Made

- Prefer separate `up -d --force-recreate opa` then `up -d api` so API is not force-recreated unless needed
- Skip pytest only when neither `opa` nor `docker` is available; default expect docker in CI (image already present locally)

## Deviations from Plan

None - plan executed exactly as written.

## Issues Encountered

None. Parallel 04-11 agent touched UI/i18n only; this plan stayed on ansible/ops/test files.

## User Setup Required

None for CI. Live Variant A still needs Owner redeploy (or manual `--force-recreate opa`) and Decision probe to close UAT Gap A on the host.

## Known Stubs

None.

## Threat Flags

None — recreate + probe stay on compose network; 8181 remains unpublished (threat model T-04-12-*).

## TDD Gate Compliance

- RED: `f7dcdbd` — failing tests with `NotImplementedError` stub
- GREEN: `604aa67` — opa eval / docker wiring; 3 passed

## Next Phase Readiness

- Ready for UAT re-check of Gap A after deploy recreate + correct Owner Bearer
- 04-11 (auth UX) may complete in parallel; does not block this plan's artifacts

## Self-Check: PASSED

- FOUND: `infra/ansible/roles/uprava_core/tasks/main.yml` (force-recreate)
- FOUND: `docs/ops/opa-m1.md` (Decision probe)
- FOUND: `tests/unit/test_authz_rego_owner_gateway.py`
- FOUND: commits `d36bf13`, `f7dcdbd`, `604aa67`
