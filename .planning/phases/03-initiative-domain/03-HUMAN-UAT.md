---
status: partial
phase: 03-initiative-domain
source: [03-VERIFICATION.md]
started: 2026-09-19T07:47:11Z
updated: 2026-09-19T07:50:00Z
---

# Phase 3 — Human UAT

## Current Test

[awaiting human testing]

## Tests

### 1. Initiatives Owner UI walkthrough
expected: Owner Bearer → `/ui/initiatives.html` — list; create all 5 types (`CLIENT_DELIVERY` + `client_source`); card profile/stages/cost/economics; `client_source` only for CLIENT_DELIVERY; cost form saves; economics margin for CD; nav Approvals | Policies | Initiatives
result: [pending]

### 2. RU copy check
expected: Approvals + Initiatives after i18n — no English user-facing leftovers; copy matches `apps/web/i18n/ru.json`
result: [pending]

## Summary

total: 2
passed: 0
issues: 0
pending: 2

## How to run

1. API up (compose / Variant A); migrate head applied; Owner Bearer token.
2. Open `/ui/initiatives.html` (or via nav from Approvals).
3. Paste token → walk Test 1 flows.
4. Spot-check Approvals + Initiatives labels (Test 2).
5. Report results via `/gsd-verify-work` or update this file (`result: pass|fail` + notes).

Automated evidence already green: 41 unit + 13 integration; see `03-VERIFICATION.md`.
