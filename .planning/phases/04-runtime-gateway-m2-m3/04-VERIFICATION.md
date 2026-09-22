---
phase: 04-runtime-gateway-m2-m3
verified: 2026-09-21T17:50:50Z
status: passed
score: 3/3 must-haves verified
overrides_applied: 0
human_verification:
  - test: "Открыть /ui/initiatives.html, создать инициативу; в Network не должно быть REST /initiatives"
    expected: "Создание через POST /v1/gateway/execute; RU-баннеры deny/approval_required при соответствующих ответах"
    why_human: "Browser sessionStorage + визуальные баннеры; VALIDATION Manual-Only"
    result: pass
    verified: "2026-09-22T10:54:00+03:00"
  - test: "На /ui/agents.html выпустить токен агента, затем отозвать"
    expected: "Plaintext токена один раз; после revoke Agent-вызовы deny"
    why_human: "Secrets UX / one-time reveal нельзя надёжно проверить без браузера"
    result: pass
    verified: "2026-09-22T10:54:00+03:00"
---

# Phase 4: Runtime & Gateway (M2–M3) Verification Report

**Phase Goal:** LangGraph as AgentRuntime only (not SoT); LiteLLM accounting feeds COST-01; Tool Gateway + OPA on all side effects.
**Verified:** 2026-09-21T17:50:50Z
**Human UAT:** 2026-09-22T10:54:00+03:00 — 6/6 pass (`04-UAT.md`)
**Status:** passed
**Re-verification:** Yes — after gap_closure 04-11/04-12 + local OPA + core redeploy

## Goal Achievement

### Observable Truths

| #   | Truth   | Status     | Evidence       |
| --- | ------- | ---------- | -------------- |
| 1   | OWNER_DIRECTED TaskRun runs via LangGraph with ≥1 LiteLLM completion; Task.status only via Core/Gateway | ✓ VERIFIED | `orchestration/langgraph/owner_directed.py` model_node → `llm_client.acompletion`; transitions via Gateway `task.transition`; cancel test asserts Task.status unchanged (`test_runtime_start_inspect_cancel_not_sot`); happy path → `SUCCEEDED` via Gateway (`test_owner_directed_happy_path`) |
| 2   | Domain JSON and side effects only through Tool Gateway + OPA; former Owner CRUD and `/actions/request` return 410 | ✓ VERIFIED | `POST /v1/gateway/execute` → `pipeline.gateway_execute` → `PolicyService.evaluate_tool`; retired routes in `gone.py` / `initiatives.py` / `actions.py` / `api.py` raise 410; Owner UI domain ops use `gatewayExecute` only (no `apiFetch` to `/initiatives|…`); `test_gone_410`, `test_gateway_allow_deny` |
| 3   | Live model completions attribute COST-01 (`kind=model`) best-effort from YAML RUB prices | ✓ VERIFIED | `llm/gateway/client.py` → `record_model_cost` → `create_cost_attribution(kind="model")`; amounts from `llm/pricing/loader.py` × `model_prices.yaml` (RUB minor); skip/fail metrics never fail completion; `test_cost_live`, `test_cost_skip`, unit `test_pricing.py` |

**Score:** 3/3 truths verified

### Required Artifacts

| Artifact | Expected | Status | Details |
| -------- | -------- | ------ | ------- |
| `domain/tools/pipeline.py` | Ordered gateway_execute PEP | ✓ VERIFIED | 414 lines; evaluate_tool → idempotency → audit → execute |
| `domain/tools/registry.py` | Phase-4 tool set + §22 | ✓ VERIFIED | 54 tools; all 16 `ACTION_TYPES` present; coding/telegram/git NOT_IMPLEMENTED |
| `apps/api/routes/gateway.py` | POST /v1/gateway/execute | ✓ VERIFIED | Wired to `gateway_execute`; missing key → 400 |
| `domain/tools/idempotency.py` | Postgres begin/complete + retention | ✓ VERIFIED | UNIQUE key; purge via `ops.run_idempotency_retention_cleanup` |
| `orchestration/runtime/service.py` | start/resume/cancel/inspect | ✓ VERIFIED | `asyncio.create_task`; Agent Bearer Gateway side effects |
| `orchestration/langgraph/owner_directed.py` | OWNER_DIRECTED graph | ✓ VERIFIED | LiteLLM + interrupt/resume + task.transition |
| `orchestration/langgraph/checkpointer.py` | AsyncPostgresSaver | ✓ VERIFIED | In-process lifespan; no new compose service |
| `llm/gateway/client.py` | litellm.acompletion wrapper | ✓ VERIFIED | Best-effort cost hook |
| `llm/accounting/writer.py` | kind=model writer | ✓ VERIFIED | Reuses `create_cost_attribution` |
| `llm/pricing/model_prices.yaml` | RUB per_1k seed | ✓ VERIFIED | `research-cheap` priced |
| `storage/migrations/versions/0004_runtime_gateway.py` | DDL idempotency + credentials | ✓ VERIFIED | Expand-only 0004 |
| `domain/tools/executors/*` | Domain / approvals / agent / §22 / external | ✓ VERIFIED | Live executors wrap Core services |
| `apps/api/routes/gone.py` + retired routers | 410 Gone | ✓ VERIFIED | Hard 410, no dual-run |
| `apps/web/js/gateway.js` + `tool-map.js` | Owner UI Gateway client | ✓ VERIFIED | UUID idempotency; RU banners + approvals deep link |
| `apps/web/agents.html` | Agents credentials UI | ✓ VERIFIED | Issue/revoke + nav Агенты |
| `policies/opa/uprava/authz.rego` + seed | tool_id + subject.type | ✓ VERIFIED | Seed JSON present |
| `04-VALIDATION.md` | nyquist_compliant: true | ✓ VERIFIED | Frontmatter true; map rows ✅ |

