# Phase 5 — Owner prep & execution instructions (locked inputs)

**Updated:** 2026-09-22 (evening)  
**Status:** partial Owner answers — forge strategy PENDING LOCK; wait before destructive host cleanup  
**Sources:** Owner chat + `05-SPEC.md` / `05-CONTEXT.md` (D-01…D-40)

This file is the **execution-facing checklist** for infra/forge/secrets. Planner/executor MUST follow locked rows; do not re-ask.

---

## 1. Hosts (LOCKED)

Clones of core/data images. **On first Phase 5 provision wave:** wipe clone leftovers, rename, configure as greenfield roles (not "fix existing uprava install").

| Role | SSH alias | LAN IP | Target hostname | Sizing (SPEC) | Notes |
|------|-----------|--------|-----------------|---------------|--------|
| Workers | `vm212` | `192.168.33.212` | `uprava-workers` | 14c / 16 GB / **160 GB** disk | Clone remnant; cleanup required |
| Staging | `vm213` | `192.168.33.213` | `uprava-staging` | 6c / 8 GB / 50 GB | Preview ports **30000–30199** (free) |
| Observe | `vm214` | `192.168.33.214` | `uprava-observe` | 4c / 6 GB / 50 GB | Prom/Grafana + exporters |
| Core (existing) | `vm210` | `192.168.33.210` | `uprava-core` | keep | Partition raw data disk |
| Data (existing) | `vm211` | `192.168.33.211` | `uprava-data` | keep | Partition raw data disk |
| Git (proposed ★) | TBD e.g. `vm215` | TBD | `uprava-git` | **4–8c / 16 GB / ≥100 GB** | GitLab CE — see §3 |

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

# Add when Owner locks GitLab CE (option A):
# [uprava_git]
# uprava-git ansible_host=vm215 ansible_user=aigent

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

### Cleanup / rename / greenfield (execute — NOT started)

On **vm212 / vm213 / vm214** (cloned from 210/211):

1. Stop leftover compose (`uprava` API/Postgres/Redis/OPA if present).
2. Remove `/opt/uprava`, leftover containers/images not needed for new role.
3. Hostname → `uprava-workers|staging|observe`; fix `/etc/hosts`; regenerate `machine-id` if needed.
4. SSH + `aigent` sudo OK.
5. Ansible role from zero (workers: Podman + WC; staging: nginx + ports; observe: Prom/Grafana).
6. **No** Data-plane credentials on workers/staging.

Disk: see **§4** — do **not** growpart root; partition the **separate raw data disk**.

### Connectivity status (2026-09-22)

| Host | SSH | Note |
|------|-----|------|
| vm210/211 | OK | — |
| vm212 | OK | hostname still `vm212`; docker bridges (clone) |
| vm213 | **FAIL** No route | power/route |
| vm214 | **FAIL** No route | power/route |

Owner tunnel to LAN — enough for preview UAT (no EDGE staging hostname).

---

## 2. Network allowlists

### Forge egress (depends on §3 lock)

- If **GitLab CE (A):** allow Workers/Core → `uprava-git` LAN (HTTPS 443 + git SSH 22). No need for `gitflic.ru` in job allowlist (product origin on GitFlic can stay human-only).
- If **GitFlic (B/C):** `gitflic.ru` HTTPS + git SSH as today.

### Package registries (default)

PyPI (`pypi.org`, `files.pythonhosted.org`), npm (`registry.npmjs.org`), Ubuntu mirrors; image pulls by Controller. No custom Owner spreadsheet required until you tighten.

### Other

- Preview **30000–30199** on staging: free.
- WORKERS → DATA: deny.
- CORE ↔ WORKERS: WC API + callbacks + artifacts.

---

## 3. Forge strategy — Owner 2026-09-22 (PENDING LOCK)

### Problem

- Cloud git with teams + CI/CD is too expensive as agent count grows.
- **One shared account** for all agents/humans **violates ACL policy**.
- Therefore consider **self-hosted GitLab**.

This **conflicts** with discuss lock «GitFlic only». Previous GitFlic-only lock is **pending supersede**.

### Recommendation ★

**Primary forge for coding kernel = GitLab CE Self-Managed on LAN.**

| Criterion | Cloud GitFlic/GitHub | Shared bot account | **Self-hosted GitLab CE** |
|-----------|----------------------|--------------------|---------------------------|
| Seat / team / CI cost | Grows with agents | Cheap, **wrong** | CE license $0; pay VPS |
| Per-agent ACL | Soft / paid | Impossible | Users, PATs, deploy tokens, job tokens |
| MR + protected branches | Yes | Yes | First-class; CODE-04 |
| Orch donor fit | GitFlic+GitLab adapters | — | GitLab path mature |
| Network | Egress SaaS | Same | Workers→git on LAN |

