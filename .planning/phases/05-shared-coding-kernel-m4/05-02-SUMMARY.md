---
phase: 05-shared-coding-kernel-m4
plan: 02
subsystem: infra
tags: [ansible, disks, fstab, parted, wipe, hostname, wave0]

requires:
  - phase: 05-shared-coding-kernel-m4
    provides: Wave 0 Nyquist stubs / OWNER-PREP locks (05-01)
provides:
  - Idempotent data-disk partition+mount playbook (uprava_disk)
  - Wipe/rename playbook for vm212–215 only
  - Ops table host→device→mount→hostname
  - Greenfield hosts ready for inventory/firewall (05-03)
affects:
  - 05-03 inventory/firewall
  - 05-04 GitLab CE on /var/opt/gitlab
  - 05-05 Ansible roles (workers/staging/observe)

tech-stack:
  added: [ansible 11.4 / ansible-core 2.18 via .venv-ansible-wave0, ansible.posix.mount, parted, mkfs.ext4]
  patterns: [UUID fstab + nofail, refuse root format, wipe host-list assert vm212–215]

key-files:
  created:
    - infra/ansible/roles/uprava_disk/tasks/main.yml
    - infra/ansible/roles/uprava_disk/defaults/main.yml
    - infra/ansible/playbooks/wave0_disks.yml
    - infra/ansible/playbooks/wave0_wipe_rename.yml
    - docs/ops/phase5-wave0-hosts.md
  modified:
    - infra/ansible/inventory/hosts.ini
    - .gitignore

key-decisions:
  - "Core data mount = /var/lib/uprava (not /opt/uprava) to preserve live deploy"
  - "Data mount = /var/lib/uprava-data (not /var/lib/docker) to preserve live Docker volumes"
  - "Force mkfs when data partition UUID collides with root (clone leftover superblock)"

patterns-established:
  - "Wave 0 destructive playbooks assert ansible_host ∈ vm212–215 and never target core/data"
  - "Data disks: parted GPT → mkfs.ext4 -U random → ansible.posix.mount by UUID"

requirements-completed: []  # PLT-04 listed on plan but closes in 05-03+ (firewall/isolation); 05-02 is hosts prep only

duration: 40min
completed: 2026-09-24
---

# Phase 5 Plan 02: Shared Coding Kernel Wave 0 Disks Summary

**Partitioned and mounted raw data disks on vm210–215 with UUID fstab; wiped clone leftovers and renamed vm212–215 to role hostnames (core/data product untouched)**

## Performance

- **Duration:** ~40 min active execution (Tasks 1–2) + Owner checkpoint overnight
- **Started:** 2026-09-23T22:11:17Z
- **Completed:** 2026-09-24T04:50:28Z
- **Tasks:** 3/3 (Task 3 Owner-approved)
- **Files modified:** 7

## Accomplishments

- Role `uprava_disk` + `wave0_disks.yml`: detect non-root disk, GPT partition, ext4, mount by UUID, subdirs per role
- Canonical mounts documented in `docs/ops/phase5-wave0-hosts.md` (git `/var/opt/gitlab` ≈112G free)
- `wave0_wipe_rename.yml` on vm212–215 only: stop leftover compose, remove `/opt/uprava`, hostname → uprava-workers|staging|observe|git, regenerate machine-id
- Inventory extended with all six Phase 5 groups for Wave 0 playbooks
- Owner verified («Всё верно» → approved)

## Task Commits

1. **Task 1: Disk partition + mount playbooks** - `37b555f` (feat)
2. **Task 2: Wipe clone leftovers + rename 212–215** - `ba03fa2` (feat)
3. **Task 3: Owner confirm wipe/rename** - approved (no code commit; metadata below)

**Plan metadata:** _(this commit)_ (docs: complete plan)

## Files Created/Modified

