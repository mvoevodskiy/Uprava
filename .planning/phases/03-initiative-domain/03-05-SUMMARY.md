---
phase: 03-initiative-domain
plan: 05
subsystem: ui
tags: [i18n, static-html, owner-ui, initiatives, ru-json, approvals-migration]

requires:
  - phase: 03-initiative-domain
    provides: "Owner Bearer /initiatives + costs + economics + link APIs (03-04)"
provides:
  - "apps/web/i18n/ru.json Owner dictionary (D-19/D-20/D-21)"
  - "i18n.js boot + t() + data-i18n apply"
  - "/ui/initiatives.html list/create/card under Approvals tokens"
  - "Approvals/Policies/index migrated off English COPY literals"
  - "GET /pipeline-profiles for profile select"
affects:
  - 03-06
  - verify-work

tech-stack:
  added: []
  patterns:
    - "Zero user-facing literals — UpravaI18n.t / data-i18n only"
    - "Money: rubles UI → integer amount_minor; formatMoney display"
    - "textContent for names/errors (T-03-05 XSS)"

key-files:
  created:
    - apps/web/i18n/ru.json
    - apps/web/js/i18n.js
    - apps/web/initiatives.html
    - apps/web/js/initiatives.js
  modified:
    - apps/web/approvals.html
    - apps/web/policies.html
    - apps/web/index.html
    - apps/web/js/approvals.js
    - apps/web/css/approvals.css
    - apps/api/routes/initiatives.py
    - apps/api/schemas.py
    - storage/repositories/initiatives.py
    - tests/unit/test_i18n_dictionary.py

key-decisions:
  - "GET /pipeline-profiles added so profile <select> can load seeded IDs (D-07)"
  - "Reuse approvals.css tokens; extend select/stage/cost rows only"
  - "CLIENT_DELIVERY economics block only when type + linked project"

patterns-established:
  - "Owner pages: lang=ru, shared nav Approvals|Policies|Initiatives, UpravaI18n.boot before wire"
  - "Enum EN values in API; RU labels via enums.* keys (D-21)"

requirements-completed: [INIT-01, INIT-02, INIT-03, INIT-04, COST-01, COST-02, COST-03]

duration: 4min
completed: 2026-09-19
---

# Phase 3 Plan 05: Owner Initiatives UI + i18n Summary

**Static Initiatives list/create/card under `/ui` with mandatory `ru.json` dictionary law; Approvals/Policies/index migrated to the same i18n surface.**

## Performance

- **Duration:** 4 min
- **Started:** 2026-09-19T07:33:55Z
- **Completed:** 2026-09-19T07:37:58Z
- **Tasks:** 2/2
- **Files modified:** 13

## Accomplishments

- Shipped `ru.json` + `i18n.js` (`t()`, `data-i18n` / placeholder / aria-label boot)
- Migrated Approvals, Policies, and index off English `COPY` / literals; `html lang=ru`; nav includes Initiatives
- Built Initiatives master–detail UI: create (D-18 conditional `client_source`), profile/stages, costs (rubles→minor), CLIENT_DELIVERY economics, link-project
- Unskipped `test_i18n_dictionary.py` — required UI-SPEC keys present

## Task Commits

Each task was committed atomically:

1. **Task 1: ru.json + i18n.js + migrate Approvals/Policies/index** - `0ebc267` (feat)
2. **Task 2: Initiatives list/create/card static UI** - `4aee2ed` (feat)

**Plan metadata:** see final docs commit after STATE/ROADMAP update

## Files Created/Modified

- `apps/web/i18n/ru.json` — full Owner dictionary (nav, common, initiatives, enums, approvals, policies)
- `apps/web/js/i18n.js` — dictionary loader + apply + `t(key, vars)`
- `apps/web/initiatives.html` / `js/initiatives.js` — Owner Initiatives UI
- `apps/web/approvals.html` / `policies.html` / `index.html` / `js/approvals.js` — i18n migration
- `apps/web/css/approvals.css` — select + stage/cost row styles
- `apps/api/routes/initiatives.py` + schemas + repo — `GET /pipeline-profiles`
- `tests/unit/test_i18n_dictionary.py` — unskipped key-presence test

## Decisions Made

- Minimal `GET /pipeline-profiles` so the card/create profile select can bind seeded UUIDs without a profiles-only admin page (D-07)
- Money inputs accept comma/dot rubles; wire payloads use integer `*_minor` only (D-10)
- XSS: initiative names and API errors via `textContent` (T-03-05)

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing Critical] No list API for PipelineProfiles**
- **Found during:** Task 2
- **Issue:** UI-SPEC requires profile `<select>` of seeded profiles; Wave 3 API had only assign-by-id, no list
- **Fix:** Added `list_profiles` repo helper, `PipelineProfileOut`, `GET /pipeline-profiles` on initiatives router
- **Files modified:** `storage/repositories/initiatives.py`, `apps/api/schemas.py`, `apps/api/routes/initiatives.py`
- **Verification:** Router path registered; UI loads profiles after auth
- **Committed in:** `4aee2ed`

---

**Total deviations:** 1 auto-fixed (Rule 2)
**Impact on plan:** Unblocks profile assign without scope creep beyond Owner UI needs.

## Issues Encountered

None

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- Owner Initiatives UI ready for UAT / Wave 5 (03-06) verification
- Fail-closed gates green: no `COPY` in approvals.js; `test_i18n_dictionary` passes; `/ui/initiatives.html` present

## Threat Flags

None beyond plan threat model — new `GET /pipeline-profiles` is Owner Bearer read of seeded profiles (same trust boundary as other Owner GETs).

## Self-Check: PASSED

- FOUND: `apps/web/i18n/ru.json`, `apps/web/js/i18n.js`, `apps/web/initiatives.html`, `apps/web/js/initiatives.js`
- FOUND: commits `0ebc267`, `4aee2ed`
- FOUND: `pytest tests/unit/test_i18n_dictionary.py` → 1 passed

---
*Phase: 03-initiative-domain*
*Completed: 2026-09-19*
