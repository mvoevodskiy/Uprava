---
phase: 02-governance-kernel-m1
plan: 07
subsystem: ui
tags: [approvals, static-html, sessionStorage, bearer, fastapi-staticfiles, owner-ui]

requires:
  - phase: 02-governance-kernel-m1
    provides: 02-06 Owner Bearer Approvals/Policies APIs
provides:
  - Owner Approvals static Web UI at /ui (token gate, pending list, detail card)
  - Always-allow (scoped) + matrix Revoke UI (D-16/D-17)
  - FastAPI StaticFiles mount for apps/web
affects:
  - 02-08 startup seed
  - PLT-02 human UX
  - Phase 6 Telegram approvals (later channel)

tech-stack:
  added: []
  patterns:
    - "Zero-dep static HTML/CSS/vanilla JS under apps/web"
    - "sessionStorage Owner token + Authorization Bearer on all fetches"
    - "StaticFiles(html=True) mounted at /ui after API routers"

key-files:
  created:
    - apps/web/index.html
    - apps/web/approvals.html
    - apps/web/policies.html
    - apps/web/css/approvals.css
    - apps/web/js/auth.js
    - apps/web/js/approvals.js
  modified:
    - apps/api/main.py

key-decisions:
  - "Always-allow is an unchecked checkbox revealed only after successful Approve (D-16)"
  - "Revoke uses window.confirm; Reject uses inline reason panel + confirm (UI-SPEC)"
  - "API base paths are same-origin (/approvals, /policies/matrix) — UI served from API host"

patterns-established:
  - "UpravaAuth.apiFetch clears sessionStorage on 401 and fires uprava:unauthorized"
  - "UI-SPEC copy/colors/spacing tokens in approvals.css — no npm, no purple theme"

requirements-completed: [PLT-02]

duration: 9min
completed: 2026-09-18
status: complete
---

# Phase 2 Plan 07: Owner Approvals Static UI Summary

**Zero-dep Owner Approvals Web UI (sessionStorage Bearer, UI-SPEC tokens/copy) mounted at `/ui/` via FastAPI StaticFiles**

## Human verification

- **2026-09-19:** Owner approved browser flow. Promote scoped always-allow initially failed when OPA was down (500); fixed in `4bbff58` (DB SoT, OPA sync best-effort). Re-verified: Save scoped always-allow works.

## Performance

- **Duration:** 9 min
- **Started:** 2026-09-18T22:58:08Z
- **Completed:** 2026-09-18T23:07:23Z (auto tasks; human-verify pending)
- **Tasks:** 2/3 auto complete (Task 3 checkpoint)
- **Files modified:** 7

## Accomplishments

- Static Approvals page: token gate, pending list, detail card (Action → Resource → Constraints), Approve/Reject, post-approve scoped Always-allow
- Policies page: enabled autonomous matrix rows with Revoke permanent rule
- `/ui/` and `/ui/approvals.html` return 200 from live uvicorn; API `/health/live` still 200

## Task Commits

Each task was committed atomically:

1. **Task 1: Static Approvals + Policies UI per UI-SPEC** - `384f561` (feat)
2. **Task 2: Mount /ui StaticFiles in FastAPI** - `5d8e15b` (feat)
3. **Task 3: Owner browser verify Approvals card** - *awaiting Owner* (checkpoint:human-verify)

**Plan metadata:** pending until human-verify completes

## Files Created/Modified

- `apps/web/index.html` — redirects to approvals
- `apps/web/approvals.html` — pending list + detail card + token gate
- `apps/web/policies.html` — scoped always-allow matrix + Revoke
- `apps/web/css/approvals.css` — UI-SPEC colors/type/spacing
- `apps/web/js/auth.js` — sessionStorage + Bearer fetch helper
- `apps/web/js/approvals.js` — interaction contract (409/401/expired/in-flight)
- `apps/api/main.py` — StaticFiles mount at `/ui`

## Decisions Made

- Always-allow control is a checkbox (never default-checked), shown only after Approve succeeds
- Client rejects empty/wildcard promote scope; server remains authority
- Policies empty-state copy is matrix-specific (not reuse of pending empty strings)

## Deviations from Plan

None - plan executed exactly as written for auto tasks.

## Issues Encountered

None for Tasks 1–2. Task 3 blocked on Owner browser verification.

## Authentication Gates

None

## Known Stubs

None — UI wires to live `/approvals` and `/policies/matrix` APIs (empty states when no data).

## Threat Flags

None beyond plan threat model (sessionStorage XSS accepted for M1 LAN Owner tool).

## User Setup Required

None - no external service configuration required. Owner uses existing `OWNER_API_TOKEN`.

## Next Phase Readiness

- Auto delivery ready for Owner visual UAT at `http://127.0.0.1:8000/ui/approvals.html`
- After Owner types `approved`, finalize SUMMARY metadata commit and proceed to `02-08`
- Blocked on: Task 3 human-verify (do not invent browser results)

## Self-Check: PASSED

- FOUND: apps/web/approvals.html, apps/web/css/approvals.css, apps/web/js/approvals.js, apps/web/js/auth.js, apps/api/main.py
- FOUND commits: 384f561, 5d8e15b
- Automated: `/ui/` 200 + `/health/live` 200 (TestClient + live uvicorn)

---
*Phase: 02-governance-kernel-m1*
*Completed: 2026-09-18 (auto); human-verify pending*
