---
phase: 05-shared-coding-kernel-m4
plan: 05
subsystem: infra
tags: [podman, nginx, prometheus, grafana, ansible, workers, staging, observe, plt-04]

requires:
  - phase: 05-shared-coding-kernel-m4
    provides: Inventory + firewall + data-disk mounts + GitLab CE on uprava-git (05-02..05-04)
provides:
  - Podman rootless on uprava-workers (no DinD / no job docker.sock)
  - nginx LAN preview scaffolding on uprava-staging (ports 30000–30199)
  - Prometheus + Grafana observe scrape of core/workers/staging/git
  - wc_service_token + grafana_admin_password in gitignored secrets.yml
affects:
  - 05-07 Worker Controller binary/systemd on workers
  - 05-09 orch preview upstream snippets on staging
  - 05-11 OpenHands image preload (optional)

tech-stack:
  added:
    - podman 4.3 rootless (+ uidmap, slirp4netns, fuse-overlayfs, passt)
    - nginx 1.22 LAN preview
    - prometheus 2.42 (Debian)
    - grafana/grafana-oss:11.2.0 (Docker)
    - prometheus-node-exporter
  patterns:
    - "Workers: Podman only for jobs; Docker daemon disabled; no docker.sock in job profiles"
    - "Forge secrets + WC/Grafana secrets only in gitignored secrets.yml + Ansible no_log"
    - "Observe: scrape/health only — no job-specific alert rules (D-30)"

key-files:
  created:
    - infra/ansible/roles/uprava_workers/
    - infra/ansible/roles/uprava_staging/
    - infra/ansible/roles/uprava_observe/
    - infra/ansible/roles/uprava_node_exporter/
    - docs/ops/observe-m4.md
  modified:
    - infra/ansible/playbooks/site.yml
    - infra/ansible/inventory/group_vars/uprava_workers/main.yml
    - infra/ansible/inventory/group_vars/uprava_staging/main.yml
    - infra/ansible/inventory/group_vars/uprava_observe/main.yml
    - infra/ansible/inventory/group_vars/uprava_git/main.yml
    - secrets/variant-a/secrets.yml

key-decisions:
  - "Podman rootless as aigent; CONTAINERS_STORAGE_CONF + graphroot on /var/lib/containers"
  - "Disable Docker daemon on workers (clone remnant) — D-05 / T-05-SBX"
  - "Grafana via Docker because apt.grafana.com returns 403 from LAN VMs"
  - "uprava-git node_exporter on :9101 (Omnibus already owns 127.0.0.1:9100)"
  - "wc_service_token generated in secrets.yml for Core↔WC (OWNER-PREP §8 lock 5); WC binary deferred to 05-07"

patterns-established:
  - "Host roles assert uprava_role_* before mutating"
  - "Preview nginx include.d at /etc/nginx/uprava-preview.d for orch 05-09"
  - "Observe scrape targets listed even when optional cadvisor is down"

requirements-completed: [PLT-04]

duration: 35min
completed: 2026-09-24
---

# Phase 5 Plan 05: Workers / Staging / Observe Summary

**Podman rootless on workers, nginx LAN preview on staging, and Prometheus+Grafana scrape on observe — infra ready for WC/orch deploys**

## Performance

- **Duration:** ~35 min
- **Started:** 2026-09-24T06:03:11Z
- **Completed:** 2026-09-24T06:38:14Z
- **Tasks:** 2/2
- **Files modified:** 26 (roles + site.yml + group_vars + ops doc; secrets gitignored)

## Accomplishments

- `uprava_workers`: Podman rootless for `aigent`, workspaces on `/var/lib/containers`, Docker daemon stopped, WC systemd placeholder for 05-07, `wc_service_token` in secrets
- `uprava_staging`: nginx listens on `192.168.33.213:80`, preview include.d, firewall 30000–30199 open
- `uprava_observe`: Prometheus scrapes node exporters (core/workers/staging/git/self all **up**); Grafana OSS container on `:3000`; ops doc with «no job alerts»

## Task Commits

1. **Task 1: Workers Podman + staging nginx roles** — `cd2f729` (feat)
2. **Task 2: Observe Prometheus/Grafana scrape** — `fac84b6` (feat)

**Plan metadata:** _(see final docs commit)_

## Files Created/Modified

