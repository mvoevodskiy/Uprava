# Phase 5 — Owner prep & execution instructions (locked inputs)

**Updated:** 2026-09-22  
**Status:** partial Owner answers recorded — wait for next message before destructive host cleanup  
**Sources:** Owner chat + `05-SPEC.md` / `05-CONTEXT.md` (D-01…D-40)

This file is the **execution-facing checklist** for infra/GitFlic/secrets. Planner/executor MUST follow locked rows; do not re-ask.

---

## 1. Hosts (LOCKED)

Clones of core/data images. **On first Phase 5 provision wave:** wipe clone leftovers, rename, configure as greenfield roles (not “fix existing uprava install”).

| Role | SSH alias | LAN IP | Target hostname | Sizing (SPEC) | Notes |
|------|-----------|--------|-----------------|---------------|--------|
| Workers | `vm212` | `192.168.33.212` | `uprava-workers` | 14c / 16 GB / **160 GB** disk | Clone remnant today; cleanup required |
| Staging | `vm213` | `192.168.33.213` | `uprava-staging` | 6c / 8 GB / 50 GB | Preview ports **30000–30199** (Owner: free) |
| Observe | `vm214` | `192.168.33.214` | `uprava-observe` | 4c / 6 GB / 50 GB | Prom/Grafana + exporters |
| Core (existing) | `vm210` | `192.168.33.210` | `uprava-core` | keep | Include in disk expand |
| Data (existing) | `vm211` | `192.168.33.211` | `uprava-data` | keep | Include in disk expand |

### Ansible inventory (target after prep)

```ini
[uprava_core]
uprava-core ansible_host=vm210 ansible_user=aigent

[uprava_data]
uprava-data ansible_host=vm211 ansible_user=aigent

[uprava_workers]
uprava-workers ansible_host=vm212 ansible_user=aigent

[uprava_staging]
uprava-staging ansible_host=vm213 ansible_user=aigent

[uprava_observe]
uprava-observe ansible_host=vm214 ansible_user=aigent

[uprava:children]
uprava_core
uprava_data
uprava_workers
uprava_staging
uprava_observe

[uprava:vars]
ansible_python_interpreter=/usr/bin/python3
ansible_become=true
uprava_core_ip=192.168.33.210
uprava_data_ip=192.168.33.211
uprava_workers_ip=192.168.33.212
uprava_staging_ip=192.168.33.213
uprava_observe_ip=192.168.33.214
uprava_external_host=uprava-dev.mp.aaa0.ru
uprava_deploy_root=/opt/uprava
uprava_api_port=8000
uprava_preview_port_start=30000
uprava_preview_port_end=30199
```

### Cleanup / rename / greenfield (execute playbook — NOT done yet in this chat)

On **vm212 / vm213 / vm214** (cloned from 210/211):

1. Stop/disable leftover compose stacks (`uprava` API/Postgres/Redis/OPA if present).
2. Remove `/opt/uprava` (or rename aside once), leftover docker/podman containers/images **except** what base OS needs; wipe clone docker bridge clutter if role ≠ core/data.
3. Clear clone identity: set hostname → `uprava-workers|staging|observe`; fix `/etc/hosts`; regenerate `machine-id` if needed.
4. Ensure SSH + `aigent` sudo still works.
5. Install role from zero via Ansible (workers: Podman rootless + WC; staging: nginx + port pool; observe: Prom/Grafana).
6. **Do not** leave Data-plane credentials on workers/staging.

On **all five** VMs (210–214): expand filesystem to use ≥50 GB provisioned disk (Owner: every VM has ≥50 GB). Probe 2026-09-22: **vm212 `/` shows ~9.8G** — expand required before OpenHands images.

Suggested approach (execute wave; adjust if LVM/GPT differs):

```bash
# Inspect
lsblk -f
sudo growpart /dev/sda 1   # or parted/fdisk if no growpart
sudo resize2fs /dev/sda1   # or xfs_growfs /
df -h /
```

Prefer non-interactive `growpart`+`resize2fs`/`xfs_growfs` over manual `fdisk` when possible. Document actual device names per host in SUMMARY.

### Connectivity status (2026-09-22 probe)

| Host | SSH | Note |
|------|-----|------|
| vm210/211 | assumed OK (existing) | — |
| vm212 | OK | hostname still `vm212`; docker bridges present (clone) |
| vm213 | **FAIL** `No route to host` | Owner: power on / fix routing before execute |
| vm214 | **FAIL** `No route to host` | Owner: power on / fix routing before execute |

Owner has **tunnel with direct access** to internal LAN — sufficient for LAN preview UAT (no EDGE staging hostname required).

---

