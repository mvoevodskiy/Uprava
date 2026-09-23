# Phase 5 — Owner prep & execution instructions (locked inputs)

**Updated:** 2026-09-23  
**Status:** forge **LOCKED A**; vm212–215 resources **verified OK**; next — remaining prep answers / partition+wipe execute  
**Sources:** Owner chat + `05-SPEC.md` / `05-CONTEXT.md` (D-01…D-42)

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
| Git | `vm215` | `192.168.33.215` | `uprava-git` | **6c / ~16 GB / 120 GB** data | GitLab CE — LOCKED A; disk ≥100 ✓ |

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

[uprava_git]
uprava-git ansible_host=vm215 ansible_user=aigent
# Owner: set ansible_host/IP when VM exists; vm215 is recommended alias

[uprava:children]
uprava_core
uprava_data
uprava_workers
uprava_staging
uprava_observe
uprava_git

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

### Connectivity / sizing status (re-verified 2026-09-23)

| Host | SSH | hostname now | CPU | RAM | Data disk (raw) | vs target |
|------|-----|--------------|-----|-----|-----------------|-----------|
| vm210 | OK | `uprava-core` | 6 | ~7.7 Gi | `sdc` **50G** | OK (core) |
| vm211 | OK | `uprava-data` | 4 | ~9.7 Gi | `sdb` **120G** | OK (data) |
| vm212 | OK | `vm212` (rename pending) | **14** | ~15.4 Gi | `sdc` **160G** | OK workers |
| vm213 | OK | `vm213` (rename pending) | **6** | ~9.7 Gi | `sdc` **50G** | OK staging |
| vm214 | OK | `vm214` (rename pending) | **4** | ~5.8 Gi | `sdb` **50G** | OK observe |
| vm215 | OK | `vm215` (rename pending) | **6** | ~15.6 Gi | `sdb` **120G** | OK git (≥100G; RAM≈16) |

Owner tunnel to LAN — enough for preview UAT (no EDGE staging hostname).

**Still pending execute:** partition+mount raw data disks; wipe/rename 212–215; Ansible roles.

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

### Owner decision — **LOCKED A** (2026-09-22)

GitLab CE = primary Phase 5 forge. SPEC/CONTEXT amended (17 requirements; D-41/D-42).

**Owner must provision:** `uprava-git` VM (recommended `vm215`), LAN IP, SSH alias, disks: 10G system + **≥100G** raw data (same pattern as other hosts), **16 GB RAM**, 4–8 vCPU.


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

- [x] **Forge lock A** — GitLab CE primary
- [x] Create `uprava-git` VM (`vm215`, 6c / ~16G / 120G data) — resources OK 2026-09-23
- [x] vm213 / vm214 SSH up — resources OK 2026-09-23
- [x] Remaining prep batch (2026-09-24) — see **§8**
- [ ] Execute Wave 0 (via `/gsd-plan-phase 5`): partition + wipe/rename 212–215 + Ansible + GitLab CE

Destructive wipe **authorized** (Owner: no needed data on 212–215).

---

## 8. Prep decisions LOCKED (Owner 2026-09-24)

| # | Lock | Notes |
|---|------|--------|
| 0 | Wave 0 = **infra only** | partition, wipe/rename, inventory, firewall, GitLab CE, mounts, observe scrape — no coding E2E in Wave 0 |
| 1 | Artifacts = **core local volume** | path under core data disk; Core API/presign. **Migration later:** yes — if Wave 1+ keeps storage behind Core interface, move to MinIO/S3 = config + copy blobs + dual-read window; **medium** effort, not rewrite kernel |
| 2 | Provisional YAML worker rates | see §8.1 — **accounting signal**, not billing; cannot bankrupt; missing rate → skip write + metric (same spirit as model prices), job still runs |
| 3 | OpenHands = pinned official image | see §8.2 |
| 4 | OH LLM via **LiteLLM/Core** | no API keys in job env |
| 5 | Core↔WC = **shared service token** | secrets/variant-a |
| 6 | Canonical mountpoints | §4 / prior list |
| 7 | GitLab **CE Omnibus** pinned | RESEARCH picks version |
| 8 | **LAN HTTP**; TLS only on EDGE nginx for public | TLS≈SSL family; Owner: EDGE cert later; inside LAN HTTP enough |
| 9 | **Wipe 212–215 OK** | no valuable data |
| 10 | `secrets.yml` now; age/SOPS when ready | not Wave 0 blocker |
| 11 | Preview `http://192.168.33.213:<port>/` | **DNS later:** yes — change hostname in config/nginx/UI; ports/allocator unchanged; **low** complexity |
| 12 | Executor creates GitLab fixtures | after GitLab up |
| 13 | Prom+Grafana+exporters | no job alerts |
| 14 | **GitLab `root` password** | Agent generates into `secrets/variant-a/secrets.yml` as `gitlab_root_password`; Owner rotates later out-of-band. **Never paste into chat/logs.** |

### 8.1 Worker/infra rates — how to think (Owner Q)

