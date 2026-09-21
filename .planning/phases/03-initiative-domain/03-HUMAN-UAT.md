---
status: complete
phase: 03-initiative-domain
source: [03-VERIFICATION.md]
started: 2026-09-19T07:47:11Z
updated: 2026-09-21T10:31:25Z
---

# Phase 3 — Human UAT

## Current Test

[testing complete]

## Tests

### 1. Initiatives Owner UI walkthrough
expected: Owner Bearer → `/ui/initiatives.html` — list; create all 5 types (`CLIENT_DELIVERY` + `client_source`); card profile/stages/cost/economics; `client_source` only for CLIENT_DELIVERY; cost form saves; economics margin for CD; nav Approvals | Policies | Initiatives
result: pass
notes: Owner confirmed 2026-09-21 after UX fixes (name visibility, list newest-first, cost list, 1:1 project link confirm, RU glossary/enums). Pagination+filter deferred to backlog 999.4.

### 2. RU copy check
expected: Approvals + Initiatives after i18n — no English user-facing leftovers; copy matches `apps/web/i18n/ru.json`
result: pass
notes: Owner confirmed RU copy / glossary / dictionary labels OK.

## Summary

total: 2
passed: 2
issues: 0
pending: 0

## How to run

1. API up (compose / Variant A); migrate head applied; Owner Bearer token.
2. Open `/ui/initiatives.html` (or via nav from Approvals).
3. Paste token → walk Test 1 flows.
4. Spot-check Approvals + Initiatives labels (Test 2).
5. Report results via `/gsd-verify-work` or update this file (`result: pass|fail` + notes).

Automated evidence already green: 41 unit + 13 integration; see `03-VERIFICATION.md`.