## 2. Network allowlists — plain language (clarification)

Earlier “списки GitFlic и пакетов” meant **firewall egress allowlist for untrusted coding jobs**, not a homework spreadsheet.

### GitFlic allowlist (LOCKED from Owner)

Jobs / adapters may reach:

- `gitflic.ru` (HTTPS 443)
- `git@gitflic.ru` / SSH git protocol as used by `origin` (port **22** or GitFlic’s git SSH port — confirm on first clone)

**No other forge** in Phase 5.

There is **no separate Owner-provided URL list** beyond this: default address = **gitflic.ru**.

### Package registries (default until Owner tightens)

Coding jobs need to `pip`/`npm`/apt inside sandbox under profile `package_registry`. Until Owner sends a custom deny-list, **Phase 5 default allowlist** is:

| Kind | Hosts (HTTPS 443 unless noted) |
|------|--------------------------------|
| PyPI | `pypi.org`, `files.pythonhosted.org` |
| npm | `registry.npmjs.org` |
| OS packages (if job uses apt) | Ubuntu/Debian mirrors already configured on image **or** `archive.ubuntu.com`, `security.ubuntu.com` |
| Container **image pulls** | done by **Worker Controller** (not job Docker socket): public OH/Playwright base + any mirror Owner documents later |

Owner does **not** need to invent a list now. If later you want “только внутренний mirror” — add it; until then defaults above + gitflic.ru.

### Other network locks

- Preview ports **30000–30199** on staging: **free** (Owner).
- **WORKERS → DATA** (`.210` Postgres/Redis on `.211`): deny (nftables).
- CORE ↔ WORKERS: WC API + callbacks + artifact paths only.

---

## 3. GitFlic (LOCKED + open actions)

| Item | Value |
|------|--------|
| Host | `gitflic.ru` |
| Existing product repo (`origin`) | `git@gitflic.ru:mvoevodskiy/uprava.git` |
| Team / org (Owner) | `https://gitflic.ru/team/uprava-mv` (web may 404 without session; project area `https://gitflic.ru/project/uprava-mv` exists behind login) |
| Fixture repos | **Executor creates** under team `uprava-mv` (Owner request) |

### Access check (2026-09-22)

- `git ls-remote git@gitflic.ru:mvoevodskiy/uprava.git` → **OK** (SSH key for `mvoevodskiy` works).
- Unauthenticated HTTP team URL → 404/login wall — **cannot verify team membership or create repos without GitFlic API/PAT or Owner UI session**.
- **Blocked for agent until Owner provides:** personal/service **GitFlic access token** (API) with rights to create projects under `uprava-mv`, **or** Owner creates empty projects and sends clone URLs.

**Target fixture repos** (create when token available):

1. `uprava-mv/coding-fixture-owner` — OWNER_DIRECTED smoke  
2. `uprava-mv/coding-fixture-client` — CLIENT_DELIVERY smoke  

Minimal content: README + trivial file; default branch `main`.

### Branch / merge policy (explanation — product behavior)

This is **how Управа treats GitFlic branches during coding kernel**, not GitFlic’s global UI settings alone:

| Stage / intent | Branch pattern (convention) | Merge / acceptance |
|----------------|----------------------------|--------------------|
| **IMPLEMENTATION** (dev) | `task/*`, `feat/*`, `job/*` feature branches | **Auto allowed** by OPA policy (no Owner Approval) — agent/adapter may merge to integration branch if policy says so |
| **ACCEPTANCE / DELIVERY / “prod”** | Protected targets: `main` / `master` / `release/*` (and any branch marked protected in GitFlic) | **Owner Approval required** via Core Approvals before merge execute |

**What Owner should set in GitFlic UI (recommended):**

1. Default branch: `main`.  
2. Protect `main` (and `release/*` if used): no direct push; MR required; optional “only maintainers”.  
3. Do **not** protect feature-branch namespaces — so IMPLEMENTATION auto path can work.  
4. Service account used by Управа trusted adapter: permission to push feature branches + open MR to `main`; **merge to `main` only after Approval** (adapter waits for Core Approval tool).

If GitFlic cannot express fine-grained rules, Управа still enforces Approval in Core (CODE-04); GitFlic protect is defense-in-depth.

### Where secrets go (correct method)

**Do not** put GitFlic PAT / WC tokens in `.env` committed to git or in job images.

**Phase 5 method (ADR-018 + existing Variant A pattern):**

1. **Local gitignored plaintext (ops bootstrap)** — extend  
   `secrets/variant-a/secrets.yml` (already gitignored via `secrets/variant-a/*`):

   ```yaml
   # examples — names finalised in plan
   gitflic_api_token: "..."          # service account; create MR / mint short-lived creds
   worker_controller_token: "..."    # Core ↔ WC shared token (or paths to mTLS files)
   grafana_admin_password: "..."
   ```

