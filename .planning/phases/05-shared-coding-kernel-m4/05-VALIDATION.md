---
phase: 5
slug: shared-coding-kernel-m4
status: draft
nyquist_compliant: false
wave_0_complete: false
created: 2026-09-24
---

# Phase 5 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.
> Derived from `05-RESEARCH.md` ## Validation Architecture.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | pytest ≥8.3 + pytest-asyncio ≥0.24 (existing); orch vitest after sidecar port |
| **Config file** | `pyproject.toml` `[tool.pytest.ini_options]` |
| **Quick run command** | `pytest tests/unit -q --tb=line` |
| **Full suite command** | `pytest tests/unit tests/integration -q` |
| **Estimated runtime** | ~90–240 seconds full suite (excl. live OpenHands / Omnibus) |

---

## Sampling Rate

- **After every task commit:** Run `pytest tests/unit -q --tb=line`
- **After every plan wave:** Run `pytest tests/unit tests/integration -q`
- **Before `/gsd:verify-work`:** Full suite must be green + LAN manual UAT checklist
- **Max feedback latency:** 240 seconds

---

## Per-Task Verification Map

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| 05-W0-* | TBD | 0 | CODE-* stubs | — | Nyquist stubs / MISSING refs | unit+int | see Wave 0 Requirements | ❌ W0 | ⬜ pending |
| TBD | TBD | TBD | CODE-01 | T-05-PLT | Same coding path OWNER_DIRECTED + CLIENT_DELIVERY | integration | `pytest tests/integration/test_coding_kernel.py -q -k two_types` | ❌ W0 | ⬜ pending |
| TBD | TBD | TBD | CODE-02 | T-05-SOT | Stub Gateway→job FSM; no direct `tasks.status` | integration | `pytest tests/integration/test_coding_kernel.py -q -k 'stub_adapter or no_direct_task_status'` | ❌ W0 | ⬜ pending |
| TBD | TBD | TBD | CODE-03 | T-05-PATH | pathGuard escape deny; port TTL/quota | unit | `pytest tests/unit/test_path_guard.py tests/unit/test_preview_allocator.py -q` | ❌ W0 | ⬜ pending |
| TBD | TBD | TBD | CODE-04 | T-05-MR | Acceptance merge without Approval blocked | integration | `pytest tests/integration/test_coding_merge.py -q` | ❌ W0 | ⬜ pending |
| TBD | TBD | TBD | CODE-05 | T-05-TOK | Secret ref missing fail-closed; per-job tokens | integration | `pytest tests/integration/test_gitlab_tokens.py -q` | ❌ W0 | ⬜ pending |
| TBD | TBD | TBD | PLT-04 | T-05-ISO | Job env without DB URL; workers↛data | integration | `pytest … -k isolation` + ansible assert | ❌ W0 | ⬜ pending |
| TBD | TBD | TBD | SPEC §115 | T-05-SBX | No docker.sock; cancel/orphan cleanup | integration | `pytest tests/integration/test_worker_controller.py -q` | ❌ W0 | ⬜ pending |
| TBD | TBD | TBD | COST-01 | T-05-COST | Terminal jobs write worker/infra cost | unit+int | `pytest tests/unit/test_worker_pricing.py -q` | ❌ W0 | ⬜ pending |
| TBD | TBD | TBD | UI-SPEC | — | Owner coding UI | manual | Owner UAT: list/status/preview/destroy/deep-link | ❌ human | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

*Planner fills concrete Task IDs / Plan columns when PLAN.md files are written.*

---

## Wave 0 Requirements

- [ ] `tests/unit/test_path_guard.py` — CODE-03
- [ ] `tests/unit/test_preview_allocator.py` — TTL/quota
- [ ] `tests/unit/test_worker_pricing.py` — COST-01 rates
- [ ] `tests/integration/test_coding_kernel.py` — CODE-01/02 happy stub path
- [ ] `tests/integration/test_worker_controller.py` — leases/orphan/cancel/no sock
- [ ] `tests/integration/test_coding_merge.py` — CODE-04
- [ ] `tests/integration/test_gitlab_tokens.py` — CODE-05 mock API
- [ ] `tests/integration/test_gateway_coding.py` — tools live + kill switch
- [ ] OPA seed + `authz.rego` gateway_domain_tools entries for coding/preview/merge
- [ ] Mock GitLab fixture (respx/httpx) — no Omnibus in CI
- [ ] Framework: existing pytest; optional `respx` if added → human-verify

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| OpenHands live coding job | CODE-02 | Heavy image / opt-in | Owner enables OH path; one LAN job; confirm sandbox + logs |
| GitLab CE Omnibus + MR UI | CODE-04/05 / Wave 0 | Host wipe + Omnibus | After Wave 0: create PAT/ref, open MR, Approval gate |
| Owner coding UI (/ui/coding.html) | UI-SPEC | Browser + sessionStorage | List/status/preview/destroy; deep-link; RU copy |
| Workers↛data firewall | PLT-04 | Live nftables on LAN | Negative connect from worker host to data Postgres |

---

## Threat → Test Cross-Ref (from RESEARCH Security Domain)

| Threat | ID | Secure Behavior | Covered By |
|--------|-----|-----------------|------------|
| Sandbox escape / docker.sock | T-05-SBX | No DinD; no sock; Podman rootless | `test_worker_controller` |
| Path traversal | T-05-PATH | pathGuard realpath allowlist | `test_path_guard` |
| Shared forge credentials | T-05-TOK | Ephemeral per-job tokens; bot never in job | `test_gitlab_tokens` |
| Workers reach prod DB | T-05-ISO | nftables deny + negative test | isolation + ansible assert |
| Prompt injection → merge | T-05-MR | OPA + Approvals outside LLM | `test_coding_merge` |
| Preview on public EDGE | T-05-PREV | LAN-only URLs | UI + preview allocator |
| Cost skip hides spend | T-05-COST | Best-effort write + metrics | `test_worker_pricing` |
| Task.status spoof | T-05-SOT | WC never writes tasks.status | `no_direct_task_status` |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 240s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