- `infra/ansible/roles/uprava_workers/` — Podman rootless + no docker.sock policy
- `infra/ansible/roles/uprava_staging/` — nginx LAN preview scaffolding
- `infra/ansible/roles/uprava_observe/` — Prom scrape + Grafana container
- `infra/ansible/roles/uprava_node_exporter/` — peer exporters (core/git)
- `infra/ansible/playbooks/site.yml` — wired workers/staging/observe/exporters plays
- `docs/ops/observe-m4.md` — LAN URLs, scrape table, no job alerts

## Decisions Made

- Rootless Podman with explicit `CONTAINERS_STORAGE_CONF` (Debian ignores user storage.conf without it)
- Grafana Docker image instead of apt (VM→apt.grafana.com 403)
- Git host exporter on 9101 to avoid Omnibus localhost:9100 clash

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Rootless Podman permission / storage.conf**
- **Found during:** Task 1
- **Issue:** `podman info` failed (root-owned graphroot; user storage.conf not loaded without env)
- **Fix:** recursive chown on graphroot; set `HOME` + `XDG_RUNTIME_DIR` + `CONTAINERS_STORAGE_CONF` for verify; profile.d export for WC later
- **Files modified:** `infra/ansible/roles/uprava_workers/tasks/main.yml`
- **Committed in:** `cd2f729`

**2. [Rule 1 - Bug] nginx reload left wrong listen socket**
- **Found during:** Task 1 verify
- **Issue:** After config change, workers still on `0.0.0.0:80` until full restart
- **Fix:** handler uses `state: restarted` instead of reload
- **Files modified:** `infra/ansible/roles/uprava_staging/handlers/main.yml`
- **Committed in:** `cd2f729`

**3. [Rule 3 - Blocking] Grafana apt 403 from LAN VMs**
- **Found during:** Task 2
- **Issue:** `apt.grafana.com` / packages.grafana.com return HTTP 403 from observe VM
- **Fix:** run `grafana/grafana-oss:11.2.0` via Docker (pull works); document in `observe-m4.md`
- **Files modified:** `infra/ansible/roles/uprava_observe/tasks/main.yml`, `docs/ops/observe-m4.md`
- **Committed in:** `fac84b6`

**4. [Rule 3 - Blocking] Git node_exporter port clash**
- **Found during:** Task 2
- **Issue:** Omnibus already binds `127.0.0.1:9100`
- **Fix:** host exporter on `:9101`; scrape target updated
- **Files modified:** `uprava_node_exporter`, `group_vars/uprava_git`, observe defaults
- **Committed in:** `fac84b6`

**5. [Rule 2 - Security] Grafana admin password from secrets**
- **Found during:** Task 2 (T-05-05-02)
- **Issue:** Default Grafana admin password must not remain unset
- **Fix:** generate `grafana_admin_password` in secrets.yml; pass via container env (`no_log`)
- **Files modified:** secrets.yml (gitignored), observe role
- **Committed in:** `fac84b6` (role only)

---

**Total deviations:** 5 auto-fixed (Rules 1/2/3)
**Impact on plan:** Necessary for correctness/security; no scope creep beyond D-30 observe stack.

## Issues Encountered

- Clone remnant Docker on workers — stopped/disabled as job runtime (not removed packages)
- Debian Prometheus `ARGS` multiline in `/etc/default/prometheus` ignored by EnvironmentFile — collapsed to single line

## User Setup Required

None - no external service configuration required. Owner may rotate `grafana_admin_password` after first LAN login.

## Next Phase Readiness

- Ready for **05-07** WC binary + systemd on workers (token already in secrets)
- Ready for **05-09** orch preview snippets into `/etc/nginx/uprava-preview.d`
- Optional cadvisor still **down** (documented); Loki skipped

## Threat Flags

None — surfaces match plan threat model (WC token + Grafana admin in secrets; no new unauth endpoints beyond LAN Prom/Grafana)

## Known Stubs

- WC systemd unit is **placeholder only** (`*.placeholder`) — intentional; ExecStart in 05-07
- OpenHands image preload not done — intentional (plan: optional / 05-11)

## Self-Check: PASSED

- FOUND: `infra/ansible/roles/uprava_workers/tasks/main.yml`
- FOUND: `infra/ansible/roles/uprava_staging/tasks/main.yml`
- FOUND: `infra/ansible/roles/uprava_observe/tasks/main.yml`
- FOUND: `docs/ops/observe-m4.md`
- FOUND: commit `cd2f729`
- FOUND: commit `fac84b6`

---
*Phase: 05-shared-coding-kernel-m4*
*Completed: 2026-09-24*
