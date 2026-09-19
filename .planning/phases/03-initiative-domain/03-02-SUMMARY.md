---
phase: 03-initiative-domain
plan: 02
subsystem: database
tags: [alembic, sqlalchemy, initiatives, pipeline-profiles, cost-attributions, seed]

requires:
  - phase: 03-initiative-domain
    provides: "Wave 0 Nyquist stubs (03-01)"
  - phase: 02-governance-approvals
    provides: "Alembic 0002 pattern, lifespan seed soft-fail, check_*_tables scripts"
provides:
  - "Alembic 0003_initiative_domain at head (expand-only)"
  - "ORM Initiative, PipelineProfile, InitiativeStage, CostAttribution + Project economics"
  - "domain/initiatives enums + COMMERCIAL_TYPES + validators"
  - "Idempotent OWNER_DIRECTED / CLIENT_DELIVERY PipelineProfile seed with stages[]"
affects:
  - 03-03
  - 03-04
  - 03-05
  - 03-06

tech-stack:
  added: []
  patterns:
    - "TEXT + named CheckConstraint enums (no PG ENUM) per ADR-020 / RESEARCH Pattern 1"
    - "Insert-missing-only seed by unique code (mirror approval_matrix seed)"
    - "Lifespan soft-fail for PipelineProfile seed so API starts if tables lag"

key-files:
  created:
    - domain/initiatives/__init__.py
    - domain/initiatives/enums.py
    - domain/initiatives/seed_profiles.py
    - storage/migrations/versions/0003_initiative_domain.py
    - scripts/check_initiative_tables.py
  modified:
    - storage/db/models.py
    - apps/api/main.py

key-decisions:
  - "spent_minor column default 0 only — cost_attributions remain SoT (no dual-write)"
  - "Seed embeds §15A/§15B flags plus explicit stages[] for materialization (A1)"
  - "PipelineProfile seed soft-fails at lifespan independently of §22/OPA seed"

patterns-established:
  - "Named ck_* CheckConstraints on initiatives / cost_attributions / projects.acceptance_status"
  - "scripts/check_initiative_tables.py mirrors check_governance_tables.py + invokes seed"

requirements-completed: [INIT-01, INIT-02, INIT-03, INIT-04, COST-01, COST-03]

duration: 4min
completed: 2026-09-19
---

# Phase 3 Plan 02: Initiative schema + seed Summary

**Expand-only Alembic 0003, SQLAlchemy models/enums, and idempotent OWNER_DIRECTED/CLIENT_DELIVERY PipelineProfile seed with stages[] — live DB at head.**

## Performance

- **Duration:** 4 min
- **Started:** 2026-09-19T07:15:31Z
- **Completed:** 2026-09-19T07:18:54Z
- **Tasks:** 3/3
- **Files modified:** 7

## Accomplishments

- Domain StrEnums (`InitiativeType`, `ClientSource`, `CostKind`, `AcceptanceStatus`) + `COMMERCIAL_TYPES` (D-12) and validators
- Four new core tables + Project economics columns with named CHECKs; migrate applied to compose.dev Postgres
- Seed two profiles (§15A/§15B + `stages[]`); lifespan + check script idempotent

## Task Commits

Each task was committed atomically:

1. **Task 1: Domain enums + ORM models** - `c070fb7` (feat)
2. **Task 2: Alembic 0003 expand migration** - `5c3f70a` (feat)
3. **Task 3: Seed profiles + migrate** - `6a5ea7e` (feat)

**Plan metadata:** see final docs commit on main after this SUMMARY

## Files Created/Modified

- `domain/initiatives/enums.py` — enums, COMMERCIAL_TYPES, validators
- `domain/initiatives/__init__.py` — re-exports
- `domain/initiatives/seed_profiles.py` — insert-missing OWNER_DIRECTED / CLIENT_DELIVERY
- `storage/db/models.py` — PipelineProfile, Initiative, InitiativeStage, CostAttribution; Project expand
- `storage/migrations/versions/0003_initiative_domain.py` — expand-only DDL
- `scripts/check_initiative_tables.py` — assert tables + seed ≥2 profiles with stages
- `apps/api/main.py` — lifespan soft-fail `seed_profiles`

## Decisions Made

- No dual-write to `spent_minor` — column present default 0; attributions are SoT
- Seed does not overwrite existing profile `config` on re-run
- Lifespan profile seed is soft-fail (log warning) so API can start if schema lag

## Deviations from Plan

None - plan executed exactly as written.

## Issues Encountered

None — compose.dev Postgres already healthy; `make migrate` applied 0003 cleanly.

## User Setup Required

None

## Known Stubs

None in production code for this plan. Wave 0 test stubs remain skipped until later waves (intentional).

## Threat Flags

None — surface matches plan threat model (CHECK constraints T-03-01/02/04; no new network endpoints).

## Next Phase Preview

Wave 2 `03-03-PLAN.md` — domain services (create, profile materialize, cost write, commercial aggregate).

## Self-Check: PASSED

- All created/modified files present
- Commits `c070fb7`, `5c3f70a`, `6a5ea7e` present on main
- `make migrate` + `scripts/check_initiative_tables.py` exit 0
