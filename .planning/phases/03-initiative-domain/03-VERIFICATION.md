---
phase: 03-initiative-domain
verified: 2026-09-21T10:31:25Z
status: passed
score: 3/3 must-haves verified
overrides_applied: 0
re_verification: true
human_verification:
  - test: "Owner Bearer → /ui/initiatives.html — list, create all 5 types (CLIENT_DELIVERY + client_source), card profile/stages/cost/economics"
    expected: "Create works; client_source only for CLIENT_DELIVERY; cost form saves; economics margin displays for CD; nav Approvals|Policies|Initiatives"
    why_human: "No browser harness; VALIDATION.md Manual-Only Verifications"
    result: pass
  - test: "Visual RU dictionary on Approvals + Initiatives after i18n migration"
    expected: "No English user-facing leftovers; copy matches ru.json"
    why_human: "Readability / visual copy quality cannot be grepped reliably"
    result: pass
deferred:
  - truth: "Live TaskRun-level cost feed into cost_attributions (automatic accounting)"
    addressed_in: "Phase 4"
    evidence: "Phase 4 goal: 'LiteLLM accounting feeds COST-01'; Phase 3 SPEC scopes write path to Initiative+Task"
  - truth: "Owner Initiatives list pagination + filter"
    addressed_in: "backlog 999.4"
    evidence: "Owner UAT 2026-09-21; out of Phase 3 minimal UI scope"
---

# Phase 3: Initiative domain — Verification Report

**Phase Goal:** Domain tables for initiatives, pipeline profiles, stages, cost attributions with CLIENT_DELIVERY + client_source and portfolio isolation.

**Verified:** 2026-09-21T10:31:25Z  
**Status:** passed  
**Re-verification:** Yes — human UAT recorded pass (2026-09-21)

## Goal Achievement

### Observable Truths

| # | Truth | Status | Evidence |
| --- | --- | --- | --- |
| 1 | Initiatives can be created with types including CLIENT_DELIVERY and client_source | ✓ VERIFIED | `InitiativeType` + `ClientSource` enums; `validate_client_source_for_type` requires source for CD; `create_initiative` + `POST /initiatives`; integration `test_create_all_five_initiative_types` / `test_client_delivery_*` |
| 2 | Development cost is attributed on Task/TaskRun for all types | ✓ VERIFIED | `cost_attributions.task_id` NOT NULL FK → `core.tasks`; `create_cost_attribution` validates task↔initiative via linked project; kinds model\|worker\|infra\|tool; works for OWNER_DIRECTED and commercial types in tests. Grain is **Task** (Phase 3 SPEC); live TaskRun/LiteLLM feed deferred to Phase 4 |
| 3 | Owner-directed spend is excluded from commercial AI Cost Ratio signals | ✓ VERIFIED | `COMMERCIAL_TYPES` frozenset; `commercial_ai_cost_aggregate` JOINs with `.where(initiative_type.in_(COMMERCIAL_TYPES))`; `ratio: None`; unit + integration isolation tests assert OWNER_DIRECTED absent from `by_initiative_type` |

**Score:** 3/3 truths verified

### Deferred Items

| # | Item | Addressed In | Evidence |
|---|------|-------------|----------|
| 1 | Automatic TaskRun/LiteLLM cost ingestion into attributions | Phase 4 | ROADMAP Phase 4: LiteLLM accounting feeds COST-01; Phase 3 SPEC: domain + manual/API write path only |

### Required Artifacts

| Artifact | Expected | Status | Details |
| -------- | ----------- | ------ | ------- |
| `storage/migrations/versions/0003_initiative_domain.py` | Expand-only DDL | ✓ VERIFIED | initiatives, pipeline_profiles, initiative_stages, cost_attributions; projects.initiative_id + economics cols; CHECKs on type/source/kind |
| `storage/db/models.py` | ORM models | ✓ VERIFIED | Initiative, PipelineProfile, InitiativeStage, CostAttribution + Project expand |
| `domain/initiatives/enums.py` | Enums + COMMERCIAL_TYPES | ✓ VERIFIED | 5 types, 4 client_sources, CostKind, AcceptanceStatus |
| `domain/initiatives/service.py` | Domain services | ✓ VERIFIED | create, assign_profile, create_cost, commercial_aggregate, compute_margin (547 lines) |
| `storage/repositories/initiatives.py` | Query helpers | ✓ VERIFIED | CRUD + sum_costs + replace_stages |
| `domain/initiatives/seed_profiles.py` | Seed profiles | ✓ VERIFIED | OWNER_DIRECTED + CLIENT_DELIVERY with `stages[]`; wired in `main.py` lifespan |
| `apps/api/routes/initiatives.py` | Owner Bearer APIs | ✓ VERIFIED | CRUD, profile, stages, costs, tasks, commercial-ai-cost, link-initiative, economics; `require_owner` |
| `apps/web/initiatives.html` + `js/initiatives.js` | Owner UI | ✓ VERIFIED | List/create/card; apiFetch to APIs; textContent (no innerHTML) |
| `apps/web/i18n/ru.json` + `js/i18n.js` | i18n dictionary | ✓ VERIFIED | nav/initiatives/enums/approvals keys; data-i18n boot |
| `03-VALIDATION.md` | Nyquist sign-off | ✓ VERIFIED | `nyquist_compliant: true` |

### Key Link Verification

