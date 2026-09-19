---
phase: 3
slug: initiative-domain
status: draft
nyquist_compliant: false
wave_0_complete: false
created: 2026-09-19
---

# Phase 3 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.
> Sourced from `03-RESEARCH.md` § Validation Architecture.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | pytest 9.x + pytest-asyncio |
| **Config file** | `pyproject.toml` `[tool.pytest.ini_options]` |
| **Quick run command** | `pytest tests/unit -q` |
| **Full suite command** | `pytest tests -q` |
| **Estimated runtime** | ~30–90 seconds (unit); full suite needs Postgres on `DATABASE_URL` |

---

## Sampling Rate

- **After every task commit:** Run `pytest tests/unit -q`
- **After every plan wave:** Run `pytest tests -q`
- **Before `/gsd:verify-work`:** Full suite must be green; isolation test mandatory
- **Max feedback latency:** 90 seconds

---

## Per-Task Verification Map

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| 03-00-01 | 00 | 0 | INIT/COST Wave 0 stubs | — | N/A | unit stubs | `pytest tests/unit/test_initiative_enums.py tests/unit/test_commercial_aggregate.py tests/unit/test_profile_materialize.py -q` | ❌ W0 | ⬜ pending |
| 03-W1-* | 01+ | 1 | INIT-01..04 schema | T-03-01 | CHECK/Pydantic reject invalid types | unit+mig | `alembic upgrade head` + enum tests | ❌ W0 | ⬜ pending |
| 03-W2-* | * | 2 | COST-01 write | T-03-02 | task_id required; amount_minor ≥ 0 | integration | `pytest tests/integration/test_initiatives_m2.py -q -k cost_attribution` | ❌ W0 | ⬜ pending |
| 03-W2-* | * | 2 | COST-02 isolation | T-03-03 | OWNER_DIRECTED/INTERNAL excluded | unit+int | `pytest tests/unit/test_commercial_aggregate.py tests/integration/test_initiatives_m2.py -q -k commercial` | ❌ W0 | ⬜ pending |
| 03-W2-* | * | 2 | COST-03 economics | T-03-04 | no margin column; auth on routes | integration | `pytest tests/integration/test_initiatives_m2.py -q -k economics` | ❌ W0 | ⬜ pending |
| 03-W3-* | * | 3 | UI i18n | T-03-05 | XSS via textContent; zero literals | unit/smoke | `pytest tests/unit/test_i18n_dictionary.py -q` | ❌ W0 | ⬜ pending |
| — | — | * | M0 regression | — | N/A | integration | `pytest tests/integration/test_api_m0.py -q` | ✅ | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

*Planner fills exact Task IDs when PLAN.md waves are written.*

---

## Wave 0 Requirements

- [ ] `tests/unit/test_initiative_enums.py` — type/client_source/cost kind validation
- [ ] `tests/unit/test_commercial_aggregate.py` — D-12 exclusion matrix
- [ ] `tests/unit/test_profile_materialize.py` — stages replace semantics
- [ ] `tests/integration/test_initiatives_m2.py` — CRUD, costs, economics, isolation, M0 coexistence (stubs OK until impl)
- [ ] Optional: `tests/unit/test_i18n_dictionary.py` — required keys from UI-SPEC in `ru.json`
- [ ] Framework install: none — extend existing pytest

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Initiatives list/create/card UX | SPEC UI AC | No browser harness in Wave 0 | Owner Bearer → `/ui/initiatives.html`; create 5 types; cost form; profile toggle |
| Dictionary copy (RU) | D-19/D-20 | Visual/readability | Confirm no English leftover on Approvals + Initiatives after i18n migration |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 90s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
