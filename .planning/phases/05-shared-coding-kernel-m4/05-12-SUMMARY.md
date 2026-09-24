---
phase: 05-shared-coding-kernel-m4
plan: 12
subsystem: coding-merge-cost
tags: [coding-merge, approvals, opa, gitlab, cost-01, worker-pricing, code-04, d-22, d-23, d-27, d-28]

requires:
  - phase: 05-shared-coding-kernel-m4
    provides: GitLab CE client + trusted MR ensure + ephemeral tokens (05-10)
  - phase: 05-shared-coding-kernel-m4
    provides: OpenHands/browser runtimes + Gateway coding path (05-11)
  - phase: 02-governance-kernel-m1
    provides: Approvals SoT + OPA gateway domain tools
provides:
  - coding.merge.request / coding.merge.execute with OPA stage gates (CODE-04)
  - GitLabCeClient.merge trusted Core path
  - record_worker_cost / record_infra_cost best-effort COST-01 writer
affects:
  - 05-13 LangGraph coding nodes (merge resume after Approval)
  - 05-14 Owner UI coding.html deep-link Approvals
  - 05-15 Nyquist / VALIDATION sign-off

tech-stack:
  added: []
  patterns:
    - "OPA resource.stage gates coding.merge.execute — IMPLEMENTATION auto; ACCEPTANCE/DELIVERY/prod → approval_required"
    - "coding.merge.* Approvals never drive Task FSM (transition_task=False; task_id only in resource)"
    - "Worker/infra cost: YAML class × elapsed, swallow errors, skip+metric on missing rate"

key-files:
  created: []
  modified:
    - domain/tools/executors/coding.py
    - domain/approvals/service.py
    - domain/tools/pipeline.py
    - domain/tools/registry.py
    - integrations/adapters/gitlab_ce.py
    - policies/opa/uprava/authz.rego
    - policies/opa/uprava/authz_test.rego
    - policies/opa/data/gateway_tools.seed.json
    - llm/accounting/writer.py
    - llm/pricing/loader.py
    - apps/api/routes/workers_callbacks.py
    - tests/integration/test_coding_merge.py
    - tests/unit/test_worker_pricing.py
    - tests/integration/test_coding_kernel.py

key-decisions:
  - "Merge Approvals use action_type=coding.merge.execute without linking action_request.task_id (T-05-SOT)"
  - "OPA excludes coding.merge.execute from generic domain allow; stage-specific rules only"
  - "Preview destroy writes kind=infra via estimated elapsed from TTL remaining"

patterns-established:
  - "Pattern: stage-aware Gateway tool approval via resource.stage in OPA + pipeline approved_approval_id resume"
  - "Pattern: record_worker_cost mirrors record_model_cost best-effort contract for job terminals"

requirements-completed: [CODE-04]

duration: 11min
completed: 2026-09-24
---

# Phase 5 Plan 12: Merge Approvals + worker COST-01 Summary

**coding.merge.* gated by OPA stage + Core Approvals; terminal jobs write kind=worker/infra attributions from YAML rates.**

## Performance

- **Duration:** 11 min
- **Started:** 2026-09-24T09:09:34Z
- **Completed:** 2026-09-24T09:20:32Z
- **Tasks:** 2/2
- **Files modified:** 14

## Accomplishments

- `coding.merge.request` creates Approval SoT; `coding.merge.execute` merges via GitLab bot on Core after OPA allow (IMPLEMENTATION) or `approved_approval_id` (ACCEPTANCE/DELIVERY).
- Deny path leaves GitLab merge count unchanged; merge success never implies Task SUCCEEDED.
- `record_worker_cost` / `record_infra_cost` on job terminal + preview destroy + worker callbacks; missing rate → skip metric.

## Task Commits

Each task was committed atomically:

1. **Task 1 RED: merge Approval gate tests** - `29f6548` (test)
2. **Task 1 GREEN: coding.merge.* + OPA stage Approvals** - `3ef7019` (feat)
3. **Task 2 RED: worker cost writer tests** - `04b6ff4` (test)
4. **Task 2 GREEN: record worker/infra COST-01** - `894c976` (feat)

**Plan metadata:** `7155f39` (docs: complete plan)

## Files Created/Modified

- `domain/tools/executors/coding.py` — merge executors + terminal cost hooks
- `domain/approvals/service.py` — `CODING_MERGE_ACTION` + `transition_task` flag
- `domain/tools/pipeline.py` — merge tools skip Task FSM on Approval create
- `integrations/adapters/gitlab_ce.py` — `GitLabCeClient.merge`
- `policies/opa/uprava/authz.rego` — stage-aware merge gates
- `llm/accounting/writer.py` — `record_worker_cost` / `record_infra_cost`
- `llm/pricing/loader.py` — `worker_amount_minor`
- `tests/integration/test_coding_merge.py` — CODE-04 cases green
- `tests/unit/test_worker_pricing.py` — COST-01 writer cases green

## Decisions Made

- Merge Approvals store `task_id` in resource only — approve must not attempt CREATED→RUNNING.
- Protected stages: ACCEPTANCE, DELIVERY, PROD, PRODUCTION; IMPLEMENTATION autonomous.
- Cost `terminal_status` logged (no CostAttribution meta column) to avoid schema change.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical functionality] Skip Task FSM for coding.merge Approvals**
- **Found during:** Task 1 (approve after merge.request)
- **Issue:** Linking `action_request.task_id` caused `approval.approve` to attempt illegal CREATED→RUNNING
- **Fix:** `transition_task=False` + `task_id=None` on action_request for merge tools; id stays in resource
- **Files modified:** `domain/approvals/service.py`, `domain/tools/pipeline.py`, `domain/tools/executors/coding.py`
- **Verification:** `test_coding_merge_acceptance_allowed_with_approval` green
- **Committed in:** `3ef7019`

**2. [Rule 2 - Missing critical functionality] Integration worker_cost assertion**
- **Found during:** Task 2 verify (`-k worker_cost` on coding_kernel)
- **Issue:** No matching integration test existed for plan verify command
- **Fix:** Added `test_coding_kernel_worker_cost_on_terminal_stub_jobs` (N jobs → N attributions)
- **Files modified:** `tests/integration/test_coding_kernel.py`
- **Verification:** pytest `-k worker_cost` green
- **Committed in:** `894c976`

---

**Total deviations:** 2 auto-fixed (Rule 2 ×2)
**Impact on plan:** Correctness for T-05-SOT and plan verify command; no scope creep.

## Issues Encountered

None beyond deviations above.

## User Setup Required

None — Ansible `--force-recreate opa` on next core deploy still required for Rego stage gates (same as Phase 5 OPA seed ops note).

## Next Phase Ready

Ready for **05-13** (LangGraph coding start / merge resume) or **05-14** (Owner UI Approvals deep-link).

## TDD Gate Compliance

- RED commits: `29f6548` (merge), `04b6ff4` (worker cost)
- GREEN commits: `3ef7019` (merge), `894c976` (worker cost)

## Self-Check: PASSED

- SUMMARY.md present
- Commits: `29f6548`, `3ef7019`, `04b6ff4`, `894c976`
- pytest `test_coding_merge.py` + `test_worker_pricing.py` green; `-k worker_cost` green
- CODE-04 marked complete in REQUIREMENTS.md