| From | To | Via | Status | Details |
| ---- | --- | --- | ------ | ------- |
| `projects.initiative_id` | `initiatives.id` | nullable FK | ✓ WIRED | migration + ORM |
| `seed_profiles` | `pipeline_profiles.config.stages` | JSONB stages[] | ✓ WIRED | seed dict + startup `seed_profiles()` |
| `create_initiative(CLIENT_DELIVERY)` | `core.projects` | same-txn insert | ✓ WIRED | `service.py` lines 115–125 |
| `commercial_ai_cost_aggregate` | `COMMERCIAL_TYPES` | JOIN filter | ✓ WIRED | service aggregate queries |
| `routes/initiatives.py` | `domain.initiatives.service` | Depends(require_owner) | ✓ WIRED | imports + calls; router in `main.py` |
| `GET /economics/commercial-ai-cost` | `commercial_ai_cost_aggregate` | domain function | ✓ WIRED | route handler |
| `initiatives.js` | `/initiatives` API | `UpravaAuth.apiFetch` | ✓ WIRED | create/list/detail/costs/profile |
| `initiatives.html` | `ru.json` | data-i18n / t() | ✓ WIRED | i18n.js + attributes |
| `test_initiatives_m2` | commercial exclusion | isolation assertion | ✓ WIRED | `test_commercial_aggregate_exclusion` |
| M0 `/projects` | schema after 0003 | regression suite | ✓ WIRED | `test_api_m0.py` green |

### Data-Flow Trace (Level 4)

| Artifact | Data Variable | Source | Produces Real Data | Status |
| -------- | ------------- | ------ | ------------------ | ------ |
| `initiatives.js` list | initiative rows | `GET /initiatives` → DB | Yes (repo list) | ✓ FLOWING |
| `initiatives.js` costs | cost rows | `GET/POST .../costs` → `cost_attributions` | Yes | ✓ FLOWING |
| `initiatives.js` margin | `margin_minor` | economics PATCH → `compute_margin` | Yes (computed, not persisted) | ✓ FLOWING |
| `GET /economics/commercial-ai-cost` | totals | SUM attributions JOIN commercial types | Yes | ✓ FLOWING |

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
| -------- | ------- | ------ | ------ |
| Unit suite (enums, aggregate, i18n, profile) | `.venv/bin/pytest tests/unit -q` | 41 passed | ✓ PASS |
| Initiatives integration + M0 regression | `.venv/bin/pytest tests/integration/test_initiatives_m2.py tests/integration/test_api_m0.py -q` | 13 passed | ✓ PASS |
| No Wave 0 stub markers | `rg "M2 Wave 0 stub" tests/...` | no matches | ✓ PASS |
| Debt markers TBD/FIXME/XXX | phase key files | none | ✓ PASS |

### Probe Execution

| Probe | Command | Result | Status |
| ----- | ------- | ------ | ------ |
| — | — | No phase-declared or conventional probes | SKIPPED |

### Requirements Coverage

| Requirement | Source Plan | Description | Status | Evidence |
| ----------- | ---------- | ----------- | ------ | -------- |
| INIT-01 | 03-01..06 | Modes 1–4 (+ CD / internal) | ✓ SATISFIED | Five `InitiativeType` values; create all five via API |
| INIT-02 | 03-01..06 | `CLIENT_DELIVERY` type | ✓ SATISFIED | Enum + CHECK + create path + auto-Project |
| INIT-03 | 03-01..06 | `client_source` ∈ 4 values | ✓ SATISFIED | Enum + CHECK + CD required |
| INIT-04 | 03-01..06 | parent / PipelineProfile; no silent P&L blend | ✓ SATISFIED | `parent_initiative_id`; profile materialize; child costs not in parent list; aggregate by attribution initiative_id only |
| COST-01 | 03-01..06 | Dev cost on Task for all types | ✓ SATISFIED | Attribution write path + task_id required (TaskRun live feed → Phase 4) |
| COST-02 | 03-01..06 | Owner-directed excluded from commercial signals | ✓ SATISFIED | COMMERCIAL_TYPES filter + isolation tests |
| COST-03 | 03-01..06 | CD order / acceptance / rework | ✓ SATISFIED | Project economics cols + computed margin; test asserts no margin column |

No orphaned requirements: all INIT-*/COST-* mapped to this phase appear in plan `requirements:` fields.

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
| ---- | ---- | ------- | -------- | ------ |
| — | — | No TBD/FIXME/XXX; no Wave 0 skips; no innerHTML XSS path in initiatives.js | — | None blocking |

### Human Verification Required

#### 1. Initiatives Owner UI walkthrough

**Test:** Open `/ui/initiatives.html` with Owner Bearer; create all five initiative types (CLIENT_DELIVERY with client_source); assign profile / toggle stages; post cost; for CD set economics and confirm margin; use link-project for non-CD.  
**Expected:** Flows succeed; client_source UI conditional; nav Approvals \| Policies \| Initiatives present.  
**Why human:** No browser harness (VALIDATION Manual-Only).

#### 2. RU copy / no English leftovers

**Test:** Visually scan Approvals + Initiatives (+ Policies) after i18n migration.  
**Expected:** User-facing strings from `ru.json`; no English COPY leftovers.  
**Why human:** Visual readability.

### Gaps Summary

No automated goal gaps. All three ROADMAP success criteria hold in code with green unit (41) and integration (13) evidence. Owner browser UAT recorded **pass** (2026-09-21) in `03-HUMAN-UAT.md`.

---

## VERIFICATION PASSED

Automated must-haves **3/3** verified. Human UI verification **2/2** passed.

_Verified: 2026-09-21T10:31:25Z_  
_Verifier: Claude (gsd-verifier) + Owner UAT_
