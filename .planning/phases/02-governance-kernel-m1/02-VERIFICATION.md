---
phase: 02-governance-kernel-m1
verified: 2026-09-18T23:48:17Z
status: human_needed
score: 3/3 must-haves verified
overrides_applied: 0
human_verification:
  - test: "Open /ui/approvals.html with Owner Bearer token; open a pending approval card; Approve; confirm Task leaves WAITING_APPROVAL"
    expected: "Detail card shows Action → Resource → Constraints; Approve/Reject work; Always-allow only after Approve and requires scoped JSON; Task transitions RUNNING on approve / FAILED on reject"
    why_human: "Browser + Bearer UX and visual card layout cannot be verified by pytest alone (02-VALIDATION Manual-Only)"
  - test: "On uprava-core after Ansible/compose deploy: curl OPA health from core network (http://opa:8181/health) and confirm API OPA_URL points at opa:8181"
    expected: "OPA healthy on compose network only (8181 unpublished); protected actions deny when OPA is stopped; seed/sync leaves matrix document in OPA Data API"
    why_human: "Requires live Variant A topology; unit/integration use MockTransport (02-VALIDATION Manual-Only)"
---

# Phase 2: Governance kernel (M1) Verification Report

**Phase Goal:** OPA default-deny wired to protected actions; Approval entity path for human gates (foundation for coding merge gates).
**Verified:** 2026-09-18T23:48:17Z
**Status:** human_needed
**Re-verification:** No — initial verification

## Goal Achievement

### Observable Truths

| # | Truth | Status | Evidence |
| --- | ------- | ---------- | -------------- |
| 1 | Protected actions are denied by default unless an OPA policy allows them | ✓ VERIFIED | Rego `default decision := {"allow": false, ...}` in `policies/opa/uprava/authz.rego`; missing matrix row / undefined result → deny; `OpaClient.decide` fail-closed on HTTP errors (`opa_unavailable` / `opa_undefined`); `PolicyService` hard-kill before OPA; PEP `POST /actions/request` returns 403 on deny/error. Unit: 23 passed (`test_policy_client`, `test_policy_fail_closed`, `test_hard_kill`, `test_matrix_seed`, `test_approval_optimistic_lock`). |
| 2 | An Approval entity exists and can gate a protected action until human decision | ✓ VERIFIED | `core.approvals` + `governance.action_requests` via migration `0002_m1_governance` and ORM; `create_action_request_with_approval` creates PENDING + `expires_at` + `version`; `approval_required` → HTTP 202 + Approval; `resolve_approve` / `resolve_reject` with optimistic lock → Task `WAITING_APPROVAL`→`RUNNING`/`FAILED`. Integration: `tests/integration/test_approvals_m1.py`  (subset of 10 governance integration tests passed). |
| 3 | Audit trail records allow/deny and approval outcomes | ✓ VERIFIED | `write_audit` emits `opa.allow` / `opa.deny` / `opa.unavailable`, `approval.created` / `approval.approved` / `approval.rejected` / `approval.expired`, `policy.promoted` / `policy.revoked`, `opa.sync_failed`. Covered by `tests/integration/test_governance_audit.py`. |

**Score:** 3/3 truths verified (roadmap success criteria)

### Supporting truths (plans 02-01..02-08 / D-01..D-18)

