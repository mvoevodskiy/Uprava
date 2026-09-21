---
phase: 04-runtime-gateway-m2-m3
plan: 06
subsystem: llm
tags: [litellm, cost-01, pricing, yaml, accounting, best-effort]

requires:
  - phase: 04-runtime-gateway-m2-m3/05
    provides: Agent credentials + test_gateway_m3 agent_deny unskipped (serial edit target)
  - phase: 04-runtime-gateway-m2-m3/02
    provides: litellm pin + model_prices.yaml + Settings.model_prices_path / litellm_api_base
  - phase: 03-initiative-domain
    provides: create_cost_attribution SoT writer
provides:
  - YAML RUB price loader with floor amount_minor
  - In-process litellm.acompletion wrapper (D-06)
  - Best-effort COST-01 writer (skip metric + swallow failures)
  - create_cost_attribution actor_type + commit flags
affects:
  - 04-07 Runtime OWNER_DIRECTED (consumes llm.gateway.client)
  - COST-01 live feed for Task/TaskRun model usage

tech-stack:
  added: []
  patterns:
    - "YAML RUB SoT × usage floor // 1000; ignore LiteLLM USD"
    - "Best-effort attribution after acompletion (D-26)"
    - "Bare Uprava aliases → custom_llm_provider=openai for LiteLLM routing"

key-files:
  created:
    - llm/pricing/loader.py
    - llm/gateway/client.py
    - llm/accounting/writer.py
  modified:
    - domain/initiatives/service.py
    - tests/unit/test_pricing.py
    - tests/integration/test_gateway_m3.py

key-decisions:
  - "Rounding: integer floor (in*rate + out*rate) // 1000 — not round-half-up"
  - "Bare aliases keep pricing key; LiteLLM gets custom_llm_provider=openai for routing"
  - "Settings.model_prices_path / litellm_api_base unchanged from 04-02 — no Settings edit required"

patterns-established:
  - "record_model_cost → create_cost_attribution(kind=model); never raise into completion"
  - "uprava_cost_skip_no_price_total / uprava_cost_write_failed_total module counters"

requirements-completed: [COST-01]

duration: 5min
completed: 2026-09-21
---

# Phase 4 Plan 06: LiteLLM + COST-01 Summary

**In-process LiteLLM `acompletion` writes best-effort `kind=model` cost_attributions from YAML RUB prices; missing price and writer failures never fail the model call.**

## Performance

- **Duration:** 5 min
- **Started:** 2026-09-21T14:49:21Z
- **Completed:** 2026-09-21T14:54:32Z
- **Tasks:** 2/2
- **Files modified:** 6

## Accomplishments

- Pricing loader reads `model_prices.yaml` via `yaml.safe_load`; known alias → floor `amount_minor`; unknown → `None`.
- `llm.gateway.client.acompletion` wraps LiteLLM (optional `api_base`), then best-effort `record_model_cost`.
- `create_cost_attribution` accepts `actor_type` (`owner`|`agent`) and `commit` without breaking Owner `cost.create`.
- Unskipped `test_pricing.py` + `test_cost_live` / `test_cost_skip` green with `mock_response` (no provider keys).

## Task Commits

Each task was committed atomically:

1. **Task 1: Pricing loader + unit tests** - `c77342a` (test RED) → `6673959` (feat GREEN)
2. **Task 2: LiteLLM client + best-effort writer + cost tests** - `b1c321f` (feat)

**Plan metadata:** `58eec92` (docs: complete LiteLLM COST-01 plan)

## Files Created/Modified

- `llm/pricing/loader.py` — `PriceTable` / `load_price_table` / `amount_minor` (floor)
- `llm/gateway/client.py` — in-process `litellm.acompletion` + cost hook
- `llm/accounting/writer.py` — best-effort writer + skip/fail counters
- `domain/initiatives/service.py` — `actor_type` + `commit` on `create_cost_attribution`
- `tests/unit/test_pricing.py` — unskipped pricing math
- `tests/integration/test_gateway_m3.py` — unskipped `cost_live` / `cost_skip`

## Decisions Made

- Floor division for per-1k RUB minor (conservative; documented in loader + tests).
- Bare Uprava model aliases stay the pricing key; LiteLLM routing uses `custom_llm_provider="openai"` when model has no `/`.
- No `apps/api/settings.py` change — fields already landed in 04-02.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical functionality] Bare alias LiteLLM routing**
- **Found during:** Task 2 (`test_cost_live` / `test_cost_skip`)
- **Issue:** LiteLLM rejects bare aliases like `research-cheap` / `no-such-priced-model` without a provider.
- **Fix:** Client sets `custom_llm_provider="openai"` for bare aliases so CI `mock_response` works while pricing remains keyed by the Uprava alias.
- **Files modified:** `llm/gateway/client.py`
- **Verification:** cost_live + cost_skip green
- **Committed in:** `b1c321f`

**2. [Rule 1 - Bug] Floor rounding test arithmetic**
- **Found during:** Task 1 GREEN
- **Issue:** Test expected `99` for `(999*100+200)//1000` but correct floor result is `100`.
- **Fix:** Rewrote assertion to `(9*100)//1000 == 0` vs round-half-up would be `1`.
- **Files modified:** `tests/unit/test_pricing.py`
- **Verification:** `pytest tests/unit/test_pricing.py -q` → 3 passed
- **Committed in:** `6673959`

---

**Total deviations:** 2 auto-fixed (1× Rule 1, 1× Rule 2)
**Impact on plan:** Required for COST-01 CI with Uprava aliases; no scope creep.

## Issues Encountered

None beyond the auto-fixes above.

## User Setup Required

None — CI uses `mock_response` / `LITELLM_LOCAL_MODEL_COST_MAP`; no provider keys.

## Next Phase Readiness

- Runtime (04-07) can call `llm.gateway.client.acompletion` with Task session + initiative/task ids.
- 04-08 UI remains independent; orchestrator runs it next as scheduled.

## Self-Check: PASSED

- FOUND: `llm/pricing/loader.py`, `llm/gateway/client.py`, `llm/accounting/writer.py`, `tests/unit/test_pricing.py`
- FOUND: commits `c77342a`, `6673959`, `b1c321f`
