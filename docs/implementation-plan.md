# Implementation plan — Variant A / Phases 0–1 (M0)

## Done

- Repository layout per Technical Spec §8
- Local DEV: `compose.dev.yml` (PostgreSQL + Redis)
- M0 core: FastAPI, Alembic migrations, Task/TaskRun FSM, audit, transactional outbox
- Minimal Owner Bearer auth
- Kill switches default ON / feature flags OFF
- Spec lock: work modes 1–4, `CLIENT_DELIVERY`, shared coding kernel, always-on cost ([ADR-021](adr/021-initiative-modes-coding-kernel.md))
- **Variant A internal spine (2026-09-10):**
  - `uprava-core` = former vm210 / 192.168.33.210
  - `uprava-data` = former vm211 / 192.168.33.211
  - Ansible under `infra/ansible/`
  - API: `http://192.168.33.210:8000` (LAN)
  - On-box backup + restore-test on data

## Next (Owner EDGE)

- Apply [`infra/edge/CUTOVER.md`](../infra/edge/CUTOVER.md): DNS `uprava-dev.mp.aaa0.ru`, TLS, nginx + 301 from `uklad-dev`
- Optional: add SSH Host aliases `uprava-core` / `uprava-data`

## Later (after A)

| Milestone | Focus |
|-----------|--------|
| M1 | OPA |
| — | 5 VPS topology |
| M2 | LLM + LangGraph runtime |
| M3 | Tool Gateway |
| M4 | Workers + **shared coding kernel** |
| M5 | Writes / Telegram |
| M6–M7 | Initiatives schema + portfolio isolation |

GSD roadmap: `.planning/ROADMAP.md`.