| Area | Status | Notes |
| --- | ------ | ----- |
| D-01/D-02 OPA separate compose service + HTTP REST | ✓ VERIFIED | `opa` service `openpolicyagent/opa:1.20.2` in `compose.dev.yml` + `compose.prod.core.yml`; Decision path `/v1/data/uprava/authz/decision`; no host publish of 8181 |
| D-03 fail-closed + audit/outbox | ✓ VERIFIED | Client deny + `opa.unavailable` audit/outbox in `actions.py` |
| D-04 hard kill Core + kill_flags in OPA input | ✓ VERIFIED | `hard_kill_applies` + Rego `killed` rules + unit tests |
| D-05/D-06/D-14 §22 DB seed SoT + policy_versions | ✓ VERIFIED | 16 action types in seed JSON ↔ `ACTION_TYPES`; `seed_approval_matrix` + lifespan sync |
| D-07 manager/CFO → Owner | ✓ VERIFIED | `can_owner_resolve` allows owner\|manager\|cfo |
| D-08 actor.capabilities | ✓ VERIFIED | Built into OPA input in `PolicyService.evaluate` |
| D-09 health/read non-protected in code | ✓ VERIFIED | `is_non_protected_path`; `test_health_live_does_not_call_opa` |
| D-10 Bearer API + UI | ✓ VERIFIED (code) | Routes + `apps/web/*`; human UX still required |
| D-11/D-12/D-13 expires_at, stubs, optimistic lock, Task FSM | ✓ VERIFIED | Models + `conditional_resolve` + service transitions |
| D-15 PR→redeploy, no hot-reload | ✓ VERIFIED | Ops doc + env comments; Rego mounted read-only; no hot-reload flag |
| D-16/D-17 promote scoped / revoke | ✓ VERIFIED | `reject_global_wildcard_scope` + APIs + UI promote/revoke |
| D-18 no runtime action registration | ✓ VERIFIED | Registry frozenset only; no register API |
| Ansible OPA_URL + `up -d api opa` | ✓ VERIFIED | `core.env.j2`, `uprava_core/tasks/main.yml` |
| Startup seed/sync | ✓ VERIFIED | `apps/api/main.py` lifespan `_startup_seed_and_sync_opa` |

### Required Artifacts

| Artifact | Expected | Status | Details |
| -------- | ----------- | ------ | ------- |
| `policies/opa/uprava/authz.rego` | Default-deny + kill_flags | ✓ VERIFIED | Substantive Rego package `uprava.authz` |
| `governance/policy_client/client.py` | Fail-closed HTTP client | ✓ VERIFIED | decide + sync_matrix |
| `governance/policy_service.py` | Hard-kill → OPA orchestration | ✓ VERIFIED | Wired into PEP |
| `governance/protected_actions/registry.py` | §22 + non-protected | ✓ VERIFIED | 16 types + path allowlist |
| `storage/migrations/versions/0002_m1_governance.py` | governance + approvals schema | ✓ VERIFIED | CREATE SCHEMA + tables |
| `storage/db/models.py` | PolicyVersion, ApprovalMatrix, ActionRequest, Approval | ✓ VERIFIED | expires_at NOT NULL, version, FK |
| `domain/policies/seed.py` | §22 seed | ✓ VERIFIED | Idempotent upsert |
| `domain/policies/matrix.py` | promote/revoke + sync | ✓ VERIFIED | Wildcard reject + OPA PUT |
| `domain/approvals/service.py` | Approval SoT engine | ✓ VERIFIED | create/expire/approve/reject |
| `apps/api/routes/actions.py` | PEP entry | ✓ VERIFIED | PolicyService before mutate |
| `apps/api/routes/approvals.py` | list/get/approve/reject | ✓ VERIFIED | require_owner + version |
| `apps/api/routes/policies.py` | matrix promote/revoke | ✓ VERIFIED | require_owner |
| `apps/web/approvals.html` + css/js | Owner UI | ✓ VERIFIED | Mounted at `/ui` StaticFiles |
| `infra/.../core.env.j2` + ansible tasks | OPA deploy wiring | ✓ VERIFIED | OPA_URL + `api opa` up |
| `docs/ops/opa-m1.md` | Ops notes | ✓ VERIFIED | Health, fail-closed, redeploy |
| Wave 0 test modules | Automated coverage | ✓ VERIFIED | Unskipped; green |

### Key Link Verification

| From | To | Via | Status | Details |
| ---- | --- | --- | ------ | ------- |
| `POST /actions/request` | `PolicyService.evaluate` | Depends inject | ✓ WIRED | Then create Approval on `approval_required` |
| `PolicyService` | `POST .../uprava/authz/decision` | `OpaClient.decide` | ✓ WIRED | Fail-closed Decision |
| approve/reject routes | `domain.approvals.service` | `version` body | ✓ WIRED | 409 on conflict |
| promote/revoke | `OpaClient.sync_matrix` | after DB commit | ✓ WIRED | Best-effort; `opa.sync_failed` audited |
| `apps/web/js/approvals.js` | `/approvals`, `/policies/matrix` | `UpravaAuth.apiFetch` Bearer | ✓ WIRED | Bearer set in `auth.js` (gsd-sdk pattern miss is false negative) |
| Ansible uprava_core | `docker compose ... up -d api opa` | tasks/main.yml | ✓ WIRED | After migrate |
| API lifespan | seed + OPA sync | `_startup_seed_and_sync_opa` | ✓ WIRED | Idempotent |
| `core.approvals` | `governance.action_requests` | FK `action_request_id` | ✓ WIRED | Migration + model |

