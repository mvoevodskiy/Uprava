---
phase: 04-runtime-gateway-m2-m3
plan: 02
subsystem: database
tags: [langgraph, litellm, alembic, postgres, pricing, gateway]

requires:
  - phase: 04-runtime-gateway-m2-m3/01
    provides: Wave 0 Nyquist stubs + validation scaffolding
  - phase: 03-initiative-domain
    provides: Alembic 0003 head + core.agents + expand-only migration pattern
provides:
  - Pinned langgraph 1.2.11 / langgraph-checkpoint-postgres 3.1.2 / litellm 1.102.0 in pyproject + .venv
  - core.gateway_idempotency + core.agent_credentials (Alembic 0004)
  - ORM GatewayIdempotency + AgentCredential
  - Settings model_prices_path / litellm_api_base / retention / external_read_mode
  - llm/pricing/model_prices.yaml RUB seed
affects:
  - 04-03 gateway pipeline
  - 04-05 agent credentials
  - 04-06 litellm accounting
  - 04-07 langgraph runtime

tech-stack:
  added: [langgraph==1.2.11, langgraph-checkpoint-postgres==3.1.2, litellm==1.102.0]
  patterns: [expand-only Alembic named CHECK/UNIQUE, hash-only credentials, YAML RUB price table]

key-files:
  created:
    - storage/migrations/versions/0004_runtime_gateway.py
    - llm/pricing/model_prices.yaml
    - scripts/check_gateway_tables.py
  modified:
    - pyproject.toml
    - storage/db/models.py
    - apps/api/settings.py

key-decisions:
  - "Owner approved PyPI legitimacy for langgraph/litellm pins before .venv install (T-04-SC)"
  - "PyYAML not pinned — available transitively via langchain-core after litellm/langgraph install"
  - "In-process libs only — no new compose services (D-05/D-07/D-08)"
  - "agent_credentials stores token_hash only; plaintext never persisted (D-13 / T-04-01)"

patterns-established:
  - "Gateway DDL: UNIQUE(idempotency_key) + status CHECK in_progress|completed|failed"
  - "Credential DDL: UNIQUE(token_hash) + FK agent_id → core.agents"
  - "Settings.external_read_mode=fixture default for CI"

requirements-completed: []  # foundations only; PLT-03/COST-01 live delivery in later Phase 4 plans

duration: 4min
completed: 2026-09-21
---

# Phase 4 Plan 02: Runtime deps + gateway DDL Summary

**Pinned LangGraph/LiteLLM into project .venv and landed expand-only Alembic 0004 (`gateway_idempotency` + hash-only `agent_credentials`) with Settings and RUB price YAML foundations.**

## Performance

- **Duration:** 4 min
- **Started:** 2026-09-21T14:09:36Z
- **Completed:** 2026-09-21T14:13:51Z
- **Tasks:** 3/3 (Task 1 checkpoint satisfied by Owner resume)
- **Files modified:** 6

## Accomplishments

- Exact pins `langgraph==1.2.11`, `langgraph-checkpoint-postgres==3.1.2`, `litellm==1.102.0` in `pyproject.toml`; importable from `.venv` (no compose sidecars).
- Alembic `0004_runtime_gateway` applied on compose Postgres `:5434`; `scripts/check_gateway_tables.py` green.
- Settings expose pricing path, optional LiteLLM base, 7-day idempotency retention, and `external_read_mode=fixture`.
- Seed `llm/pricing/model_prices.yaml` with `currency: RUB`, `unit: per_1k_tokens`, alias `research-cheap`.

## Task Commits

Each task was committed atomically:

1. **Task 1: Verify PyPI package legitimacy** - _(checkpoint)_ Owner resume «Принимаю» / approved — no code commit
2. **Task 2: Pin deps + install into .venv** - `a177d6b` (feat)
3. **Task 3: Alembic 0004 + ORM + Settings + price YAML** - `4dbf729` (feat)

**Plan metadata:** `99982fe` (docs: complete plan)

## Files Created/Modified

- `pyproject.toml` — Phase 4 runtime pins
- `storage/migrations/versions/0004_runtime_gateway.py` — expand-only DDL
- `storage/db/models.py` — `GatewayIdempotency`, `AgentCredential`
- `apps/api/settings.py` — pricing / LiteLLM / retention / external_read_mode
- `llm/pricing/model_prices.yaml` — RUB seed table
- `scripts/check_gateway_tables.py` — post-migrate assertion

## Decisions Made

- Owner human-verify gate passed before install (T-04-SC).
- PyYAML not added as direct dep — transitive from langchain-core; YAML load path ready for later plans.
- Libraries run in-process inside uprava-core only (D-05/D-07/D-08).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Reverted premature PLT-03 complete mark**
- **Found during:** State updates after Task 3
- **Issue:** `requirements.mark-complete` from plan frontmatter checked PLT-03 before Gateway exists
- **Fix:** Unchecked PLT-03 in REQUIREMENTS.md; remains open until Gateway/410 waves
- **Files modified:** `.planning/REQUIREMENTS.md`
- **Commit:** _(same docs follow-up)_

## Auth Gates

- **Task 1:** Package legitimacy human-verify — Owner approved; install proceeded in Task 2.

## Threat Flags

None beyond plan threat model (T-04-SC mitigated by verify+pin; T-04-01 hash-only credentials; T-04-02 UNIQUE key).

## Known Stubs

None in this plan's deliverables — schema/Settings/seed only; Gateway/Runtime modules remain Wave 0 stubs from 04-01 until later plans.

## Self-Check: PASSED

- FOUND: storage/migrations/versions/0004_runtime_gateway.py
- FOUND: storage/db/models.py, apps/api/settings.py, llm/pricing/model_prices.yaml, scripts/check_gateway_tables.py, pyproject.toml
- FOUND: commits a177d6b, 4dbf729
- Verified: `make migrate` + `scripts/check_gateway_tables.py` exit 0; pinned imports OK