**Что это:** числа в YAML → `cost_attributions.amount_minor` (копейки RUB), чтобы видеть «сколько сожгли worker/preview», как model prices в `llm/pricing/model_prices.yaml`.

**Откуда брать:** не из прайса облака обязательно. Phase 5 = **provisional** (черновик):
- цель — **относительные** сравнения (этот Task дороже того), не выставление счетов клиенту;
- завысили → в отчётах страшные цифры, **работа не стопорится**;
- занизили / нет цены → attribution skip + metric (как model без price), **job не падает**.

**Не разорит и не заблокирует**, если:
1. Rates только для учёта (нет auto kill-scale по worker cost в Phase 5 — kill-scale = Phase 7 / commercial).  
2. Writer best-effort / skip-on-missing — не fail-closed на coding.  
3. Ставите **низкие** provisional значения и правите YAML когда появятся реальные kWh/VPS цифры.

**★ Defaults для plan (Owner принял 2A — defaults плана):**

```yaml
# worker_prices.yaml (provisional: true) — RUB minor
currency: RUB
provisional: true
# wall-clock billing per minute of job class
classes:
  coding_default:
    minor_per_minute: 50      # 0.50 RUB/min ≈ 30 RUB/hour wall — signal only
  browser_default:
    minor_per_minute: 80
  preview_default:
    minor_per_hour: 20        # 0.20 RUB/hour preview slot
# flat alternative also OK in plan: minor_per_job: 100
```

Позже Owner может подставить: (доля VPS ₽/час × утилизация) или «хочу видеть X». Пока **эти defaults — lock**.

### 8.2 What is OpenHands? (Owner Q)

**OpenHands** — готовый **coding agent** (open-source): в sandbox пишет/правит код, гоняет команды, открывает PR/MR. В Управе это **replaceable worker capability** (ADR-021 / Bootstrap), не control plane и не SoT статусов. Phase 5: Controller поднимает **per-job container** с OH; статусы Task только Core/Gateway.

Docs: https://github.com/OpenHands/OpenHands  

### 8.3 TLS / SSL (Owner Q)

Да: в быту «SSL» = семейство **TLS**. Сертификат на **EDGE nginx** для публички — правильно. **Внутри LAN** Wave 0/Phase 5: HTTP к staging preview и GitLab — OK.

### 8.4 Artifact → object store later; Preview → DNS later

| Change | Feasibility | Rough effort |
|--------|-------------|--------------|
| Core volume → MinIO/S3 | Yes if API is `put/get/presign` behind Core | Medium (migration job + config) |
| LAN IP preview → DNS name | Yes (`uprava-staging.lan` or EDGE host) | Low (config/UI base URL) |

---

## 7. Agent/dev tooling — graphify & similar (analysis 2026-09-23)

**Question:** Are Graphify / CodeGraph / GSD intel maps **mandatory** for Управа / Phase 5?

### What these tools are (not product features)

| Tool | What it does | Where |
|------|----------------|-------|
| **GSD Graphify** (`/gsd:graphify`) | Optional project **knowledge graph** under `.planning/graphs/` for agent navigation | GSD workflow; `config.graphify.enabled` |
| **GSD map-codebase / intel** | Optional JSON codebase index for `/gsd:map-codebase --query` | GSD settings «Intel» |
| **Cursor CodeGraph** (MCP `user-codegraph`) | Local AST symbol graph for the IDE agent (faster reads) | Cursor session / `.codegraph/` |
| **Product graphs** (LangGraph, pgvector, company KG) | Runtime/product — different topic | Tech Spec / Phase 4+ |

### Verdict for Управа

| Item | Mandatory? | Why |
|------|------------|-----|
| Graphify | **No** | GSD default **off**; settings label «No (Recommended)» unless you want dependency graphs. **Absent** from uprava `.planning/config.json` ⇒ disabled. Not in SPEC/REQUIREMENTS/ADR. |
| map-codebase intel index | **No** | Same: optional GSD aid; Phase 5 does not require it. |
| Cursor CodeGraph | **No** for product/DoD | Speeds agent work if indexed; zero impact on Worker/GitLab/OpenHands acceptance. Optional convenience. |
| LangGraph | **Yes** (already) | Product AgentRuntime — Phase 4 shipped; Phase 5 extends coding nodes. Not «graphify». |
| Separate vector DB / RAG graph DB | **No** (bootstrap forbids until proven need) | Tech Spec §118 / Bootstrap — no own vector DB by default; `pgvector` optional later. |

### Recommendation ★

- **Do not** enable Graphify / intel as a Phase 5 blocker or acceptance criterion.  
- **Do not** spend Owner time standing up graph tooling before workers/GitLab.  
- Optional later: enable Graphify if planning friction on a large monorepo justifies it; keep CodeGraph as IDE preference only.  
- Re-review mvOrchestration (SPEC req 16) does **not** require Graphify — normal RESEARCH.md is enough.
- **Backlog:** tracked as **999.6** in ROADMAP — revisit after all active phases (5–7).

---

*Updated: 2026-09-24 — prep §8 locked; next `/gsd-plan-phase 5`*  
*Phase: 05-shared-coding-kernel-m4*