*Note: `gsd-sdk query verify.key-links` reported false negatives where `from` is not a filesystem path; wiring confirmed by Read/Grep.*

### Data-Flow Trace (Level 4)

| Artifact | Data Variable | Source | Produces Real Data | Status |
| -------- | ------------- | ------ | ------------------ | ------ |
| `actions.py` | `decision` | `PolicyService` → OPA/Mock | Yes (allow/deny/approval_required) | ✓ FLOWING |
| `approvals.py` | ApprovalOut | DB `Approval` + `ActionRequest` | Yes | ✓ FLOWING |
| `approvals.js` | pending list / detail | `GET /approvals` | Yes (API-backed) | ✓ FLOWING |
| matrix UI | rows | `GET /policies/matrix` | Yes | ✓ FLOWING |

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
| -------- | ------- | ------ | ------ |
| Policy client / fail-closed / hard-kill / seed / lock | `.venv/bin/pytest tests/unit/test_policy_*.py tests/unit/test_hard_kill.py tests/unit/test_matrix_seed.py tests/unit/test_approval_optimistic_lock.py -q` | 23 passed | ✓ PASS |
| Approvals + audit integration | `.venv/bin/pytest tests/integration/test_approvals_m1.py tests/integration/test_governance_audit.py -q` | 10 passed | ✓ PASS |
| Seed ↔ registry parity | Python load seed vs `ACTION_TYPES` | 16/16 match | ✓ PASS |

### Probe Execution

| Probe | Command | Result | Status |
| ----- | ------- | ------ | ------ |
| — | — | No `scripts/*/tests/probe-*.sh` declared for this phase | SKIP |

### Requirements Coverage

| Requirement | Source Plan | Description | Status | Evidence |
| ----------- | ---------- | ----------- | ------ | -------- |
| PLT-02 | 02-01..02-08 | OPA default-deny wired (M1) | ✓ SATISFIED | Rego + PEP + fail-closed + Approvals + audit + deploy wiring |
| CODE-04 | (deferred) | Human merge gates → Approvals | N/A Phase 2 | Foundation only; full coding gates Phase 5 |
| CHAT-01 | (deferred) | Telegram approvals | N/A Phase 2 | Deferred Phase 6 per CONTEXT |

No orphaned REQUIREMENTS.md IDs mapped to Phase 2 beyond PLT-02.

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
| ---- | ---- | ------- | -------- | ------ |
| `.planning/.../02-VALIDATION.md` | frontmatter | `nyquist_compliant: false` stale vs green suite | ℹ️ Info | Doc lag only — tests unskipped and passing |
| — | — | No TBD/FIXME/XXX in phase governance/API/web code | — | — |
| — | — | No remaining `@pytest.mark.skip` on M1 governance tests | — | — |

### Human Verification Required

### 1. Owner Approvals Web UI (approve / reject / always-allow)

**Test:** Open pending list at `/ui/`, authenticate with Owner Bearer (sessionStorage), open detail card, Approve, optionally promote scoped always-allow; Reject another with reason; revoke a matrix row from Policies view.
**Expected:** Card shows Action → Resource → Constraints; Approve/Reject call API with `version`; Always-allow appears only after successful Approve and rejects global wildcard; revoke disables row; Task leaves `WAITING_APPROVAL` appropriately.
**Why human:** Browser UX + visual contract per UI-SPEC; not covered by integration ASGI tests alone.

### 2. OPA healthy on uprava-core deploy path

**Test:** After Ansible/compose on Variant A: from core network `curl http://opa:8181/health`; confirm host has no published `:8181`; stop OPA and attempt protected `POST /actions/request`.
**Expected:** Health 200 on network; fail-closed deny + `opa.unavailable` when OPA down; matrix document present after startup sync.
**Why human:** Live deploy topology; CI uses MockTransport.

### Gaps Summary

No automated gaps blocking the phase goal. All three ROADMAP success criteria are verified in code and tests. Status is `human_needed` solely for the two manual-only items declared in `02-VALIDATION.md`.

---

_Verified: 2026-09-18T23:48:17Z_
_Verifier: Claude (gsd-verifier)_
