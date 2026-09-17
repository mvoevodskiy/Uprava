# Phase 1 — Variant A production spine — CONTEXT

## Goal

Deploy M0 control plane on two VPS (core + data), with backups/restore-test hooks and kill switches ON. External EDGE nginx deferred.

## Locked inputs (Owner, 2026-09-10)

| Item | Value |
|------|-------|
| SSH aliases | `vm210`, `vm211` (via `mp-gateway`) |
| Mapping | `vm210` → `uprava-core` (192.168.33.210, 6c/8G); `vm211` → `uprava-data` (192.168.33.211, 4c/10G) |
| External DNS (future EDGE) | `dev.mp.aaa0.ru` |
| sudo | passwordless for `aigent` |
| EDGE nginx | **out of scope this pass** — do everything that does not need public ingress |

## In scope

- Hostname rename + `/etc/hosts` private names
- Docker CE on both hosts
- Ansible inventory/playbooks/roles
- Postgres + Redis on `uprava-data` (LAN bind only)
- API image + migrate + run on `uprava-core` (LAN bind `:8000`)
- Kill switches / feature flags per A defaults
- On-box backup + restore-test against data plane
- Smoke: `/health/live`, `/health/ready` via private IP

## Out of scope (this pass)

- Public nginx reverse-proxy / TLS on EDGE
- DNS cutover verification from internet
- Staging / workers / observe VPS
- OPA, Tool Gateway, coding workers
- Off-box encrypted backup destination (document TODO; local verified dump required)

## Success criteria

1. Hosts respond as `uprava-core` / `uprava-data`
2. Core can reach Postgres/Redis on data private IP
3. API ready on `http://192.168.33.210:8000/health/ready`
4. Backup produces dump; restore-test restores into temp DB and reports `verified_restore=true` for that artifact
5. EDGE/nginx left for Owner; docs list expected upstream `http://192.168.33.210:8000`
