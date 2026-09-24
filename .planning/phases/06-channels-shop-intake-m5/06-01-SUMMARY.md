---
phase: 06-channels-shop-intake-m5
plan: 01
subsystem: testing
tags: [nyquist, wave-0, pytest, channels, chat-01, chat-02, chat-03]

requires:
  - phase: 05-shared-coding-kernel-m4
    provides: Wave 0 stub pattern + gateway_execute conftest
provides:
  - Eleven skipped pytest modules for CHAT-01/02/03 and SPEC channel behaviors
  - 06-VALIDATION.md wave_0_complete with plan map 06-01..06-11
affects: [06-02, 06-04, 06-05, 06-06, 06-07, 06-08, 06-09, 06-10, 06-11]

tech-stack:
  added: []
  patterns: ["M5 Wave 0 skip reason lock", "pytest.mark.skip stubs before production"]

key-files:
  created:
    - tests/unit/test_channel_callbacks.py
    - tests/unit/test_channel_wizard.py
    - tests/unit/test_channel_secrets.py
    - tests/integration/test_webhooks_channels.py
    - tests/integration/test_channels_approvals.py
    - tests/integration/test_channels_race.py
    - tests/integration/test_gateway_channels.py
    - tests/integration/test_channel_wizard.py
    - tests/integration/test_channel_allowlist.py
    - tests/integration/test_channel_brief.py
    - tests/integration/test_ceo_chat.py
  modified:
    - .planning/phases/06-channels-shop-intake-m5/06-VALIDATION.md

key-decisions:
  - "Locked skip reason: M5 Wave 0 stub — unskip in later plan"
  - "Optional live smoke documents UPRAVA_MESSENGER_SMOKE=1 + existing lan marker (no new marker)"
  - "VALIDATION map points stubs to unskip plans 06-02..06-11; nyquist_compliant stays false"
  - "CHAT-01/02/03 stay open — stubs do not close requirements"

patterns-established:
  - "Wave 0 channel stubs: _SKIP decorator + assert False unskip hint naming target plan"
  - "Per-Task Verification Map File Exists ✅ W0 until later plans unskip"

requirements-completed: []  # Wave 0 stubs only; CHAT-01/02/03 stay open until impl plans green

duration: 2min
completed: 2026-09-24
---

# Phase 6 Plan 01: Wave 0 Nyquist stubs Summary

**Eleven skipped pytest modules with locked `M5 Wave 0 stub — unskip in later plan` reason plus VALIDATION map pointing 06-02..06-11 unskip targets — no production messenger code.**

## Performance

- **Duration:** 2 min
- **Started:** 2026-09-24T14:24:43Z
- **Completed:** 2026-09-24T14:26:59Z
- **Tasks:** 2/2
- **Files modified:** 12

## Accomplishments

- Created 11 Wave 0 stub modules covering forge/replay/tamper, wizard OWNER_DIRECTED/CLIENT_DELIVERY/autonomous, TG/VK approvals, race, gateway send/allowlist/kill, webhooks, secrets, brief, CEO chat
- Suite collects green: 23 skipped, 0 failed
- Marked `wave_0_complete: true` while keeping `nyquist_compliant: false` until 06-11

## Task Commits

Each task was committed atomically:

1. **Task 1: Wave 0 unit + integration stub modules** - `4a3faa8` (test)
2. **Task 2: VALIDATION wave_0_complete + plan map** - `26e5fa2` (docs)

**Plan metadata:** `3345ed7` / `9dc9f69` (docs: complete plan + STATE sync)

## Files Created/Modified

- `tests/unit/test_channel_callbacks.py` — forge/replay/tamper stub skips
- `tests/unit/test_channel_wizard.py` — owner_directed/client_delivery/autonomous stubs
- `tests/unit/test_channel_secrets.py` — secrets_no_plaintext stub
- `tests/integration/test_webhooks_channels.py` — webhook_invalid_sig/vk_confirmation stubs
- `tests/integration/test_channels_approvals.py` — telegram/vk approvals stubs
- `tests/integration/test_channels_race.py` — race/conflict stub
- `tests/integration/test_gateway_channels.py` — send_live/allowlist/kill + lan smoke stub
- `tests/integration/test_channel_wizard.py` — Gateway wizard path stubs
- `tests/integration/test_channel_allowlist.py` — allowlist ACL stub
- `tests/integration/test_channel_brief.py` — brief_idempotent/alert stubs
- `tests/integration/test_ceo_chat.py` — ceo_chat_list_send stub
- `.planning/phases/06-channels-shop-intake-m5/06-VALIDATION.md` — wave_0_complete + plan map

## Decisions Made

- Skip reason string locked exactly as plan interface (`M5 Wave 0 stub — unskip in later plan`)
- Documented optional `UPRAVA_MESSENGER_SMOKE=1` + reuse `lan` marker in `test_gateway_channels.py` instead of inventing `messenger_smoke`
- Added ceo + nyquist rows to Verification Map so 06-09/06-11 are explicit unskip owners
- CHAT-01/02/03 stay open until impl plans unskip green (same pattern as Phase 5 05-01)

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical] Reverted premature CHAT-* completion**
- **Found during:** Close-out after `requirements.mark-complete`
- **Issue:** Wave 0 stubs must not close CHAT-01/02/03 (Phase 5 05-01 kept CODE-* open)
- **Fix:** Unchecked REQUIREMENTS.md; SUMMARY `requirements-completed: []`
- **Files modified:** `.planning/REQUIREMENTS.md`, `06-01-SUMMARY.md`

## Issues Encountered

None

## Threat Flags

None — stubs only; no new network endpoints, auth paths, or schema changes.

## Known Stubs

Intentional Wave 0 skips (all `assert False, "unskip in plan …"` behind skip):

| File | Stub purpose | Unskip plan |
|------|--------------|-------------|
| `tests/unit/test_channel_callbacks.py` | forge/replay/tamper | 06-05 |
| `tests/unit/test_channel_wizard.py` | wizard FSM unit | 06-07 |
| `tests/unit/test_channel_secrets.py` | no plaintext | 06-02 |
| `tests/integration/test_webhooks_channels.py` | invalid sig / VK confirm | 06-05 |
| `tests/integration/test_channels_approvals.py` | TG/VK SoT | 06-06 |
| `tests/integration/test_channels_race.py` | §46 race | 06-06 |
| `tests/integration/test_gateway_channels.py` | send/allowlist/kill | 06-04 |
| `tests/integration/test_channel_wizard.py` | Gateway wizard | 06-07 |
| `tests/integration/test_channel_allowlist.py` | ACL | 06-05 |
| `tests/integration/test_channel_brief.py` | brief/alert | 06-08 |
| `tests/integration/test_ceo_chat.py` | list/send | 06-09 |

These stubs are the plan goal — not incomplete delivery.

## User Setup Required

None

## Next Phase Readiness

Ready for 06-02 (Alembic 0006 schema + Settings/SOPS). Later plans unskip named stubs; `nyquist_compliant` remains false until 06-11.

## Self-Check: PASSED

- All 11 stub files + 06-VALIDATION.md exist on disk
- Commits `4a3faa8`, `26e5fa2` present in git log for 06-01
- pytest stub modules: 23 skipped, exit 0
- Frontmatter: `wave_0_complete: true`, `nyquist_compliant: false`