- `infra/ansible/roles/uprava_disk/` — idempotent partition/format/mount with root-disk refusal + clone-UUID reformat
- `infra/ansible/playbooks/wave0_disks.yml` — per-host mountpoints and expected devices
- `infra/ansible/playbooks/wave0_wipe_rename.yml` — greenfield wipe/rename for 212–215 only
- `infra/ansible/inventory/hosts.ini` — workers/staging/observe/git groups + LAN IPs
- `docs/ops/phase5-wave0-hosts.md` — host→device→mount→hostname verification table
- `.gitignore` — `.venv-ansible-wave0/`

## Decisions Made

- Core: `/var/lib/uprava` (+ `artifacts/`) so existing `/opt/uprava` deploy stays on root FS
- Data: `/var/lib/uprava-data` (+ `postgres/`/`redis/`) so live Docker volumes under `/var/lib/docker` stay intact
- Workers `/var/lib/containers` + `workspaces/`; staging `/var/lib/uprava-staging`; observe `/var/lib/uprava-observe`; git `/var/opt/gitlab`
- Control-node Ansible via `.venv-ansible-wave0` (legacy `.venv-ansible` shebang pointed at uklad)

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Clone UUID collision on staging/observe**
- **Found during:** Task 1 (post-playbook verify)
- **Issue:** vm213/vm214 data partitions retained clone ext4 superblock with **same UUID as root**; fstab mounted root FS onto data mountpoints (showed ~9.8G)
- **Fix:** Forced `mkfs.ext4 -F -U random`; role now reformats when data UUID equals root UUID and asserts distinct UUID
- **Files modified:** `infra/ansible/roles/uprava_disk/tasks/main.yml`; live remount on vm213/vm214
- **Verification:** unique UUIDs; `df` shows ~49G on staging/observe mounts
- **Committed in:** `37b555f` (Task 1)

**2. [Rule 2 - Missing Critical] Extended inventory for Wave 0 hosts**
- **Found during:** Task 1
- **Issue:** `hosts.ini` only had core/data; playbook could not target 212–215
- **Fix:** Added `uprava_workers|staging|observe|git` groups per OWNER-PREP
- **Files modified:** `infra/ansible/inventory/hosts.ini`
- **Verification:** ansible ping all six hosts
- **Committed in:** `37b555f` (Task 1)

**3. [Rule 3 - Blocking] Ansible missing on control node**
- **Found during:** Task 1
- **Issue:** RESEARCH blocker — no `ansible-playbook` on laptop
- **Fix:** Created `.venv-ansible-wave0` with ansible 11.4.0 (apt sudo unavailable; pipx ansible meta only exposed `ansible-community`)
- **Files modified:** `.gitignore` (venv path)
- **Verification:** playbooks ran successfully
- **Committed in:** `37b555f` (gitignore only; venv local)

---

**Total deviations:** 3 auto-fixed (1 bug, 1 missing critical, 1 blocking)
**Impact on plan:** Required for correct mounts and execution; no coding scope creep.

## Issues Encountered

- Broken legacy `.venv-ansible` (shebang → uklad path) — used new `.venv-ansible-wave0`
- `sudo apt install ansible` failed (no password) — venv path used instead
- docker prune task initially skipped (`command -v` via ansible `command` module) — fixed to `shell` in wipe playbook; containers already removed via stop/rm

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- Hosts greenfield-ready for **05-03** inventory/firewall
- GitLab data path `/var/opt/gitlab` mounted for **05-04**
- No coding E2E / OpenHands / Gateway introduced (OWNER-PREP §8 lock 0)

## Self-Check: PASSED

- FOUND: `infra/ansible/playbooks/wave0_disks.yml`
- FOUND: `infra/ansible/playbooks/wave0_wipe_rename.yml`
- FOUND: `infra/ansible/roles/uprava_disk/tasks/main.yml`
- FOUND: `docs/ops/phase5-wave0-hosts.md`
- FOUND: commits `37b555f`, `ba03fa2`
- FOUND: hostnames uprava-workers|staging|observe|git; git mount 112G avail

---
*Phase: 05-shared-coding-kernel-m4*
*Completed: 2026-09-24*
