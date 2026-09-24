---
phase: 05-shared-coding-kernel-m4
plan: 14
subsystem: owner-ui-coding
tags: [coding.html, gateway.js, preview, approvals-deeplink, ui-spec, uat]

requires:
  - phase: 05-shared-coding-kernel-m4
    provides: Gateway coding.* + preview.* + merge Approvals (05-08..05-13)
provides:
  - Owner /ui/coding.html (Задания) per UI-SPEC
  - LAN preview URL + TTL + Destroy; Approvals deep-link only
  - Global nav.coding on all Owner shells
affects:
  - 05-15 Nyquist / VALIDATION sign-off

tech-stack:
  added: []
  patterns:
    - "gatewayExecute + tool-map only; textContent / t() (T-05-14-01)"
    - "merge gate only while approval.get status=PENDING"
    - "previewPhase live|expired|destroyed after preview.destroy"

key-files:
  created:
    - apps/web/coding.html
    - apps/web/js/coding.js
    - scripts/seed_coding_demo.py
  modified:
    - apps/web/js/tool-map.js
    - apps/web/i18n/ru.json
    - apps/web/css/approvals.css
    - apps/web/index.html
    - apps/web/approvals.html
    - apps/web/initiatives.html
    - apps/web/agents.html
    - apps/web/policies.html
    - infra/ansible/inventory/group_vars/all/main.yml

key-decisions:
  - "Owner UAT approved after demo seed + UAT fixes (nav, merge gate, destroy UX)"
  - "DISABLE_WORKERS=false required for live coding.execute on Variant A"

patterns-established:
  - "Pattern: coding page never calls approval.approve / coding.merge.execute"
  - "Pattern: destroyed preview → explicit RU copy, hide live URL + Destroy"

requirements-completed: [CODE-01, CODE-02, CODE-03]

duration: ~120min
completed: 2026-09-24
---

# Phase 5 Plan 14: Owner Coding Jobs UI Summary

**/ui/coding.html (Задания) lists jobs, shows status, LAN preview+TTL+Destroy, and deep-links Approvals for pending merge — Owner UAT approved.**

## Performance

- **Duration:** ~120 min (incl. LAN deploy + UAT fixes)
- **Completed:** 2026-09-24
- **Tasks:** 2/2 (UI + human-verify)
- **Files modified:** 12+

## Accomplishments

- Jobs list/detail via `coding.job.list` / `coding.job.get`; preview via `preview.get` / `preview.destroy`.
- Merge pending → `/ui/approvals.html?id=` only while `approval.get` is PENDING.
- Destroy success shows explicit destroyed copy (no disabled button + live link).
- Nav «Задания» on index, approvals, initiatives, agents, policies.
- Demo seed script + `DISABLE_WORKERS=false` for live Core UAT.

## Task Commits

1. **Task 1: Owner Coding Jobs UI** - `0e21b7d` (feat)
2. **UAT polish:** nav agents/policies `7994bcd`; merge gate `759a4b7`; destroy UX `b087b88`; demo seed `09bda96`

## Owner UAT (Task 2)

| Check | Result |
|-------|--------|
| Job list visible | ✓ |
| Merge → Approvals deep-link; approve there | ✓ (gate hides when APPROVED) |
| Preview LAN URL + Destroy | ✓ (destroyed state clear) |
| Nav «Задания» on Owner shells | ✓ |
| No iframe / no approve on Coding | ✓ |

**Resume signal:** Owner confirmed «Теперь правильно» (2026-09-24).

## Deviations

- Extended nav to agents/policies (UI-SPEC five-link nav; plan allowed polish).
- Live Core needed `DISABLE_WORKERS=false` alongside `ENABLE_CODING_WORKERS=true`.

## Self-Check: PASSED

- [x] coding.html + coding.js + ru.json coding.*
- [x] Owner typed approval after UAT fixes
- [x] Ready for 05-15 Nyquist
