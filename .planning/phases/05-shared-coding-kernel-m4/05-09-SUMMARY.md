---
phase: 05-shared-coding-kernel-m4
plan: 09
subsystem: orch-preview
tags: [pathGuard, ports, preview, ttl, quota, fastify, zod, staging, D-09, D-17]

requires:
  - phase: 05-shared-coding-kernel-m4
    provides: CODING_EXECUTORS + OPA preview placeholders (05-08)
  - phase: 05-shared-coding-kernel-m4
    provides: nginx LAN preview scaffolding on uprava-staging (05-05)
  - phase: 05-shared-coding-kernel-m4
    provides: core.previews schema (05-06)
provides:
  - Node orch sidecar (pathGuard / ports 30000–30199 / TTL sweeper) on staging
  - Worker Python path_guard enforce before WC workspace prep (D-17)
  - Gateway preview.create/get/destroy → orch + core.previews LAN URLs
affects:
  - 05-10 GitLab tokens / MR
  - 05-13 Owner UI coding.html PreviewBlock
  - 05-15 Nyquist unskip aggregate

tech-stack:
  added: [fastify@^5.2.1, zod@^3.24.1, vitest, typescript]
  patterns:
    - "Orch in-memory allocator; Postgres core.previews is SoT (no better-sqlite3)"
    - "Python PortAllocator twin for pytest; HttpOrchBackend for Core→staging"
    - "pathGuard realpath allowlist on orch HTTP + workers/sandbox/path_guard.py"

key-files:
  created:
    - orch/package.json
    - orch/src/pathGuard.ts
    - orch/src/ports.ts
    - orch/src/preview.ts
    - orch/src/server.ts
    - workers/sandbox/path_guard.py
    - domain/preview/allocator.py
    - integrations/orch/client.py
    - infra/ansible/roles/uprava_staging/templates/uprava-orch.service.j2
  modified:
    - workers/controller/api.py
    - domain/tools/executors/coding.py
    - domain/tools/registry.py
    - apps/api/settings.py
    - infra/ansible/roles/uprava_staging/tasks/main.yml
    - infra/ansible/roles/uprava_core/templates/core.env.j2
    - tests/unit/test_path_guard.py
    - tests/unit/test_preview_allocator.py

key-decisions:
  - "Owner approved fastify + zod (approved-packages) before npm install"
  - "Orch systemd unit only on uprava_staging (D-09); Core orch_base_url → 192.168.33.213:9090"
  - "Preview.id reuses orch allocation UUID so destroy frees the same port"
  - "Cancel path cleans linked active previews (Pitfall 4)"

patterns-established:
  - "set_orch_client_override + InMemoryOrchBackend for unit tests"
  - "Ansible sync orch/ → /opt/uprava-orch + npm build + uprava-orch.service"

requirements-completed: [CODE-03]

duration: 10min
completed: 2026-09-24
---

# Phase 5 Plan 09: Orch pathGuard/ports/preview Summary

**Node orch sidecar on uprava-staging with pathGuard + port pool 30000–30199 + TTL sweeper, worker Python FS enforce, and Gateway preview.* tools writing core.previews LAN URLs.**

## Performance

- **Duration:** 10 min
- **Started:** 2026-09-24T08:35:38Z
- **Completed:** 2026-09-24T08:45:51Z
- **Tasks:** 3/3 (Task 1 human package approval + Tasks 2–3 TDD)
- **Files modified:** ~28

## Accomplishments

- Ported mvOrchestration pathGuard / ResourceAllocator / startSweeper into `orch/` (fastify+zod only; no SQLite SoT)
- Worker `path_guard.py` called from WC `create_job` before runtime start (D-17)
- Ansible deploys `uprava-orch` systemd unit on staging only (D-09)
- Gateway `preview.create` / `get` / `destroy` allocate via orch, persist `core.previews`, LAN `http://192.168.33.213:<port>/`
- Quota ≈3/initiative deny; TTL sweeper + destroy-on-read expiry free ports

## Task Commits

1. **Task 1: Verify ASSUMED npm packages** — checkpoint `approved-packages` (Owner «Принимаю»; no code commit)
2. **Task 2 RED: pathGuard + allocator tests** — `ecdcd12` (test)
3. **Task 2 GREEN: orch + worker path_guard + Ansible** — `5925905` (feat)
4. **Task 3 RED: preview Gateway registration tests** — `145a3f6` (test)
5. **Task 3 GREEN: preview.* executors + OrchClient** — `ac3078a` (feat)

**Plan metadata:** `13b45f7` (docs: complete plan)

## Files Created/Modified

- `orch/src/pathGuard.ts` / `ports.ts` / `preview.ts` / `server.ts` — staging sidecar HTTP API
- `workers/sandbox/path_guard.py` — realpath allowlist for WC
- `domain/preview/allocator.py` — Python twin for pytest / in-memory orch
- `integrations/orch/client.py` — HttpOrchBackend + InMemoryOrchBackend
- `domain/tools/executors/coding.py` — preview.* + cancel cleanup
- `infra/ansible/roles/uprava_staging/` — Node install + orch unit templates

## Decisions Made

- Packages: fastify + zod approved by Owner before install (blocking-human checkpoint)
- Orch placement: staging only; Core uses `ORCH_BASE_URL=http://192.168.33.213:9090`
- Preview SoT: Postgres `core.previews`; orch holds ephemeral port reservations only

## Deviations from Plan

None - plan executed as written after package approval.

## Auth / Checkpoint Gates

- **Task 1:** Owner typed `approved-packages` (user «Принимаю») for fastify/zod legitimacy — proceeded to npm install

## Issues Encountered

None

## User Setup Required

None for local unit tests. Staging deploy: apply `uprava_staging` role (installs Node + `uprava-orch`); Core env gets `ORCH_BASE_URL` via `core.env.j2`.

## Next Phase Readiness

- CODE-03 mechanics ready for UI PreviewBlock (05-13) and Nyquist aggregate (05-15)
- OpenHands / browser profile still 05-11; merge tools 05-12

## Self-Check: PASSED

- Found: orch pathGuard/ports/preview/server, workers path_guard, domain allocator, OrchClient, coding preview executors
- Found commits: ecdcd12, 5925905, 145a3f6, ac3078a

---
*Phase: 05-shared-coding-kernel-m4*
*Completed: 2026-09-24*
