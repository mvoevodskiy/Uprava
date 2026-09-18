---
phase: 02-governance-kernel-m1
plan: 03
subsystem: infra
tags: [opa, rego, compose, policy, kill-flags, default-deny]

requires:
  - phase: 02-governance-kernel-m1
    provides: 02-01 Wave 0 stubs + 02-02 governance schema (matrix SoT path)
provides:
  - package uprava.authz Rego default-deny + kill_flags (D-04 OPA layer)
  - §22 approval_matrix.seed.json reference shape (16 action_types)
  - OPA compose service openpolicyagent/opa:1.20.2 on uprava_core
  - Settings.opa_url / OPA_URL env contract (SSRF-safe)
affects:
  - 02-04 PolicyClient / PolicyService
  - 02-08 Ansible OPA_URL + deploy start
  - PLT-02

tech-stack:
  added:
    - openpolicyagent/opa:1.20.2 (compose service)
  patterns:
    - "Mount Rego volume :ro; matrix via Data API PUT (D-14/D-15)"
    - "OPA listen :8181 compose-network only — no host publish"
    - "opa_url from Settings/env only (T-02-05)"

key-files:
  created:
    - policies/opa/uprava/authz.rego
    - policies/opa/uprava/authz_test.rego
    - policies/opa/data/approval_matrix.seed.json
  modified:
    - compose.dev.yml
    - infra/compose/compose.prod.core.yml
    - apps/api/settings.py
    - .env.example

key-decisions:
  - "approval_required rows return allow=true + approval_required=true (Core gate continues; Approval SoT)"
  - "kill_flags map Settings.disable_* to §22 action classes in Rego (D-04 defense-in-depth)"
  - "OPA not published on host 8181 (Open Q3 RESOLVED)"

patterns-established:
  - "policies/opa/ layout: uprava/*.rego + data/*.seed.json (seed ≠ live SoT)"
  - "Compose opa healthcheck via /opa version; API depends_on opa healthy in prod"

requirements-completed: []  # PLT-02 on PLAN for traceability; not complete until PolicyService + Approvals wired green

duration: 6min
completed: 2026-09-18
---

# Phase 2 Plan 03: OPA Rego + Compose + opa_url Summary

**OPA 1.20.2 on uprava_core with default-deny Rego (kill_flags D-04) and Settings.opa_url from env**

## Performance

- **Duration:** 6 min
- **Started:** 2026-09-18T22:11:31Z
- **Completed:** 2026-09-18T22:17:20Z
- **Tasks:** 2/2
- **Files modified:** 7

## Accomplishments

- `package uprava.authz` default-deny decision; matrix-driven autonomous vs approval_required; capability gate (D-08); no health allow rules (D-09)
- D-04 OPA layer: `input.kill_flags` denies external-write / financial / outbound / deploy / self-mod / worker classes before matrix allow
- Compose `opa` service pinned `openpolicyagent/opa:1.20.2`, policies volume `:ro`, no host `:8181`; prod API `OPA_URL=http://opa:8181`

## Task Commits

Each task was committed atomically:

1. **Task 1: Rego authz package + seed JSON shape** - `32d40b8` (feat)
2. **Task 2: Compose OPA service + Settings.opa_url** - `b2cb968` (feat)

**Plan metadata:** `7f8eb2e` (docs: complete plan)

## Files Created/Modified

- `policies/opa/uprava/authz.rego` — decision rule + kill_flags mapping comments
- `policies/opa/uprava/authz_test.rego` — missing-row deny + kill_flags deny + capability empty deny
- `policies/opa/data/approval_matrix.seed.json` — full §22 snake_case action_type set (16 rows)
- `compose.dev.yml` — opa on `uprava_core` (postgres/redis joined same network)
- `infra/compose/compose.prod.core.yml` — opa + API `OPA_URL` + `depends_on`
- `apps/api/settings.py` — `opa_url` field
- `.env.example` — `OPA_URL` documentation

## Decisions Made

- Tech Spec §43 mapping: `approval_required` → `allow=true` so Core can create Approval / wait FSM
- Seed JSON is document shape keyed by `action_type` (matches `data.uprava.approval_matrix[tool]`); DB remains SoT (D-14)
- Host port 8181 unpublished in both compose files (config constraint)

## Deviations from Plan

None - plan executed exactly as written.

**Total deviations:** 0 auto-fixed. **Impact:** none.

## Threat Flags

None — surfaces match plan threat model (default-deny, :ro mount, no host publish, opa_url from env only).

## Known Stubs

None that block this plan's goal (OPA topology + Rego + config). PolicyClient / matrix DB seed loader remain later plans.

## Verification Results

- `opa test /policies` (image 1.20.2): **4/4 PASS**
- Seed JSON action keys (excl. `_comment`): **16** (≥15)
- Compose: opa image pin present; no `ports` on opa service
- `Settings().opa_url` present via `.venv`

## Self-Check: PASSED

- FOUND: `policies/opa/uprava/authz.rego`
- FOUND: `policies/opa/uprava/authz_test.rego`
- FOUND: `policies/opa/data/approval_matrix.seed.json`
- FOUND: commit `32d40b8`
- FOUND: commit `b2cb968`

## Next Phase Readiness

Ready for **02-04-PLAN.md** (PolicyClient + PolicyService against OPA_URL).

---
*Phase: 02-governance-kernel-m1*
*Completed: 2026-09-18*
