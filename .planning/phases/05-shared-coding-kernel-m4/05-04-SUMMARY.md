---
phase: 05-shared-coding-kernel-m4
plan: 04
subsystem: infra
tags: [gitlab-ce, omnibus, ansible, forge, code-05, httpx, adapters]

requires:
  - phase: 05-shared-coding-kernel-m4
    provides: Inventory + firewall + /var/opt/gitlab mount (05-02/05-03)
provides:
  - GitLab CE Omnibus 18.7.5-ce.0 on uprava-git LAN HTTP
  - uprava_git Ansible role + site.yml git play
  - GitLabCeClient health/version skeleton (no bot PAT)
  - Ops doc docs/ops/gitlab-ce-m4.md (pin, rotate, fixtures checklist)
affects:
  - 05-05 workers/staging/observe (forge already on LAN)
  - 05-07 WC network allowlist to git
  - 05-10 Project Access Token mint + MR API

tech-stack:
  added: [gitlab-ce=18.7.5-ce.0 Omnibus, packages.gitlab.com apt]
  patterns:
    - "Forge secrets only in gitignored secrets.yml + Ansible no_log"
    - "GitLabCeClient health: try /-/health then LAN fallback to /"
    - "No shared agent PAT in workers env; bot mint deferred to 05-10"

key-files:
  created:
    - infra/ansible/roles/uprava_git/tasks/main.yml
    - infra/ansible/roles/uprava_git/defaults/main.yml
    - infra/ansible/roles/uprava_git/handlers/main.yml
    - infra/ansible/roles/uprava_git/templates/gitlab.rb.j2
    - docs/ops/gitlab-ce-m4.md
    - integrations/adapters/gitlab_ce.py
    - integrations/adapters/__init__.py
    - integrations/__init__.py
  modified:
    - infra/ansible/playbooks/site.yml
    - infra/ansible/inventory/group_vars/uprava_git/main.yml
    - apps/api/settings.py

key-decisions:
  - "Pin gitlab-ce=18.7.5-ce.0 verified on bookworm apt (exact RESEARCH hit)"
  - "EXTERNAL_URL http://192.168.33.215 LAN HTTP (OWNER-PREP lock 8)"
  - "GitLab monitoring /-/health localhost-only; LAN client falls back to /"
  - "Fixtures/uprava-bot PAT deferred to 05-10 — not in this plan"

patterns-established:
  - "Omnibus only on uprava_git; never workers/data/staging/observe"
  - "initial_root_password only on first install render; secrets.yml SoT"

requirements-completed: [CODE-05]

duration: 45min
completed: 2026-09-24
---

# Phase 5 Plan 04: GitLab CE Omnibus Summary

**GitLab CE Omnibus 18.7.5 pinned on uprava-git with LAN EXTERNAL_URL, gitignored root secret, and thin httpx health client**

## Performance

- **Duration:** ~45 min (+ Owner UI verify)
- **Started:** 2026-09-24T05:17:56Z
- **Completed:** 2026-09-24T06:01:31Z
- **Tasks:** 3/3
- **Files modified:** 11

## Accomplishments

- Role `uprava_git` installs pinned Omnibus from packages.gitlab.com; data on `/var/opt/gitlab` mount; `gitlab-ctl` healthy
- Root password stays in gitignored `secrets/variant-a/secrets.yml` (`no_log`); Owner confirmed UI login
- `GitLabCeClient` + `Settings.gitlab_base_url`; ops checklist for fixtures/`uprava-bot` → 05-10

## Task Commits

1. **Task 1: Ansible role GitLab CE Omnibus** - `231d752` (feat)
2. **Task 2: Adapter health skeleton + fixture notes** - `b658640` (feat) + `ea211c7` (fix LAN health fallback)
3. **Task 3: Owner confirm GitLab UI** - Owner `approved` (2026-09-24; «Всё совпадает, всё правильно.») — no code commit

**Plan metadata:** _(this commit)_ (docs: complete plan)

## Files Created/Modified

- `infra/ansible/roles/uprava_git/` — Omnibus apt pin, gitlab.rb template, reconfigure handler
- `infra/ansible/playbooks/site.yml` — git play includes `uprava_git`
- `infra/ansible/inventory/group_vars/uprava_git/main.yml` — `uprava_enable_gitlab: true`
- `docs/ops/gitlab-ce-m4.md` — pin, health, rotate, fixtures checklist
- `integrations/adapters/gitlab_ce.py` — async health/version (no token mint)
- `apps/api/settings.py` — `gitlab_base_url` default LAN URL

## Decisions Made

- Kept RESEARCH pin `18.7.5-ce.0` (apt exact hit on bookworm)
- Accepted GitLab default monitoring whitelist (localhost `/-/health`); LAN probes use `/` 302
- Did not create fixtures/`uprava-bot` in this plan — documented for 05-10

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Dash `/bin/sh` rejected `pipefail` on repo script**
- **Found during:** Task 1
- **Issue:** Ansible `shell` used `/bin/sh` (dash); `set -o pipefail` failed before apt repo add
- **Fix:** `args.executable: /bin/bash` on shell tasks
- **Files modified:** `infra/ansible/roles/uprava_git/tasks/main.yml`
- **Verification:** Playbook completed; package installed
- **Committed in:** `231d752`

**2. [Rule 1 - Bug] LAN `/-/health` returns 404 (monitoring whitelist)**
- **Found during:** Task 2
- **Issue:** Omnibus exposes `/-/health` only on localhost; remote client reported unhealthy
- **Fix:** `GitLabCeClient.health()` falls back to `/` accepting 200/302; ops doc updated
- **Files modified:** `integrations/adapters/gitlab_ce.py`, `docs/ops/gitlab-ce-m4.md`
- **Verification:** `.venv/bin/python` health → `ok: True`, probe `/`
- **Committed in:** `ea211c7`

---

**Total deviations:** 2 auto-fixed (1 blocking, 1 bug)
**Impact on plan:** Required for install + correct LAN health; no scope creep.

## Issues Encountered

- Root `/` on vm215 ~88% after Omnibus (`/opt/gitlab`); data disk fine — noted in ops for upgrades
- First playbook apply needed Owner smart-mode approval for remote mutate (expected)

## Known Stubs

| File | Stub | Reason |
|------|------|--------|
| `integrations/adapters/gitlab_ce.py` | No PAT mint / MR ensure | Intentional — plan 05-10 |
| `docs/ops/gitlab-ce-m4.md` | Fixtures/`uprava-bot` checklist unchecked | Owner-prep lock 12 / 05-10 |

## User Setup Required

None beyond Owner rotate of GitLab `root` out-of-band when ready (password already in local secrets). Optional: personal GitLab user (D-42).

## Next Phase Readiness

- CODE-05 host prerequisite satisfied for token/MR plans
- Ready for **05-05** workers/staging/observe roles; forge LAN already allowed by 05-03 firewall
- Do not bake shared PAT into WC/job env

## Self-Check: PASSED

- FOUND: `infra/ansible/roles/uprava_git/tasks/main.yml`
- FOUND: `docs/ops/gitlab-ce-m4.md`
- FOUND: `integrations/adapters/gitlab_ce.py`
- FOUND: `231d752`, `b658640`, `ea211c7`
- FOUND: HTTP 302 on `http://192.168.33.215/`; `dpkg` shows `18.7.5-ce.0`
- FOUND: Owner approved Task 3

---
*Phase: 05-shared-coding-kernel-m4*
*Completed: 2026-09-24*
