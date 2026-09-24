---
phase: 06-channels-shop-intake-m5
plan: 02
subsystem: database
tags: [alembic, postgres, channels, secrets, sops, settings, chat-01, chat-03]

requires:
  - phase: 06-channels-shop-intake-m5
    provides: Wave 0 Nyquist stubs including test_channel_secrets skip
  - phase: 05-shared-coding-kernel-m4
    provides: Alembic 0005_coding_jobs head + Job ORM patterns
provides:
  - Alembic 0006_channels_m5 with channel_peers/sessions/callback_tokens/settings/ceo_chat_messages
  - ORM ChannelPeer ChannelDialogSession ChannelCallbackToken ChannelSettings CeoChatMessage
  - Settings disable_telegram/disable_vk + bot/webhook/HMAC secret fields
  - resolve_channel_secret_uri + mask_channel_secret (SPEC-10 URI path)
  - docs/ops/channels-m5.md SOPS keys-only
affects: [06-03, 06-04, 06-05, 06-06, 06-07, 06-08, 06-09]

tech-stack:
  added: []
  patterns:
    - "secret_store://telegram|vk/prod/bot_token → Settings (no SecretReference widen)"
    - "channel_settings stores URI refs + brief_schedule JSONB; plaintext only env/SOPS"

key-files:
  created:
    - storage/migrations/versions/0006_channels_m5.py
    - scripts/check_channels_tables.py
    - docs/ops/channels-m5.md
  modified:
    - storage/db/models.py
    - apps/api/settings.py
    - domain/secrets/store.py
    - tests/unit/test_channel_secrets.py

key-decisions:
  - "disable_telegram/disable_vk default True (safe), matching other disable_* — CI flips to false when needed"
  - "channel_settings singleton key=default seeded with Europe/Moscow slots 09:00/18:00 and secret_store URIs"
  - "env.py unchanged — Base.metadata already registers new ORM models"
  - "CHAT-01/03 stay open — this plan is schema/Settings foundation only"

patterns-established:
  - "Channels expand-only Alembic revises 0005_coding_jobs; check_channels_tables mirrors check_coding_tables"
  - "Long-lived bot tokens: Settings+URI only; DB never holds plaintext tokens"

requirements-completed: []  # CHAT-01/CHAT-03 foundation only; full reqs close in later 06-* plans

duration: 4min
completed: 2026-09-24
---

# Phase 6 Plan 02: Channels schema + Settings/SOPS Summary

**Alembic 0006 expand-only channel SoT (peers/sessions/opaque callbacks/settings/CEO messages) plus Settings kill/secret fields and secret_store:// URI resolve with unskipped secrets unit tests.**

## Performance

- **Duration:** 4 min
- **Started:** 2026-09-24T14:30:18Z
- **Completed:** 2026-09-24T14:34:31Z
- **Tasks:** 2/2
- **Files modified:** 7

## Accomplishments

- Applied blocking `make migrate` to `0006_channels_m5`; `scripts/check_channels_tables.py` exits 0
- ORM imports for all five channel models; callback tokens store hash+HMAC+action (no raw approval UUID as sole payload)
- Settings exposes `disable_telegram`/`disable_vk` and bot/webhook/HMAC fields; `resolve_channel_secret_uri` + `mask_channel_secret`; ops doc keys-only
- `pytest tests/unit/test_channel_secrets.py -q` — 5 passed (unskipped)

## Task Commits

Each task was committed atomically:

1. **Task 1: Alembic 0006 + ORM + [BLOCKING] migrate**
   - `49c82f2` test(06-02): add failing check for channels tables
   - `27c6440` feat(06-02): add Alembic 0006 channels schema + ORM
2. **Task 2: Settings kills + SOPS URI secrets contract**
   - `21cd64c` test(06-02): add failing channel secrets URI tests
   - `a8ac79a` feat(06-02): add channel Settings kills and secret_store URI resolve

**Plan metadata:** (this commit)

## Files Created/Modified

- `storage/migrations/versions/0006_channels_m5.py` — expand-only channels tables + default settings seed
- `storage/db/models.py` — ChannelPeer, ChannelDialogSession, ChannelCallbackToken, ChannelSettings, CeoChatMessage
- `scripts/check_channels_tables.py` — live-DB assert for channel tables + URI seed
- `apps/api/settings.py` — kill flags + messenger secret fields
- `domain/secrets/store.py` — CHANNEL_SECRET_URIS, resolve_channel_secret_uri, mask_channel_secret
- `tests/unit/test_channel_secrets.py` — unskipped resolve/redaction/ops checks
- `docs/ops/channels-m5.md` — SOPS key names without values

## Decisions Made

- **Kill defaults True:** Chose safe-off (`disable_telegram`/`disable_vk=True`) for parity with other `disable_*` flags; ops documents CI override via env (plan offered False for CI — rejected as less safe before 06-04 PolicyService).
- **No env.py edit:** Alembic already imports `Base` from models; new classes register automatically.
- **Requirements open:** CHAT-01/CHAT-03 not marked complete — schema/Settings only; adapters/Gateway in later plans.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Started compose.dev Postgres before migrate**
- **Found during:** Task 1 (blocking migrate)
- **Issue:** `alembic current` failed — connection refused on 127.0.0.1:5434
- **Fix:** `docker compose -f compose.dev.yml up -d` then re-ran migrate
- **Files modified:** none (runtime)
- **Verification:** migrate + check_channels_tables exit 0
- **Committed in:** n/a (infra bring-up)

**2. [Rule 2 - Missing Critical] Avoided `AAAA:` substring in ops verify snippet**
- **Found during:** Task 2 (ops doc + test)
- **Issue:** Documenting the acceptance `rg` pattern literally caused `test_secrets_yml_gitignored_and_no_live_token_in_ops` to fail
- **Fix:** Softened verify command wording in `docs/ops/channels-m5.md`
- **Files modified:** docs/ops/channels-m5.md
- **Verification:** pytest green
- **Committed in:** `a8ac79a`

### Intentional plan skips

- `storage/migrations/env.py` listed in plan `files_modified` but left unchanged (no behavior change needed).

---

**Total deviations:** 2 auto-fixed (1 blocking, 1 missing critical) + 1 intentional skip
**Impact on plan:** Unblocks migrate; keeps SPEC-10 scan honest. Scope unchanged.

## Issues Encountered

None beyond compose bring-up for local DB.

## Authentication Gates

None.

## Known Stubs

None — secrets tests unskipped and green; no placeholder adapters in this plan's files.

## Threat Flags

None beyond plan register (T-06-08 / T-06-03 mitigated via URI+Settings and kill fields).

## User Setup Required

None generated — Owner still needs real bot tokens in gitignored `secrets/variant-a/secrets.yml` before live webhooks (documented in `docs/ops/channels-m5.md`).

## Next Phase Readiness

- Ready for **06-03** (protocol/adapters stubs) and **06-04** (PolicyService kill wiring + Gateway tools)
- Alembic head is `0006_channels_m5`; secrets unit path green

## Self-Check: PASSED

- FOUND: storage/migrations/versions/0006_channels_m5.py
- FOUND: scripts/check_channels_tables.py
- FOUND: docs/ops/channels-m5.md
- FOUND commits: 49c82f2, 27c6440, 21cd64c, a8ac79a
- VERIFY: make migrate + check_channels_tables + pytest test_channel_secrets — OK

---
*Phase: 06-channels-shop-intake-m5*
*Completed: 2026-09-24*
