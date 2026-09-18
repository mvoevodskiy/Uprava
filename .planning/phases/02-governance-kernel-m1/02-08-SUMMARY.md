---
phase: 02-governance-kernel-m1
plan: 08
subsystem: infra
tags: [opa, ansible, compose, seed, startup, ops]

requires:
  - phase: 02-governance-kernel-m1
    provides: 02-03 OPA compose service + Settings.opa_url
  - phase: 02-governance-kernel-m1
    provides: 02-05 seed_approval_matrix + sync_enabled_matrix_to_opa
  - phase: 02-governance-kernel-m1
    provides: 02-07 Approvals UI StaticFiles mount (preserved)
provides:
  - Ansible OPA_URL + up -d api opa deploy path (D-01)
  - API lifespan idempotent §22 seed + OPA matrix sync (D-06, D-14)
  - docs/ops/opa-m1.md ops runbook (health, Data doc, D-15)
affects:
  - Phase 3+ deploys relying on seeded matrix SoT
  - PLT-02 runtime topology complete for M1

tech-stack:
  added: []
  patterns:
    - "Ansible starts api+opa after migrate; OPA_URL in core.env.j2"
    - "Startup seed commits DB SoT; OPA PUT best-effort with opa.sync_failed audit/outbox"
    - "Rego changes PR→redeploy only (D-15); no hot-reload"

key-files:
  created:
    - docs/ops/opa-m1.md
  modified:
    - infra/ansible/roles/uprava_core/templates/core.env.j2
    - infra/ansible/roles/uprava_core/tasks/main.yml
    - apps/api/main.py

key-decisions:
  - "Startup OPA sync soft-fails like promote/revoke — DB SoT retained; never fail-open"
  - "compose.prod.core.yml opa service unchanged from 02-03 (already pinned 1.20.2, no host :8181)"

patterns-established:
  - "lifespan _startup_seed_and_sync_opa before yield; StaticFiles /ui preserved"
  - "ops notes live under docs/ops/ for M1 OPA checks"

requirements-completed: [PLT-02]

duration: 2min
completed: 2026-09-18
---

# Phase 2 Plan 08: Ansible OPA Wiring + Startup Seed/Sync Summary

**Variant A deploy starts API+OPA with OPA_URL, idempotent §22 DB seed on lifespan, and ops runbook for OPA health/Data sync (D-01/D-06/D-14/D-15)**

## Performance

- **Duration:** 2 min
- **Started:** 2026-09-18T23:43:19Z
- **Completed:** 2026-09-18T23:45:13Z
- **Tasks:** 2/2
- **Files modified:** 4

## Accomplishments

- `core.env.j2` ships `OPA_URL=http://opa:8181`; Ansible `up -d api opa` after migrate
- FastAPI lifespan seeds §22 matrix into DB then PUTs OPA Data document; sync failure → `opa.sync_failed` audit/outbox (fail-closed decides)
- `docs/ops/opa-m1.md` covers health, Data verification, re-seed safety, fail-closed, PR→redeploy (no hot-reload)

## Task Commits

Each task was committed atomically:

1. **Task 1: Ansible + env OPA lifecycle** - `87963a4` (feat)
2. **Task 2: Startup seed/sync + ops doc** - `01acee8` (feat)

**Plan metadata:** see final docs commit on this SUMMARY

## Files Created/Modified

- `infra/ansible/roles/uprava_core/templates/core.env.j2` — OPA_URL + D-15 comment
- `infra/ansible/roles/uprava_core/tasks/main.yml` — Start API and OPA together
- `apps/api/main.py` — lifespan seed + sync (StaticFiles `/ui` preserved)
- `docs/ops/opa-m1.md` — M1 OPA ops runbook
- `infra/compose/compose.prod.core.yml` — unchanged (already correct from 02-03)

## Decisions Made

- Left compose opa service as delivered in 02-03; Task 1 only wired Ansible/env start path
- Startup sync mirrors promote/revoke soft-fail policy (DB SoT; eventual consistency via restart)

## Deviations from Plan

None - plan executed exactly as written.

## Issues Encountered

None

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- Phase 2 plans 02-01..02-08 complete — Variant A can run API+OPA with seeded matrix SoT
- Ready for phase verification (`/gsd-verify-work`) and next milestone/phase planning
- EDGE cutover (`infra/edge/CUTOVER.md`) remains Owner parallel work, not blocking M1 kernel

## Self-Check: PASSED

- FOUND: all key files on disk
- FOUND: commits `87963a4`, `01acee8`
- Acceptance: OPA_URL in core.env.j2; tasks start `api opa`; opa:1.20.2 pinned; lifespan seed+sync; ops doc present

---
*Phase: 02-governance-kernel-m1*
*Completed: 2026-09-18*
