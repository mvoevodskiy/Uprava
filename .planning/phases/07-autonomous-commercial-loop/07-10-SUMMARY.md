---
phase: 07-autonomous-commercial-loop
plan: 10
subsystem: ui
tags: [finance, metrics, gateway, i18n, SPEC-17, AI-cost-ratio, proposals]

requires:
  - phase: 07-09
    provides: economics.commercial_ai_cost.get full §15.1 bag + threshold tools + tool-map
  - phase: 07-13
    provides: proposal.list/get Gateway + stop-loss hard-block
  - phase: 07-01
    provides: Wave 0 i18n finance stubs
provides:
  - Owner Finance page /ui/finance.html with MetricPanel (§15.1)
  - Threshold editor + stop-loss status + Approvals deep-link
  - finance.* RU dictionary + unskipped i18n tests
affects:
  - 07-11
  - 07-12
  - Owner Web nav

tech-stack:
  added: []
  patterns:
    - "Finance domain ops only via gatewayExecute (economics.* / settings threshold / proposal.*)"
    - "Metric null/absent → 0 display; Ratio never computed in browser (D-27/D-19)"
    - "Formula helpers as finance.metric.<id>Formula (JSON leaf conflict with .formula nest)"

key-files:
  created:
    - apps/web/finance.html
    - apps/web/js/finance.js
    - apps/web/js/nav.js
  modified:
    - apps/web/css/approvals.css
    - apps/web/i18n/ru.json
    - apps/web/approvals.html
    - apps/web/policies.html
    - apps/web/initiatives.html
    - apps/web/agents.html
    - apps/web/coding.html
    - apps/web/channels.html
    - apps/web/ceo-chat.html
    - apps/web/index.html
    - tests/unit/test_i18n_dictionary.py

key-decisions:
  - "Formula i18n keys use *Formula suffix — UI-SPEC .formula nest conflicts with string label leaves"
  - "Kill payments/outbound status not shown — flags not on economics/proposal Gateway bag (D-26 scope)"
  - "tool-map Finance entries reused from 07-09; Task 2 asserts presence in tests"

patterns-established:
  - "Stacked MetricPanel rows: label + always-numeric value + muted formula"
  - "Threshold percent ↔ bps conversion on client; server stores bps"
  - "Proposals deep-link approvals.html?id=<approval_id> only — no Approve on Finance"

requirements-completed: [SPEC-17]

duration: 4min
completed: 2026-09-25
---

# Phase 07 Plan 10: Finance UI Summary

**Owner Finance page with §15.1 MetricPanel, AI Cost Ratio threshold editor, stop-loss banner, and proposal→Approvals deep-links — all via gatewayExecute.**

## Performance

- **Duration:** 4 min
- **Started:** 2026-09-25T19:00:32Z
- **Completed:** 2026-09-25T19:04:27Z
- **Tasks:** 2/2
- **Files modified:** 14

## Accomplishments

- `/ui/finance.html` + `finance.js`: full §15.1 metric inventory (null→0), Ratio display, threshold save, stop-loss breach/hard-block, proposals list
- Nav «Финансы» on all Owner pages; MetricPanel CSS; `finance.*` + `enums.proposalType.*` RU keys
- i18n dictionary tests unskipped; tool-map economics/proposal/threshold bindings asserted

## Task Commits

Each task was committed atomically:

1. **Task 1: finance.html + finance.js MetricPanel (§15.1 inventory)** - `d98bb18` (feat)
2. **Task 2: tool-map + ru.json + i18n tests** - `78b2833` (test)

**Plan metadata:** (this SUMMARY commit)

## Files Created/Modified

- `apps/web/finance.html` — Finance page shell (token gate, metrics, threshold, stop-loss, proposals)
- `apps/web/js/finance.js` — MetricPanel + gatewayExecute (economics / threshold / proposal)
- `apps/web/js/nav.js` — Canonical Owner nav link order including Финансы
- `apps/web/css/approvals.css` — MetricPanel / stop-loss / proposal row styles
- `apps/web/i18n/ru.json` — `nav.finance`, `finance.*`, proposal enums
- `apps/web/*.html` — Nav link to finance.html
- `tests/unit/test_i18n_dictionary.py` — Unskipped finance key + page + tool-map tests

## Decisions Made

- Formula copy keys stored as `finance.metric.<id>Formula` because nested `finance.metric.<id>.formula` cannot coexist with string label leaves under the same path in `t()`
- Stop-loss kill payment/outbound lines omitted until Gateway exposes those flags on economics/proposal tools (UI-SPEC: show only if exposed)
- Reused 07-09 tool-map entries; no duplicate SoT for aggregate

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing Critical] Formula key nesting vs i18n `t()`**
- **Found during:** Task 1
- **Issue:** UI-SPEC lists `finance.metric.revenue` and `finance.metric.revenue.formula`; nested JSON cannot hold both a string label and a `.formula` child
- **Fix:** Labels at `finance.metric.<id>`; formulas at `finance.metric.<id>Formula`
- **Files modified:** `apps/web/i18n/ru.json`, `apps/web/js/finance.js`
- **Verification:** i18n tests green; MetricPanel renders formulas via `t()`
- **Committed in:** `d98bb18`

**2. [Rule 3 - Blocking] `nav.js` vs inline nav pattern**
- **Found during:** Task 1
- **Issue:** Plan listed `nav.js` but Owner pages use static `<nav>` markup (no shared renderer)
- **Fix:** Added `apps/web/js/nav.js` as canonical link inventory + updated every Owner HTML `<nav>` with Финансы
- **Files modified:** `apps/web/js/nav.js`, all `apps/web/*.html`
- **Verification:** `rg nav.finance apps/web/*.html` on all pages
- **Committed in:** `d98bb18`

**3. [Rule 2 - Missing Critical] Kill status not on Finance Gateway bag**
- **Found during:** Task 1 (threat/stop-loss render)
- **Issue:** UI-SPEC kill payments/outbound status needs Gateway exposure; D-26 limits Finance to economics/proposal/threshold tools
- **Fix:** Render breach + hard-block from aggregate `breach`; omit kill lines until flags are on that bag
- **Files modified:** `apps/web/js/finance.js`
- **Verification:** Stop-loss section shows ok/breach/hardBlock only
- **Committed in:** `d98bb18`

---

**Total deviations:** 3 auto-fixed (Rule 2×2, Rule 3×1)
**Impact on plan:** Correctness/i18n constraints only; SPEC-17 surface delivered.

## Issues Encountered

None beyond documented deviations.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

Finance UI ready for Owner UAT / dogfood against live Gateway. Remaining phase plans (07-11, 07-12) can assume `/ui/finance.html` exists.

## Self-Check: PASSED

- FOUND: `apps/web/finance.html`
- FOUND: `apps/web/js/finance.js`
- FOUND: `apps/web/js/nav.js`
- FOUND: commit `d98bb18`
- FOUND: commit `78b2833`
- VERIFY: `pytest tests/unit/test_i18n_dictionary.py -q` → 5 passed

---
*Phase: 07-autonomous-commercial-loop*
*Completed: 2026-09-25*