2. **Ansible** loads that file (as today for postgres/redis/owner token) and templates **runtime env / files only on trusted hosts** (core; never workers full store).

3. **SOPS+age (repo-safe encrypted copy)** — when ready to share encrypted artifacts in git:  
   `secrets/*.enc.yaml` per `.sops.yaml` + age **public** key in `.sops.yaml`; private age key only on Owner laptop / CI secret store.  
   Today `.sops.yaml` still has placeholder age pubkey — **Owner must generate age keypair** and paste public key before first `sops -e` commit.

4. **Runtime SecretReference (DB)** — Core stores reference id + metadata; trusted adapter resolves to plaintext only at inject time into **short-lived** job mount/env (D-20). Workers never get `secrets/variant-a/secrets.yml`.

5. **Job sees:** ephemeral GitFlic deploy token or HTTPS cred for that repo only — not the long-lived API token.

**Owner action next:** create GitFlic **service token** for team `uprava-mv` (or personal token with team rights), store offline, paste into `secrets/variant-a/secrets.yml` when execute starts (agent must not echo it into chat/logs).

---

## 4. Disk layout (VERIFIED 2026-09-22) — not “grow / on same disk”

Owner hypothesis confirmed on reachable hosts: **`/` is a full ~10 GiB system disk**; Spec capacity lives on a **second raw disk with no partition/FS/mount**.

| Host | Role | `/` device | `/` size | Swap | **Data disk (RAW, unused)** | Action |
|------|------|------------|----------|------|------------------------------|--------|
| vm210 | uprava-core | `/dev/sdb1` | **9.8G** (disk `sdb` 10G, partition fills disk) | `sda` 1G | **`sdc` 50G** — no partition | Partition + mkfs + mount (e.g. `/opt/uprava` or `/var/lib/uprava`) |
| vm211 | uprava-data | `/dev/sda1` | **9.8G** | `sdc` 1G | **`sdb` 120G** — no partition | Same → Postgres/Redis/backup data (matches Tech Spec ~120G data) |
| vm212 | workers (clone) | `/dev/sda1` | **9.8G** | `sdb` 1G | **`sdc` 160G** — no partition | Same → Podman/images/workspaces (matches workers 160G) |
| vm213 | staging | — | — | — | **unreachable** | Re-probe when online |
| vm214 | observe | — | — | — | **unreachable** | Re-probe when online |

**Do NOT** expect `growpart`/`resize2fs` on the root partition to consume the 50/120/160G — that free space is **another QEMU disk**, not unallocated sectors after `sdb1`/`sda1`.

### Execute recipe (per host, once online)

```bash
# Example: workers vm212 — large disk is /dev/sdc
sudo parted -s /dev/sdc mklabel gpt
sudo parted -s /dev/sdc mkpart primary ext4 1MiB 100%
sudo mkfs.ext4 -L uprava-data /dev/sdc1
sudo mkdir -p /var/lib/uprava
# fstab by UUID; mount
sudo blkid /dev/sdc1
```

Mountpoint convention (planner may refine):

| Host | Suggested mount | Contents |
|------|-----------------|----------|
| core | `/opt/uprava` or `/var/lib/uprava` | deploy root, artifacts if local |
| data | `/var/lib/postgresql` path or `/var/lib/uprava-data` | DB + Redis persistence + backups |
| workers | `/var/lib/containers` + `/var/lib/uprava-workers` | Podman storage, workspaces, OH images |
| staging | `/var/lib/uprava-staging` | preview workspaces |
| observe | `/var/lib/grafana` / prometheus TSDB | metrics retention |

LVM: **not in use** on probed hosts (no PVs).

### Connectivity note (unchanged)

vm213 / vm214 still **No route to host** at probe time — disk check pending.

## 5. Still waiting on Owner (next message)

Do not start destructive cleanup of 212–214 until:

- [ ] vm213 / vm214 reachable via SSH (power/route)
- [ ] Hypervisor confirmation of disk sizes (especially workers 160 GB)
- [ ] GitFlic token or pre-created fixture repo URLs under `uprava-mv`
- [ ] Remaining prep answers (cost rates, artifact storage preference, OH image pull, etc.)

---

## 6. Deferred / out of scope reminders

EDGE public staging hostname, Telegram, Vault, second worker — not Phase 5 blockers.

---

*Phase: 05-shared-coding-kernel-m4*  
*Next: Owner continues prep answers → then plan-phase / execute with this file as locked ops input*
