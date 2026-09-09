# Implementation plan — Variant A / Phases 0–1 (M0)

## Done in this milestone

- Repository layout per Technical Spec §8
- Local DEV: `compose.dev.yml` (PostgreSQL + Redis)
- M0 core: FastAPI, Alembic migrations, Task/TaskRun FSM, audit, transactional outbox
- Minimal Owner Bearer auth
- Kill switches default ON / feature flags OFF
- Spec lock: work modes 1–4, `CLIENT_DELIVERY`, shared coding kernel, always-on development cost ([ADR-021](adr/021-initiative-modes-coding-kernel.md))

## Next (needs Owner SSH)

- Ansible roles for `company-core` + `company-data`
- Deploy M0 image, backups + restore test
- Optional nginx EDGE route

## Later (after A)

| Milestone | Focus |
|-----------|--------|
| M1 | OPA |
| — | 5 VPS topology |
| M2 | LLM + LangGraph runtime |
| M3 | Tool Gateway |
| M4 | Workers + **shared coding kernel** (OpenHands and/or orch-sidecar: worktrees, preview, ports) |
| M5 | Writes / Telegram (approvals + shop intake for OWNER_DIRECTED / CLIENT_DELIVERY) |
| M6–M7 | Initiatives schema (`initiative_type`, `client_source`, cost_attributions), PipelineProfile, portfolio isolation reports |

GSD roadmap: `.planning/ROADMAP.md`.
