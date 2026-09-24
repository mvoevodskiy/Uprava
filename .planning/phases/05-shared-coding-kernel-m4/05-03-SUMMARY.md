---
phase: 05-shared-coding-kernel-m4
plan: 03
subsystem: infra
tags: [ansible, nftables, firewall, inventory, plt-04, isolation, wave0]

requires:
  - phase: 05-shared-coding-kernel-m4
    provides: Greenfield hosts vm212–215 + mounts (05-02)
provides:
  - Six-host inventory group_vars + site.yml base plays
  - uprava_firewall nftables DROP workers|staging → data:5432/6379
  - CI rule-parse + @pytest.mark.lan negative connect isolation tests
affects:
  - 05-04 GitLab CE (git allow already in nft)
  - 05-05 workers/staging roles (firewall already applied)
  - 05-07 WC on :8443 (input allow Core→WC)

tech-stack:
  added: [nftables inet table uprava, uprava-nftables.service, netcat-openbsd]
  patterns: [replace-only inet uprava table; never flush Docker iptables-nft NAT]

key-files:
  created:
    - infra/ansible/roles/uprava_firewall/tasks/main.yml
    - infra/ansible/roles/uprava_firewall/templates/uprava-filter.nft.j2
    - infra/ansible/roles/uprava_firewall/defaults/main.yml
    - infra/ansible/roles/uprava_firewall/handlers/main.yml
    - infra/ansible/inventory/group_vars/uprava_workers/main.yml
    - infra/ansible/inventory/group_vars/uprava_staging/main.yml
    - infra/ansible/inventory/group_vars/uprava_observe/main.yml
    - infra/ansible/inventory/group_vars/uprava_git/main.yml
  modified:
    - infra/ansible/playbooks/site.yml
    - infra/ansible/roles/common/tasks/main.yml
    - infra/ansible/inventory/group_vars/all/main.yml
    - infra/ansible/inventory/group_vars/uprava_core/main.yml
    - tests/integration/test_worker_controller.py
    - pyproject.toml

key-decisions:
  - "WC listen port = 8443 (Core↔workers allow documented in nft + group_vars)"
  - "Firewall = dedicated inet uprava table + systemd oneshot (coexist with Docker NAT)"
  - "DROP also on staging→data; preview 30000–30199 allow from LAN only"

patterns-established:
  - "PLT-04: CI parses role templates for DROP 5432/6379; live nc is @pytest.mark.lan"
  - "site.yml: Docker only on core/data; Phase 5 hosts get hostname+common(+firewall)"

requirements-completed: [PLT-04]

duration: 18min
completed: 2026-09-24
---

# Phase 5 Plan 03: Inventory + Firewall Summary

**Six-host Ansible inventory wired with group_vars; nftables DROP workers↛data Postgres/Redis (PLT-04) plus CI/lan isolation asserts**

## Performance

- **Duration:** ~18 min
- **Started:** 2026-09-24T04:52:22Z
- **Completed:** 2026-09-24T05:10:35Z
- **Tasks:** 2/2
- **Files modified:** 17

## Accomplishments

- group_vars stubs for workers/staging/observe/git; site.yml base plays without Docker on untrusted hosts
- Role `uprava_firewall` applied on core/workers/staging: DROP `192.168.33.211:{5432,6379}`, ALLOW Core→WC `:8443`, ALLOW →git `{22,80,443}`, staging preview LAN `30000–30199`
- Isolation tests: CI rule-parse green; lan `nc` from vm212 to data times out (exit≠0); git:22 from workers succeeds

## Task Commits

1. **Task 1: Inventory + group_vars for four hosts** - `f3b4876` (feat)
2. **Task 2: Firewall workers↛data + isolation assert** - `f0d3b60` (feat)

**Plan metadata:** _(this commit)_ (docs: complete plan)

## Files Created/Modified

- `infra/ansible/roles/uprava_firewall/` — nftables snippet + apply helper + systemd persist
- `infra/ansible/playbooks/site.yml` — Phase 5 plays + firewall tags
- `infra/ansible/inventory/group_vars/*` — role flags, WC port, firewall profiles
- `infra/ansible/roles/common/tasks/main.yml` — /etc/hosts for all six LAN names
- `tests/integration/test_worker_controller.py` — isolation rule-parse + lan negative connect
- `pyproject.toml` — register `lan` marker

## Decisions Made

- **WC port 8443** — documented in workers/core group_vars and nft input/output allows (binary still 05-07)
- **Separate `inet uprava` table** — avoids `flush ruleset` that would wipe Docker iptables-nft NAT on core
- **hosts.ini** — already complete from 05-02 (six groups + preview ports + `uprava_git_ip`); Task 1 focused on group_vars + site wiring

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing Critical] Split Docker off all-`uprava` play**
- **Found during:** Task 1
- **Issue:** Prior `hosts: uprava` + docker would install Docker Engine on workers (conflicts with Podman/D-37 path)
- **Fix:** Docker only on `uprava_core:uprava_data`; Phase 5 hosts get hostname+common only
- **Files modified:** `infra/ansible/playbooks/site.yml`
- **Verification:** syntax-check OK
- **Committed in:** `f3b4876`

**2. [Rule 1 - Bug] nft `destroy table` unsupported on bookworm nft 1.0.6**
- **Found during:** Task 2 (first apply on core failed)
- **Issue:** `destroy table inet uprava` → syntax error
- **Fix:** `/usr/local/sbin/uprava-nftables-apply` does `nft delete … || true` then `nft -f`
- **Files modified:** `uprava_firewall` tasks/templates/handlers
- **Verification:** playbook `--tags firewall` ok= on core/workers/staging; live DROP confirmed
- **Committed in:** `f0d3b60`

---

**Total deviations:** 2 auto-fixed (1 missing critical, 1 bug)
**Impact on plan:** Required for correctness/security; no scope creep.

## Issues Encountered

- First firewall apply failed on core due to `destroy` keyword — fixed and re-applied successfully
- GitLab HTTP not up yet — accept rule present; SSH :22 from workers to git succeeds

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- Ready for **05-04** GitLab CE Omnibus on `uprava-git` (`/var/opt/gitlab` mounted)
- Firewall baseline in place; do not open workers→data for convenience
- WC binary / Podman still **05-05/05-07**; coding E2E still out of Wave 0

## Self-Check: PASSED

- FOUND: `infra/ansible/roles/uprava_firewall/templates/uprava-filter.nft.j2`
- FOUND: `infra/ansible/inventory/group_vars/uprava_workers/main.yml`
- FOUND: `tests/integration/test_worker_controller.py` isolation tests
- FOUND: commit `f3b4876`
- FOUND: commit `f0d3b60`

---
*Phase: 05-shared-coding-kernel-m4*
*Completed: 2026-09-24*
