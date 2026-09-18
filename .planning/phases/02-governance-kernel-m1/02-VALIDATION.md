---
phase: 2
slug: governance-kernel-m1
status: draft
nyquist_compliant: false
wave_0_complete: true
created: 2026-09-18
---

# Phase 2 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.
> Sourced from `02-RESEARCH.md` ## Validation Architecture.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | pytest 9.x + pytest-asyncio |
| **Config file** | `pyproject.toml` `[tool.pytest.ini_options]` |
| **Quick run command** | `pytest tests/unit -q` |
| **Full suite command** | `pytest tests -q` |
| **Estimated runtime** | ~30–120 seconds (unit vs full+compose) |

---

## Sampling Rate

- **After every task commit:** Run `pytest tests/unit -q`
- **After every plan wave:** Run `pytest tests -q` (Postgres/Redis + OPA or MockTransport)
- **Before `/gsd:verify-work`:** Full suite must be green
- **Max feedback latency:** 120 seconds

---

## Per-Task Verification Map

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| 02-01-T1 | 02-01 | 0 | PLT-02 | T-fail-open | OPA down → deny | unit | `pytest tests/unit/test_policy_fail_closed.py -q` | ✅ | ⬜ pending (skipped stub; unskip in later plan) |
| 02-01-T1 | 02-01 | 0 | PLT-02 | T-default-deny | Missing matrix / undefined result → deny | unit | `pytest tests/unit/test_policy_client.py -q` | ✅ | ⬜ pending (skipped stub; unskip in later plan) |
| 02-01-T1 | 02-01 | 0 | PLT-02 | T-hard-kill | Hard kill before OPA | unit | `pytest tests/unit/test_hard_kill.py -q` | ✅ | ⬜ pending (skipped stub; unskip in later plan) |
| 02-01-T1 | 02-01 | 0 | PLT-02 | T-02-04 | §22 seed + manager→Owner | unit | `pytest tests/unit/test_matrix_seed.py -q` | ✅ | ⬜ pending (skipped stub; unskip in later plan) |
| 02-01-T1 | 02-01 | 0 | PLT-02 | T-race | Approve conflict → 409 | integration | `pytest tests/integration/test_approvals_m1.py -q` | ✅ | ⬜ pending (skipped stub; unskip in later plan) |
| 02-01-T1 | 02-01 | 0 | PLT-02 | T-audit | Audit has allow/deny/approval | integration | `pytest tests/integration/test_governance_audit.py -q` | ✅ | ⬜ pending (skipped stub; unskip in later plan) |

*Wave 0 stubs landed in plan 02-01. Later plans unskip and turn Status ✅ green. Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [x] `tests/unit/test_policy_client.py` — decision parsing + undefined/deny
- [x] `tests/unit/test_policy_fail_closed.py` — transport errors
- [x] `tests/unit/test_hard_kill.py` — Settings short-circuit before OPA
- [x] `tests/unit/test_matrix_seed.py` — §22 seed + Owner mapping
- [x] `tests/integration/test_approvals_m1.py` — create/approve/reject/expire/conflict
- [x] `tests/integration/test_governance_audit.py` — audit event types
- [x] Fixtures: mock OPA (`opa_mock_transport` in `tests/conftest.py`) / optional real OPA in compose.dev
- [ ] Optional: `policies/opa/` + `opa test` via compose

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Owner Web UI approve/reject card | PLT-02 | Browser + Bearer token UX | Open pending list, open card, Approve, confirm Task leaves WAITING_APPROVAL |
| OPA container healthy on uprava-core | PLT-02 | Deploy topology | After Ansible/compose: `curl` OPA health from core network |

---

## Validation Sign-Off

- [x] All tasks have `<automated>` verify or Wave 0 dependencies
- [x] Sampling continuity: no 3 consecutive tasks without automated verify
- [x] Wave 0 covers all MISSING references
- [x] No watch-mode flags
- [x] Feedback latency < 120s
- [ ] `nyquist_compliant: true` set in frontmatter after stubs are unskipped and green (remains false until later waves)

**Approval:** pending
