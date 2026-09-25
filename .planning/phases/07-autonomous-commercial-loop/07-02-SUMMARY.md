---
phase: 07-autonomous-commercial-loop
plan: 02
subsystem: database
tags: [alembic, payments, tbank, pipeline-profiles, settings, secrets]

requires:
  - phase: 07-autonomous-commercial-loop
    provides: Wave 0 Nyquist stubs + T-Bank MockTransport fixtures (07-01)
  - phase: 06-channels-shop-intake-m5
    provides: Alembic 0006 pattern + CHANNEL_SECRET_URIS + kill Settings
provides:
  - Alembic 0007 payment_invoices / payment_ledger_entries / proposals + projects.payment_status
  - PipelineProfile seeds AUTONOMOUS_COMMERCIAL + OWNER_SPONSORED_COMMERCIAL with §29 stages[]
  - Project 1:1 auto-create for commercial initiative types (D-04)
  - Settings disable_payments / tbank_* / threshold_bps / refund authority + secret_store://tbank/*
affects: [07-03, 07-04, 07-05, 07-07, 07-09, 07-10]

tech-stack:
  added: []
  patterns:
    - "Alembic 0007 money as integer *_minor RUB; unique (psp, psp_payment_id)"
    - "secret_store://tbank/prod/* → Settings attrs (CHANNEL_SECRET_URIS analog)"
    - "disable_payments dedicated kill default true (sandbox tbank_sandbox default true)"

key-files:
  created:
    - storage/migrations/versions/0007_commercial_loop.py
  modified:
    - domain/initiatives/seed_profiles.py
    - domain/initiatives/service.py
    - apps/api/settings.py
    - domain/secrets/store.py
    - infra/ansible/roles/uprava_core/templates/core.env.j2
    - infra/ansible/inventory/group_vars/all/main.yml

key-decisions:
  - "PSP locked to tbank check constraint — not Tochka"
  - "projects.payment_status column added in 0007 for D-10 order SoT alongside ledger"
  - "secrets.yml tbank_* keys already present (gitignored); Settings defaults empty — no invent/commit of tokens"
  - "SPONSORED profile disables OPPORTUNITY/CHEAP_FILTER stages; skip_opportunity=true in config"

patterns-established:
  - "Commercial profile seed: shared §29 stage list; SPONSORED toggles opportunity stages off"
  - "TBANK_SECRET_URIS + resolve_tbank_secret_uri parallel to channel URI map"

requirements-completed: [SPEC-01, SPEC-03, SPEC-08, SPEC-13, SPEC-16]

duration: 3min
completed: 2026-09-25
---

# Phase 7 Plan 02: Schema / seeds / Settings foundation Summary

**Alembic 0007 creates payment invoices/ledger/proposals (+ Project payment_status); seeds AUTONOMOUS/SPONSORED PipelineProfiles with §29 stages; Settings wire disable_payments + empty tbank_* + threshold_bps and secret_store://tbank/* URIs — no live PSP calls.**

## Performance

- **Duration:** 3 min
- **Started:** 2026-09-25T18:07:38Z
- **Completed:** 2026-09-25T18:10:50Z
- **Tasks:** 2/2
- **Files modified:** 7

## Accomplishments

- Migration `0007_commercial_loop` ahead of `0006_channels_m5` with invoice/ledger/proposal tables (RUB `*_minor`, unique PSP PaymentId)
- Seed profiles `AUTONOMOUS_COMMERCIAL` + `OWNER_SPONSORED_COMMERCIAL` with stages from opportunity through economics/scale review
- `create_initiative` auto-creates linked Project 1:1 for commercial types (D-04 parity with CLIENT_DELIVERY)
- Settings + Ansible + `secret_store://tbank/*` map for kills/threshold/refund authority; secrets remain gitignored

## Task Commits

Each task was committed atomically:

1. **Task 1: Alembic 0007 + commercial profile seeds + Project 1:1** - `aee0fa1` (feat)
2. **Task 2: Settings kills/threshold + empty tbank secrets URIs** - `d69f7d4` (feat)

**Plan metadata:** docs(07-02) SUMMARY commit on branch tip

## Files Created/Modified

- `storage/migrations/versions/0007_commercial_loop.py` — payment_invoices, payment_ledger_entries, proposals, projects.payment_status
- `domain/initiatives/seed_profiles.py` — AUTONOMOUS + SPONSORED seed configs
- `domain/initiatives/service.py` — Project 1:1 for commercial types
- `apps/api/settings.py` — disable_payments, tbank_*, threshold_bps, refund authority
- `domain/secrets/store.py` — TBANK_SECRET_URIS + resolve_tbank_secret_uri
- `infra/ansible/roles/uprava_core/templates/core.env.j2` — DISABLE_PAYMENTS + TBANK_* env wiring
- `infra/ansible/inventory/group_vars/all/main.yml` — uprava_disable_payments default true
- `secrets/variant-a/secrets.yml` — already had tbank_* keys (gitignored; not committed)

## Decisions Made

- PSP column check allows only `tbank` (Owner lock; Tochka superseded)
- Added `projects.payment_status` in same migration for D-10 (ledger + Project order SoT)
- Did not invent or commit T-Bank tokens; Settings empty-string defaults; local secrets.yml Owner-filled values left untouched

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical functionality] projects.payment_status in 0007**
- **Found during:** Task 1 (schema design from D-10 / RESEARCH)
- **Issue:** Plan tables listed invoices/ledger/proposals; D-10 also requires payment status on linked Project
- **Fix:** Added `payment_status` column + check constraint on `core.projects`
- **Files modified:** `storage/migrations/versions/0007_commercial_loop.py`
- **Verification:** Alembic heads = `0007_commercial_loop`; rg payment_status
- **Committed in:** `aee0fa1`

**2. [Rule 2 - Missing critical functionality] inventory disable_payments default**
- **Found during:** Task 2 (Ansible env template)
- **Issue:** core.env.j2 referenced `uprava_disable_payments` without inventory default
- **Fix:** Set `uprava_disable_payments: "true"` in group_vars
- **Files modified:** `infra/ansible/inventory/group_vars/all/main.yml`
- **Verification:** template default + inventory present
- **Committed in:** `d69f7d4`

---

**Total deviations:** 2 auto-fixed (Rule 2 × 2)
**Impact on plan:** Correctness for D-10 and deploy kills; no scope creep beyond foundation

## Issues Encountered

None

## User Setup Required

Owner fills empty `tbank_*` keys in gitignored `secrets/variant-a/secrets.yml` when ready for sandbox/live UAT (see `docs/ops/payments-m7.md`). Keep `tbank_sandbox: "true"` and `disable_payments: true` until UAT contour.

## Next Phase Readiness

- Ready for 07-03 (T-Bank adapter + domain payments ledger / unskip unit tests)
- SQLAlchemy ORM models for payment/proposal tables deferred to 07-03+
- Wave 0 stubs remain skipped until later plans (this plan does not unskip)

## Self-Check: PASSED

- FOUND: `storage/migrations/versions/0007_commercial_loop.py`
- FOUND: `aee0fa1` Task 1 commit
- FOUND: `d69f7d4` Task 2 commit
- FOUND: Settings fields greppable; `secret_store://tbank` present; secrets.yml gitignored
