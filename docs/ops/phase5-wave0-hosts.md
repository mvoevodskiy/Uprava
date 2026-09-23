# Phase 5 Wave 0 — host disks & mounts

**Updated:** 2026-09-24  
**Plan:** 05-02  
**Playbook:** `infra/ansible/playbooks/wave0_disks.yml` (role `uprava_disk`)

Infra-only. No coding / OpenHands / Gateway tools.

## Canonical mounts (after Wave 0 disks)

| SSH alias | Role hostname (target) | LAN IP | Root disk | Data disk | Partition | Mount | Size (avail) | UUID (data) |
|-----------|------------------------|--------|-----------|-----------|-----------|-------|--------------|-------------|
| vm210 | uprava-core | 192.168.33.210 | sdb | **sdc** | sdc1 | `/var/lib/uprava` | 49G (47G) | `228f85af-891c-4b8e-9c70-f983016b0fb5` |
| vm211 | uprava-data | 192.168.33.211 | sda | **sdb** | sdb1 | `/var/lib/uprava-data` | 118G (112G) | `df327377-d0fe-4215-b7e4-ba63bf721843` |
| vm212 | uprava-workers | 192.168.33.212 | sda | **sdc** | sdc1 | `/var/lib/containers` | 157G (149G) | `b3738791-7b0a-4f56-86d4-5b026382e21d` |
| vm213 | uprava-staging | 192.168.33.213 | sda | **sdc** | sdc1 | `/var/lib/uprava-staging` | 49G (47G) | `b6642935-eedb-4115-8231-2f6a44dc6cec` |
| vm214 | uprava-observe | 192.168.33.214 | sda | **sdb** | sdb1 | `/var/lib/uprava-observe` | 49G (47G) | `12acc256-857e-4292-9443-a5960314b266` |
| vm215 | uprava-git | 192.168.33.215 | sda | **sdb** | sdb1 | `/var/opt/gitlab` | 118G (112G) | `3ad780ef-5400-42a4-9e6b-aa74bde3ca5e` |

### Mount rationale (OWNER-PREP §4)

- **core:** `/var/lib/uprava` (not `/opt/uprava`) — keeps existing product deploy on `/` at `/opt/uprava`; artifacts under `artifacts/`.
- **data:** `/var/lib/uprava-data` (not `/var/lib/docker`) — keeps live Docker named volumes; future DB path under `postgres/` / `redis/`.
- **workers:** `/var/lib/containers` + `workspaces/` (Podman / WC).
- **staging:** `/var/lib/uprava-staging` + `nginx/` / `previews/`.
- **observe:** `/var/lib/uprava-observe` + `prometheus/` / `grafana/`.
- **git:** `/var/opt/gitlab` (GitLab Omnibus data; install in 05-04).

### Safety

- Role refuses to format the root disk / refuse mountpoint `/`.
- fstab uses **UUID** + `defaults,nofail`.
- Clone leftover ext4 superblocks with **root UUID** (seen on vm213/vm214) → forced `mkfs.ext4 -F -U random` when data UUID equals root UUID.

### Reboot-safe check

```bash
ssh <alias> 'sudo systemctl daemon-reload; findmnt --verify; findmnt <mount>; df -h <mount>'
```

### Control node Ansible

```bash
# Dedicated venv (broken shebang in legacy .venv-ansible pointed at uklad)
python3 -m venv .venv-ansible-wave0
.venv-ansible-wave0/bin/pip install 'ansible==11.4.0'
cd infra/ansible
../../.venv-ansible-wave0/bin/ansible-playbook -i inventory/hosts.ini playbooks/wave0_disks.yml
```

`.venv-ansible-wave0/` is gitignored.

## Hostname rename status (Task 2 — executed 2026-09-24)

| Alias | Before wipe | After wipe | `/opt/uprava` | Leftover compose |
|-------|-------------|------------|---------------|------------------|
| vm212 | vm212 | **uprava-workers** | removed | api/opa stopped+removed |
| vm213 | vm213 | **uprava-staging** | removed | postgres/redis clone stopped+removed |
| vm214 | vm214 | **uprava-observe** | removed | postgres/redis clone stopped+removed |
| vm215 | vm215 | **uprava-git** | removed | postgres/redis clone stopped+removed |
| vm210 | uprava-core | uprava-core *(no wipe)* | **kept** | product api/opa still running |
| vm211 | uprava-data | uprava-data *(no wipe)* | kept | product postgres/redis still running |

Wipe/rename playbook: `infra/ansible/playbooks/wave0_wipe_rename.yml` (vm212–215 only; asserts `ansible_host` ∈ vm212–215).

Verify:

```bash
for h in vm212 vm213 vm214 vm215; do echo -n "$h "; ssh "$h" 'hostname; test ! -d /opt/uprava && echo clean'; done
ssh vm215 'df -h /var/opt/gitlab'
```

## Inventory

`infra/ansible/inventory/hosts.ini` includes all six Phase 5 groups (`uprava_workers|staging|observe|git`) for Wave 0 playbooks. Firewall/role hardening continues in 05-03+.
