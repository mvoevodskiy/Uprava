---
phase: 03-initiative-domain
plan: 01
subsystem: testing
tags: [pytest, nyquist, wave-0, initiatives, cost-attributions, i18n]

requires:
  - phase: 02-governance-approvals
    provides: "pytest harness, ASGI AsyncClient + auth_headers pattern (M0/M1)"
provides:
  - "Wave 0 skipped unit stubs for enums, commercial D-12, profile materialize, i18n keys"
  - "Wave 0 skipped integration stubs for INIT/COST API behaviors"
  - "03-VALIDATION.md wave_0_complete: true (nyquist_compliant still false)"
affects:
  - 03-02
  - 03-03
  - 03-04
  - 03-05
  - 03-06

tech-stack:
  added: []
  patterns:
    - "pytest.mark.skip(reason=\"M2 Wave 0 stub — unskip in later plan\") for red→green targets"
    - "Integration stubs bootstrap OWNER_API_TOKEN/DATABASE_URL before create_app import"

key-files:
  created:
    - tests/unit/test_initiative_enums.py
    - tests/unit/test_commercial_aggregate.py
    - tests/unit/test_profile_materialize.py
    - tests/unit/test_i18n_dictionary.py
    - tests/integration/test_initiatives_m2.py
  modified:
    - .planning/phases/03-initiative-domain/03-VALIDATION.md

key-decisions:
  - "No production modules — stubs only encode D-12 / INIT / COST behaviors for later unskip"
  - "Requirements INIT/COST remain open until implementation waves; Wave 0 does not mark them complete"

patterns-established:
  - "Skip reason string shared across unit and integration M2 stubs"
  - "i18n stub flattens nested ru.json keys and asserts UI-SPEC minimum key set"

requirements-completed: []  # Wave 0 stubs only; INIT-01..04 / COST-01..03 delivered in later plans

duration: 2min
completed: 2026-09-19
---

# Phase 3 Plan 01: Wave 0 Nyquist stubs Summary

**Skipped pytest stubs for initiative enums, D-12 commercial exclusion, profile materialize, i18n keys, and M2 integration — VALIDATION Wave 0 marked complete.**

## Performance

- **Duration:** 2 min
- **Started:** 2026-09-19T07:10:25Z
- **Completed:** 2026-09-19T07:12:30Z
- **Tasks:** 2/2
- **Files modified:** 6

## Accomplishments

- Four unit stub modules with named skipped cases covering INIT-01..03, COST-01..02, D-06, D-12, UI-SPEC keys
- Integration stub module with 8 skipped tests (CRUD types, client_source, parent isolation, costs, commercial, economics, link-initiative, M0 coexistence)
- `03-VALIDATION.md`: `wave_0_complete: true`, stub paths ✅, `nyquist_compliant: false`

## Task Commits

Each task was committed atomically:

1. **Task 1: Unit Nyquist stubs (enums, aggregate, profile, i18n)** - `473e534` (test)
2. **Task 2: Integration stub + VALIDATION map** - `4f5b6bd` (test)

**Plan metadata:** `e30af87` (docs: complete plan)

## Files Created/Modified

- `tests/unit/test_initiative_enums.py` — five skipped enum/client_source/cost-kind cases
- `tests/unit/test_commercial_aggregate.py` — D-12 membership + ratio null stubs
- `tests/unit/test_profile_materialize.py` — assign / replace stages stubs
- `tests/unit/test_i18n_dictionary.py` — required ru.json key set stub
- `tests/integration/test_initiatives_m2.py` — eight skipped M2 API stubs + M0 harness mirror
- `.planning/phases/03-initiative-domain/03-VALIDATION.md` — Wave 0 complete flags and map

## Decisions Made

- Did **not** call `requirements.mark-complete` for INIT/COST IDs — stubs are red→green targets only; requirements stay open until implementation plans
- Shared skip reason: `M2 Wave 0 stub — unskip in later plan`

## Deviations from Plan

None - plan executed exactly as written.

## Issues Encountered

None — system `pytest` missing; used `.venv/bin/pytest` (existing project venv).

## User Setup Required

None

## Known Stubs

All test bodies intentionally skipped until later waves:

| File | Stub | Reason |
|------|------|--------|
| `tests/unit/test_initiative_enums.py` | imports `domain.initiatives.*` | Domain not implemented yet |
| `tests/unit/test_commercial_aggregate.py` | `COMMERCIAL_TYPES` / aggregate | Domain not implemented yet |
| `tests/unit/test_profile_materialize.py` | `materialize_profile_stages` | Domain not implemented yet |
| `tests/unit/test_i18n_dictionary.py` | asserts `apps/web/i18n/ru.json` | Wave 4 i18n |
| `tests/integration/test_initiatives_m2.py` | all API behaviors | Routes/domain Waves 1–5 |

Intentional — Wave 0 goal is stub presence + green suite with skips.

## Threat Flags

None — no new network endpoints, auth paths, or schema changes; test-only surface matching plan threat model T-03-01..05 (stubs encode mitigations).

## Next Phase Preview

Plans 03-02+ implement schema/domain and unskip these stubs toward `nyquist_compliant: true` in Wave 5.

## Self-Check: PASSED

- All five stub modules + VALIDATION.md + SUMMARY.md present
- Commits `473e534`, `4f5b6bd` present on main
