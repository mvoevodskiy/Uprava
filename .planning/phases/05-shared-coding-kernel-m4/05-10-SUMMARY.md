---
phase: 05-shared-coding-kernel-m4
plan: 10
subsystem: forge
tags: [gitlab-ce, project-access-token, secret-reference, merge-request, code-05, D-20, D-21, D-42]

requires:
  - phase: 05-shared-coding-kernel-m4
    provides: GitLab CE Omnibus + GitLabCeClient health skeleton (05-04)
  - phase: 05-shared-coding-kernel-m4
    provides: core.secret_references schema + coding.execute stub path (05-06/05-08/05-09)
provides:
  - Ephemeral Project Access Token mint/revoke via Core bot PAT
  - SecretReference mint receipts + process vault inject (no PAT plaintext in DB)
  - Trusted ensure_merge_request after coding job SUCCEEDED when mr=true
  - MockTransport CI tests for tokens/MR (D-39)
affects:
  - 05-12 coding.merge.execute Approval gate
  - 05-15 Nyquist unskip aggregate

tech-stack:
  added: []
  patterns:
    - "httpx.MockTransport for GitLab API (no respx dep)"
    - "EphemeralTokenVault Core-only; SecretReference.meta = token_id + sha256 hash"
    - "GITLAB_BOT_TOKEN Core/settings only; job env GITLAB_TOKEN + sanitize strip"

key-files:
  created:
    - domain/secrets/__init__.py
    - domain/secrets/store.py
    - domain/secrets/gitlab_tokens.py
  modified:
    - integrations/adapters/gitlab_ce.py
    - domain/tools/executors/coding.py
    - apps/api/settings.py
    - workers/controller/podman_runtime.py
    - workers/adapters/openhands.py
    - workers/sandbox/profiles/coding_default.yaml
    - infra/ansible/roles/uprava_core/templates/core.env.j2
    - docs/ops/gitlab-ce-m4.md
    - tests/integration/test_gitlab_tokens.py

key-decisions:
  - "Prefer httpx.MockTransport over respx — no new dependency (T-05-SC accept)"
  - "Bot PAT via Settings.gitlab_bot_token / GITLAB_BOT_TOKEN on Core only; never job env"
  - "MR ensure hooked on coding.execute mr=true after SUCCEEDED; merge gate deferred to 05-12"
  - "gitlab_bot_token placeholder in gitignored secrets.yml (not committed)"

patterns-established:
  - "set_gitlab_client_override for MockTransport tests (parity with WC/orch overrides)"
  - "Fail closed forge.bot_token_missing before job create when gitlab_project_id set"

requirements-completed: [CODE-05]

duration: 9min
completed: 2026-09-24
---

# Phase 5 Plan 10: GitLab Ephemeral Tokens + MR Adapter Summary

**Core-trusted GitLab CE adapter mints per-job Project Access Tokens into SecretReference receipts and ensures MRs after job success — bot PAT never reaches sandbox env**

## Performance

- **Duration:** ~9 min
- **Started:** 2026-09-24T08:58:56Z
- **Completed:** 2026-09-24T09:07:45Z
- **Tasks:** 2/2 (TDD RED→GREEN each)
- **Files modified:** 12 tracked (+ gitignored secrets.yml placeholder)

## Accomplishments

- `GitLabCeClient` mint/revoke/probe + idempotent `ensure_merge_request` (donor race semantics)
- `domain/secrets` vault + mint-receipt SecretReference (hash only in DB)
- `coding.execute` forge path: fail-closed without bot; mint on `gitlab_project_id`; MR ensure on `mr=true`
- Ops doc: protected-branch table, fixture/bootstrap curl, bot-never-in-job checklist
- `test_gitlab_tokens.py` unskipped — 9 green via MockTransport

## Task Commits

1. **Task 1: Token mint/revoke + SecretReference inject** — `9e66951` (test RED) + `d51e1c2` (feat GREEN)
2. **Task 2: ensure_merge_request trusted path** — `3378e44` (test RED) + `8f4a217` (feat GREEN)

**Plan metadata:** _(this commit)_ (docs: complete plan)

## Files Created/Modified

- `domain/secrets/` — load bot token, vault, inject env builder, persist SecretReference
- `integrations/adapters/gitlab_ce.py` — full token + MR API on httpx
- `domain/tools/executors/coding.py` — forge mint + trusted MR after SUCCEEDED
- `workers/...` — strip/deny `GITLAB_BOT_TOKEN`; allow ephemeral `GITLAB_TOKEN` in OH
- `docs/ops/gitlab-ce-m4.md` — identity, protect main, fixture bootstrap script
- `tests/integration/test_gitlab_tokens.py` — CI mock coverage

## Decisions Made

- No respx — MockTransport already used in Phase 2/5 (Owner verify N/A for new dep)
- Merge API execute left for 05-12 (plan explicit)
- secrets.yml `gitlab_bot_token: ""` updated locally only (gitignored)

## Deviations from Plan

None - plan executed exactly as written.

## Issues Encountered

None.

## Known Stubs

| File | Stub | Reason |
|------|------|--------|
| `coding.merge.execute` | Not implemented | Intentional — plan 05-12 |
| Live LAN fixture/`uprava-bot` PAT | Checklist unchecked until Owner provisions | Ops script documented; CI uses mock |

## Threat Flags

None beyond plan threat model (T-05-TOK / T-05-10-01 / T-05-10-02 mitigated).

## User Setup Required

1. Create `uprava-bot` + PAT on LAN GitLab; set `gitlab_bot_token` in `secrets/variant-a/secrets.yml`
2. Protect `main` on fixture projects; leave `job/*` unprotected
3. Redeploy Core so `GITLAB_BOT_TOKEN` reaches `core.env` when secret present

## Next Phase Readiness

- CODE-05 automated acceptance covered with mock GitLab
- Ready for **05-12** merge Approval gates
- Wave peer **05-11** already complete (OH+browser)

## Self-Check: PASSED

- FOUND: `domain/secrets/__init__.py`, `gitlab_tokens.py`, `store.py`
- FOUND: `integrations/adapters/gitlab_ce.py`, `domain/tools/executors/coding.py`
- FOUND: `docs/ops/gitlab-ce-m4.md`, `tests/integration/test_gitlab_tokens.py`
- FOUND: commits `9e66951`, `d51e1c2`, `3378e44`, `8f4a217`
- FOUND: `.venv/bin/pytest tests/integration/test_gitlab_tokens.py -q` → 9 passed

---
*Phase: 05-shared-coding-kernel-m4*
*Completed: 2026-09-24*
