# Company OS

Control plane for an autonomous multi-agent company. Agents are replaceable; authority is deterministic.

## Work modes

| # | Mode | Typical `initiative_type` |
|---|------|---------------------------|
| 1 | Autonomous business pipeline | `AUTONOMOUS_COMMERCIAL` |
| 2 | Development for Owner / trusted | `OWNER_DIRECTED` (+ `INTERNAL_CAPABILITY`) |
| 3 | Commercial delivery to external clients | `CLIENT_DELIVERY` |
| 4 | Mixed | `parent_initiative_id` / profile composition |

External clients may be Owner-provided or found via the business pipeline (`client_source`). **One shared coding kernel** serves all modes. **Development cost is always attributed**; portfolio P&L stays isolated (see [ADR-021](docs/adr/021-initiative-modes-coding-kernel.md)).

## Status

**M0** — deterministic core without LLM: FastAPI, PostgreSQL, Redis, Task/Run state machines, audit, transactional outbox. Initiative / coding kernel — specified, not yet in schema.

## Quick start (local DEV)

```bash
cp .env.example .env
make up          # postgres :5434 + redis :6381
make install     # creates .venv
make migrate
make api         # http://127.0.0.1:8000
make test
```

Local ports avoid clashes with other projects (5434 / 6381).
Owner API token defaults to `dev-owner-token` (see `.env.example`). Header: `Authorization: Bearer <token>`.

## Layout

See Technical Spec §8. Specs live in `spec/`. Planning: `.planning/`.

## Kill switches (default ON for A)

All `DISABLE_*` flags default to `true` so external writes, workers, self-modification, and autonomous deploy stay off until later milestones.

## Backups

`make backup` / `make restore-test` are **STUBS** — see [`infra/backup/README.md`](infra/backup/README.md). A full encrypted off-box backup + restore-test system is still required before production data matters.