### Key Link Verification

| From | To | Via | Status | Details |
| ---- | -- | --- | ------ | ------- |
| `apps/api/routes/gateway.py` | `pipeline.gateway_execute` | route handler | ✓ WIRED | Direct await |
| `pipeline.py` | `PolicyService.evaluate_tool` | OPA before mutate | ✓ WIRED | Line ~225 |
| Domain executors | Core services | executor wrap | ✓ WIRED | e.g. `create_initiative`, approvals |
| Agent Bearer | `agent_credentials.token_hash` | SHA-256 lookup | ✓ WIRED | `identity.resolve_gateway_subject` |
| `llm/accounting/writer.py` | `create_cost_attribution` | reuse SoT | ✓ WIRED | kind=model |
| Runtime graph | `gateway_execute` | Agent credential D-14 | ✓ WIRED | `_gw` / in-process |
| Checkpointer | `AsyncPostgresSaver` | lifespan | ✓ WIRED | `checkpointer.py` |
| Owner UI JS | `POST /v1/gateway/execute` | `gatewayExecute` | ✓ WIRED | initiatives/approvals/agents |
| §22 tool_ids | `ACTION_TYPES` | registry 1:1 | ✓ WIRED | 16/16, missing=[] |
| Agent approval_required | interrupt / `runtime.resume` | LangGraph | ✓ WIRED | `test_section22_agent_interrupt_resume` |
| Retired REST | 410 Gone | gone helpers | ✓ WIRED | initiatives/actions/api/approvals/policies |

### Data-Flow Trace (Level 4)

| Artifact | Data Variable | Source | Produces Real Data | Status |
| -------- | ------------- | ------ | ------------------ | ------ |
| OWNER_DIRECTED model_node | LiteLLM resp + cost row | `acompletion` → `record_model_cost` → DB | Yes (mock_response in CI; YAML price) | ✓ FLOWING |
| Gateway execute | OPA decision → executor result | PolicyService + Core services | Yes (DB mutations via executors) | ✓ FLOWING |
| Cost list (UI path) | cost.list tool | Gateway → domain cost service | Yes (same SoT as Phase 3 writer) | ✓ FLOWING |
| Agents page | agent.list / credential.* | Gateway tools | Yes (DB agent_credentials) | ✓ FLOWING |
| External read | outcome SUCCESS/UNKNOWN | fixture or allowlisted httpx | Yes (fixture bodies / UNKNOWN on break) | ✓ FLOWING |

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
| -------- | ------- | ------ | ------ |
| Full automated suite | `DATABASE_URL=… OWNER_API_TOKEN=dev-owner-token .venv/bin/pytest tests -q` | 87 passed in 21.28s | ✓ PASS |
| §22 registry coverage | Python: all `ACTION_TYPES` in `get_registry().ids()` | 16/16, missing=[] | ✓ PASS |
| Runtime deps pinned | `pyproject.toml` langgraph 1.2.11, checkpoint-postgres 3.1.2, litellm 1.102.0 | Present + importable | ✓ PASS |
| No Wave 0 skips | `rg 'M3 Wave 0 stub' tests/` | No matches | ✓ PASS |
| No new compose LLM/runtime | `rg litellm\|langgraph compose*.yml` | No matches (D-08) | ✓ PASS |

### Probe Execution

| Probe | Command | Result | Status |
| ----- | ------- | ------ | ------ |
| — | — | Phase does not declare `scripts/*/tests/probe-*.sh` | SKIPPED |

### Requirements Coverage

| Requirement | Source Plan | Description | Status | Evidence |
| ----------- | ---------- | ----------- | ------ | -------- |
| PLT-03 | 04-03..10, ROADMAP | Tool Gateway mandatory boundary (M3) | ✓ SATISFIED | Gateway PEP + 410 retired surfaces + OPA evaluate_tool + Agent deny; integration suite |
| COST-01 | 04-06, 04-07, ROADMAP | Development cost attributed on Task/TaskRun | ✓ SATISFIED | Live `kind=model` writer from YAML RUB; best-effort skip path |

No orphaned REQUIREMENTS.md IDs for Phase 4 beyond PLT-03 / COST-01.

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
| ---- | ---- | ------- | -------- | ------ |
| — | — | No `TBD`/`FIXME`/`XXX`/`M3 Wave 0 stub` in phase deliverables | — | None |

Notes (info only, not blockers): coding/telegram/git tools intentionally return NOT_IMPLEMENTED; §22 side effect is audit marker `section22.executed` (no external mutate) — matches plan/SPEC Phase 4 scope.

### Human Verification Required

### 1. Owner UI initiative create via Gateway

**Test:** Open `/ui/initiatives.html`, create an initiative; inspect Network for REST `/initiatives`.
**Expected:** Only `POST /v1/gateway/execute`; no domain REST; RU deny / approval_required banners when applicable; deep link `/ui/approvals.html?id=`.
**Why human:** Browser sessionStorage + visual banners — VALIDATION Manual-Only; not claimed by 04-09.

### 2. Agent credential one-time reveal

**Test:** On `/ui/agents.html`, issue Agent token, then revoke.
**Expected:** Plaintext shown once with helper copy; after revoke, Agent Bearer denied on subsequent Gateway calls.
**Why human:** Secrets UX / one-time reveal requires interactive browser confirmation (D-15 / UI-SPEC).

### Gaps Summary

No automated gaps. Roadmap success criteria 1–3 hold in codebase and in `pytest tests` (87 passed). Remaining work is Owner browser UAT listed above — status `human_needed`, not `gaps_found`.

---

_Verified: 2026-09-21T17:50:50Z_
_Verifier: Claude (gsd-verifier)_