**Do not** put Omnibus on: `uprava-data`, `uprava-observe` (6G), `uprava-staging` (8G + previews), `uprava-workers` (RAM vs OpenHands).

**★ New VM `uprava-git`** (e.g. `vm215`):

| Spec | Value |
|------|--------|
| CPU | 4–8 vCPU |
| RAM | **16 GB** ([GitLab install requirements](https://docs.gitlab.com/install/requirements/) baseline; 8 GB = constrained only) |
| Disk | **≥100 GB** data disk (repos, registry, CI artifacts) |
| Net | LAN first |
| Soft | GitLab **CE** Omnibus, version-pinned |

**Identity model:**

1. Humans — personal GitLab users.  
2. Coding jobs — **Project Access Token / Deploy Token** minted by Core trusted adapter per Task (preferred), not one shared PAT.  
3. Service `uprava-bot` — create projects/MR under group; never used as job identity.  
4. Merge to protected `main` — only after **Core Approval** (CODE-04).

CI Runners: optional in Phase 5; MR API is enough for CODE-01…05 day one.

Product repo `git@gitflic.ru:mvoevodskiy/uprava.git`: keep as human origin until migrate; Phase 5 **fixtures** on self-hosted GitLab if A.

### Owner decision (reply A / B / C)

1. **A — ★ GitLab CE = primary Phase 5 forge** (amend SPEC/CONTEXT; provision `uprava-git`).  
2. **B — GitFlic stays Phase 5 forge**; GitLab CE = backlog.  
3. **C — Hybrid:** stand up GitLab CE now; Phase 5 fixtures stay on GitFlic until GitLab stable.

### If A — SPEC/CONTEXT amendments required

- SPEC req 8 / out-of-scope: GitFlic → GitLab CE; GitFlic optional mirror.  
- CONTEXT D-06, D-20, D-21, D-39 + allowlists.  
- Inventory `uprava_git`.  
- Secrets: `gitlab_root_password`, `gitlab_bot_token`, etc. in `secrets/variant-a/secrets.yml`.

### Branch policy (forge-agnostic)

| Stage | Branches | Gate |
|-------|----------|------|
| IMPLEMENTATION | `task/*`, `feat/*`, `job/*` | OPA auto OK |
| ACCEPTANCE / DELIVERY | protected `main` / `release/*` | Owner Approval in Core |

Forge UI: protect `main`; do not protect feature namespaces.

### Secrets placement (unchanged method)

1. Plaintext only in gitignored `secrets/variant-a/secrets.yml`.  
2. Ansible → trusted hosts only.  
3. SOPS+age for encrypted copies (set real age pubkey in `.sops.yaml`).  
4. DB SecretReference → short-lived job inject.  
5. Job never sees root/long-lived bot token.

### GitFlic facts (if B/C or product origin)

| Item | Value |
|------|--------|
| Host | `gitflic.ru` |
| Product origin | `git@gitflic.ru:mvoevodskiy/uprava.git` (SSH OK 2026-09-22) |
| Team | `uprava-mv` |
| Fixtures | create under team if B/C |

---

## 4. Disk layout (VERIFIED 2026-09-22)

**`/` is full ~10 GiB system disk.** Spec capacity is a **second raw disk** (no partition).

| Host | `/` | Raw data disk |
|------|-----|----------------|
| vm210 core | `sdb` 10G | **`sdc` 50G** |
| vm211 data | `sda` 10G | **`sdb` 120G** |
| vm212 workers | `sda` 10G | **`sdc` 160G** |
| vm213/214 | unreachable | re-probe |

`growpart` on root **will not** consume 50/120/160G. Use `parted` + `mkfs.ext4` + mount + fstab UUID.

Suggested mounts: core `/opt/uprava` or `/var/lib/uprava`; data DB paths; workers `/var/lib/containers` + workspaces; staging preview; observe prometheus/grafana; git (if A) `/var/opt/gitlab`.

---

## 5. Still waiting on Owner

- [ ] **Forge lock: A / B / C** (§3)
- [ ] If A: create `uprava-git` VM (IP/alias) + 16G/100G+ disk
- [ ] vm213 / vm214 SSH up
- [ ] Remaining prep (cost rates, artifact store, OH pull, …)
- [ ] If B/C: GitFlic PAT or fixture URLs

Do **not** start destructive cleanup of 212–214 until forge lock + 213/214 reachable (or explicit Owner go-ahead).

---

## 6. Deferred

EDGE public staging, Telegram, Vault, second worker — not Phase 5 blockers.

---

*Phase: 05-shared-coding-kernel-m4*  
*Next: Owner answers A/B/C (+ more prep) → amend SPEC if A → plan-phase / execute*
