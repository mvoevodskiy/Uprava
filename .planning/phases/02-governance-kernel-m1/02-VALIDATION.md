---
phase: 2
slug: governance-kernel-m1
status: draft
nyquist_compliant: false
wave_0_complete: false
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
| TBD | TBD | 0 | PLT-02 | T-fail-open | OPA down → deny | unit | `pytest tests/unit/test_policy_fail_closed.py -q` | ❌ W0 | ⬜ pending |
| TBD | TBD | 0 | PLT-02 | T-default-deny | Missing matrix → deny | unit | `pytest tests/unit/test_policy_client.py -q` | ❌ W0 | ⬜ pending |
| TBD | TBD | 1+ | PLT-02 | T-race | Approve conflict → 409 | integration | `pytest tests/integration/test_approvals_m1.py -q` | ❌ W0 | ⬜ pending |
| TBD | TBD | 1+ | PLT-02 | T-audit | Audit has allow/deny/approval | integration | `pytest tests/integration/test_governance_audit.py -q` | ❌ W0 | ⬜ pending |

*Planner fills concrete Task IDs when PLAN.md files are written. Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] `tests/unit/test_policy_client.py` — decision parsing + undefined/deny
- [ ] `tests/unit/test_policy_fail_closed.py` — transport errors
- [ ] `tests/unit/test_hard_kill.py` — Settings short-circuit before OPA
- [ ] `tests/unit/test_matrix_seed.py` — §22 seed + Owner mapping
- [ ] `tests/integration/test_approvals_m1.py` — create/approve/reject/expire/conflict
- [ ] `tests/integration/test_governance_audit.py` — audit event types
- [ ] Fixtures: mock OPA / optional real OPA in compose.dev
- [ ] Optional: `policies/opa/` + `opa test` via compose

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Owner Web UI approve/reject card | PLT-02 | Browser + Bearer token UX | Open pending list, open card, Approve, confirm Task leaves WAITING_APPROVAL |
| OPA container healthy on uprava-core | PLT-02 | Deploy topology | After Ansible/compose: `curl` OPA health from core network |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 120s
- [ ] `nyquist_compliant: true` set in frontmatter after Wave 0 lands

**Approval:** pending
