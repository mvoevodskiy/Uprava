# Phase 3: Initiative domain - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-09-19
**Phase:** 03-initiative-domain
**Areas discussed:** CLIENT_DELIVERY economics, PipelineProfile seed, Commercial ratio query, Owner UI shell, Currency/money, Materialize stages, Commercial Project lifecycle, i18n dictionaries

---

## CLIENT_DELIVERY economics

| Option | Description | Selected |
|--------|-------------|----------|
| A | Columns on `initiatives` | |
| B | Fields on `projects` as commercial extension | ✓ |
| C | Only cost_attribution kinds | |
| D | You decide | |

**User's choice:** B — economics on Project 1:1 extension  
**Notes:** Margin derived (order_value − costs); acceptance enum not Approval entity

---

## PipelineProfile seed

| Option | Description | Selected |
|--------|-------------|----------|
| A | JSONB §15A/§15B + initiative_stages instances | ✓ |
| B | Normalized stages only | |
| C | JSONB only, no stages table | |
| D | You decide | |

**User's choice:** A; seed only OWNER_DIRECTED + CLIENT_DELIVERY; Owner toggles instance stages only  
**Notes:** Full stage editor deferred

---

## Commercial ratio query

| Option | Description | Selected |
|--------|-------------|----------|
| A | Domain fn + GET /economics/commercial-ai-cost | ✓ |
| B | Domain + test only, no HTTP | |
| C | Full dashboard UI | |
| D | You decide | |

**User's choice:** A; commercial types AUTONOMOUS/SPONSORED/CLIENT_DELIVERY; exclude OWNER_DIRECTED+INTERNAL; ratio null  
**Notes:** Isolation test = exclusion, not % formula

---

## Owner UI shell

| Option | Description | Selected |
|--------|-------------|----------|
| A | initiatives.html + nav like Approvals | ✓ |
| B | Single index.html | |
| C | You decide | |

**User's choice:** A; create = name+type; client_source if CLIENT_DELIVERY; task_id required on cost  
**Notes:** All UI strings from dictionaries only (hard rule)

---

## Currency / money units

| Option | Description | Selected |
|--------|-------------|----------|
| A | *_minor + currency RUB only | ✓ |
| B | Multi-currency now | |
| C | You decide | |

**User's choice:** A

---

## Materialize stages

| Option | Description | Selected |
|--------|-------------|----------|
| A | Txn delete+insert on profile change/assign | ✓ |
| B | Merge | |
| C | Forbid profile change after first materialize | |
| D | You decide | |

**User's choice:** A for both change and first assign

---

## Commercial Project lifecycle

| Option | Description | Selected |
|--------|-------------|----------|
| A | Auto-create Project 1:1 on CLIENT_DELIVERY create | ✓ |
| B | Manual Project only | |
| C | Auto Project for all types | |
| D | You decide | |

**User's choice:** A for CLIENT_DELIVERY; A (no auto) for other types

---

## i18n dictionaries

| Option | Description | Selected |
|--------|-------------|----------|
| A | apps/web/i18n/ru.json + data-i18n; zero literals | ✓ |
| B | JS module export | |
| C | Dictionary from API | |
| D | You decide | |

**User's choice:** A; migrate Approvals/index/policies too; EN enums in API, RU labels from enums.*

---

## Claude's Discretion

- Exact economics column names on projects
- Whether `tool` cost kind is required in Phase 3
- Exact JSON Schema for pipeline_profiles.config
- Package layout under domain/

## Deferred Ideas

- Full PipelineProfile stage editor
- Extra seed profiles (AUTONOMOUS/INTERNAL/SPONSORED)
- Multi-currency / FX
- AI Cost Ratio % + kill/scale + CFO dashboard (Phase 7)
- LiteLLM writers (Phase 4), coding kernel (Phase 5), Telegram (Phase 6)
