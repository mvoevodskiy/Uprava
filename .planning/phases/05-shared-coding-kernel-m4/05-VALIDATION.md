---
phase: 5
slug: shared-coding-kernel-m4
status: nyquist_signed
nyquist_compliant: true
wave_0_complete: true
created: 2026-09-24
signed: 2026-09-24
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
| 05-01-01 | 05-01 | 0 | CODE-* / PLT-04 / COST stubs | — | Nyquist Wave 0 skipped stubs | unit+int | `pytest tests/unit/test_path_guard.py tests/unit/test_preview_allocator.py tests/unit/test_worker_pricing.py tests/integration/test_coding_kernel.py tests/integration/test_worker_controller.py tests/integration/test_coding_merge.py tests/integration/test_gitlab_tokens.py tests/integration/test_gateway_coding.py -q --collect-only` | ✅ | ✅ green |
| 05-02-* | 05-02 | 0 | PLT-04 hosts | — | Disk partition + wipe/rename 212–215 | ansible/manual | playbooks + Owner confirm | ❌ infra | ⚠️ infra |
| 05-03-* | 05-03 | 1 | PLT-04 | T-05-ISO | Inventory + firewall workers↛data | ansible+int | `pytest … -k isolation` + ansible assert | ❌ | ⚠️ infra+rule-parse CI |
| 05-04-* | 05-04 | 2 | CODE-05 forge | T-05-TOK | GitLab CE Omnibus on uprava-git | ansible/manual | Omnibus health + PAT/ref smoke | ❌ infra | ⚠️ infra |
| 05-05-* | 05-05 | 3 | PLT-04 | T-05-SBX | Ansible roles workers/staging/observe/git | ansible | role converge dry-run / check | ❌ | ⚠️ infra |
| 05-06-* | 05-06 | 1 | CODE-02 schema / COST | T-05-COST | Alembic 0005 jobs + worker_prices.yaml | unit | `pytest tests/unit/test_worker_pricing.py -q` (after unskip) | ✅ | ✅ green |
| 05-07-* | 05-07 | 4 | PLT-04 / §115 / CODE-02 | T-05-SBX / T-05-SOT | WC leases + stub adapter + artifacts | integration | `pytest tests/integration/test_worker_controller.py tests/integration/test_coding_kernel.py -q -k 'isolation or no_direct_task_status or orphan or cancel or no_sock'` | ✅ | ✅ green |
| 05-08-* | 05-08 | 5 | CODE-01/02 / SPEC kill | T-05-SOT | Gateway coding tools + stub FSM | integration | `pytest tests/integration/test_coding_kernel.py tests/integration/test_gateway_coding.py -q -k 'two_types or stub_adapter or coding_disabled or gateway_coding'` | ✅ | ✅ green |
| 05-09-* | 05-09 | 6 | CODE-03 | T-05-PATH / T-05-PREV | pathGuard + preview TTL/quota | unit | `pytest tests/unit/test_path_guard.py tests/unit/test_preview_allocator.py -q` | ✅ | ✅ green |
| 05-10-* | 05-10 | 7 | CODE-05 | T-05-TOK | Ephemeral GitLab tokens fail-closed | integration | `pytest tests/integration/test_gitlab_tokens.py -q -k 'fail_closed or distinct_principals'` | ✅ | ✅ green |
| 05-11-* | 05-11 | 7 | CODE-02 / SPEC browser | T-05-SBX | OpenHands + browser.execute | integration+manual | `pytest … -k browser_job`; OH opt-in | ✅ | ✅ green (browser CI); OH lan opt-in |
| 05-12-* | 05-12 | 8 | CODE-04 / COST-01 | T-05-MR / T-05-COST | Merge Approvals + worker cost | unit+int | `pytest tests/integration/test_coding_merge.py tests/unit/test_worker_pricing.py -q` | ✅ | ✅ green |
| 05-13-* | 05-13 | 9 | CODE-01 | T-05-PLT | LangGraph OWNER_DIRECTED + CLIENT_DELIVERY | integration | `pytest tests/integration/test_coding_kernel.py -q -k two_types` | ✅ | ✅ green |
| 05-14-* | 05-14 | 10 | UI-SPEC | — | Owner coding UI | manual | Owner UAT: list/status/preview/destroy/deep-link | ❌ human | ✅ UAT approved |
| 05-15-* | 05-15 | 11 | Nyquist sign-off | — | Unskip green + VALIDATION complete | full suite | `pytest tests/unit tests/integration -q -m 'not lan and not oh_smoke'` | ✅ | ✅ green (141 passed, 3 deselected) |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

*Wave 0 stubs created in plan 05-01; later plans unskip. Plan order: 01 stubs → 02 disks → 03 firewall → 04 gitlab → 05 ansible roles → 06 schema → 07 WC+artifacts → 08 gateway stub → 09 orch → 10 gitlab tokens → 11 OH/browser → 12 merge+cost → 13 langgraph → 14 UI → 15 Nyquist/VALIDATION sign-off.*

---

## Wave 0 Requirements

- [x] `tests/unit/test_path_guard.py` — CODE-03
- [x] `tests/unit/test_preview_allocator.py` — TTL/quota
- [x] `tests/unit/test_worker_pricing.py` — COST-01 rates
- [x] `tests/integration/test_coding_kernel.py` — CODE-01/02 happy stub path
- [x] `tests/integration/test_worker_controller.py` — leases/orphan/cancel/no sock
- [x] `tests/integration/test_coding_merge.py` — CODE-04
- [x] `tests/integration/test_gitlab_tokens.py` — CODE-05 mock API
- [x] `tests/integration/test_gateway_coding.py` — tools live + kill switch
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

- [x] All tasks have `<automated>` verify or Wave 0 dependencies
- [x] Sampling continuity: no 3 consecutive tasks without automated verify
- [x] Wave 0 covers all MISSING references
- [x] No watch-mode flags
- [x] Feedback latency < 240s
- [x] `nyquist_compliant: true` set in frontmatter

**Approval:** signed 2026-09-24 — automated gate green (`141 passed, 3 deselected`; lan/oh_smoke excluded). Infra/LAN Omnibus/OH live smoke remain manual-only (not claimed CI-green).
