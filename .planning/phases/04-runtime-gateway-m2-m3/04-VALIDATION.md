---
phase: 4
slug: runtime-gateway-m2-m3
status: complete
nyquist_compliant: true
wave_0_complete: true
created: 2026-09-21
---

# Phase 4 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.
> Derived from `04-RESEARCH.md` ## Validation Architecture.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | pytest 9.1.1 + pytest-asyncio 1.4.0 |
| **Config file** | `pyproject.toml` `[tool.pytest.ini_options]` |
| **Quick run command** | `pytest tests/unit -q` |
| **Full suite command** | `pytest tests -q` (Postgres/`DATABASE_URL` on `:5434`; OPA for policy waves) |
| **Estimated runtime** | ~60–180 seconds full suite |

---

## Sampling Rate

- **After every task commit:** Run `pytest tests/unit -q`
- **After every plan wave:** Run `pytest tests -q`
- **Before `/gsd:verify-work`:** Full suite must be green
- **Max feedback latency:** 180 seconds

---

## Per-Task Verification Map

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| 04-01-01 | 01 | 0 | PLT-03 | T-04-01 | Gateway stubs | integration | `pytest tests/integration/test_gateway_m3.py -q` | ✅ | ✅ |
| 04-01-02 | 01 | 0 | COST-01 / SPEC | T-04-02 | Runtime stubs | integration | `pytest tests/integration/test_runtime_m2.py -q` | ✅ | ✅ |
| 04-01-03 | 01 | 0 | COST-01 | T-04-07 | Pricing stubs | unit | `pytest tests/unit/test_pricing.py -q` | ✅ | ✅ |
| 04-01-04 | 01 | 0 | PLT-03 | T-04-02 | Idempotency stubs | unit | `pytest tests/unit/test_gateway_idempotency.py -q` | ✅ | ✅ |
| 04-02-* | 02 | 1 | PLT-03 / COST-01 | T-04-SC | deps + DDL + price YAML | unit | `.venv/bin/python -c "import langgraph, litellm"` | ✅ | ✅ |
| 04-03-* | 03 | 2 | PLT-03 | T-04-01..03 | Gateway pipeline + idempotency | unit+int | `pytest tests/unit/test_gateway_idempotency.py -q` | ✅ | ✅ |
| 04-04-* | 04 | 3 | PLT-03 | T-04-01 | domain executors + registry | unit | `python -c "from domain.tools.registry import get_registry"` | ✅ | ✅ |
| 04-10-* | 10 | 4 | PLT-03 | T-04-01..03 | OPA seed + 410 Gone | integration | `pytest tests/integration/test_gateway_m3.py -q -k 'gateway_allow_deny or gone_410'` | ✅ | ✅ |
| 04-05-* | 05 | 5 | PLT-03 | T-04-01 | Agent creds hash/revoke | integration | `pytest tests/integration/test_gateway_m3.py -q -k agent_deny` | ✅ | ✅ |
| 04-06-* | 06 | 6 | COST-01 | T-04-07 | LiteLLM→cost best-effort | unit+int | `pytest tests/unit/test_pricing.py tests/integration/test_gateway_m3.py -q -k cost` | ✅ | ✅ |
| 04-08-* | 08 | 6 | UI-SPEC | T-04-05 | gateway.js + Agents UI | unit | `pytest tests/unit/test_i18n_dictionary.py -q` | ✅ | ✅ |
| 04-07-* | 07 | 7 | PLT-03 / COST-01 | T-04-06 | Runtime not-SoT | integration | `pytest tests/integration/test_runtime_m2.py -q` | ✅ | ✅ |
| 04-09-* | 09 | 8 | PLT-03 §22 | T-04-03 | §22 + Nyquist green | integration | `pytest tests -q` | ✅ | ✅ |
| 04-11-01 | 11 | gap | PLT-03 / Gap B | T-04-11-01..02 | changeToken i18n keys | unit | `pytest tests/unit/test_i18n_dictionary.py -q` | ⬜ | ⬜ |
| 04-11-02 | 11 | gap | PLT-03 / Gap B | T-04-11-01 | deny banner onChangeToken wiring | unit+static | `pytest tests/unit/test_i18n_dictionary.py -q && rg -n "onChangeToken\|changeToken" apps/web/js/gateway.js apps/web/js/agents.js apps/web/js/approvals.js apps/web/js/initiatives.js \| grep -v '^#' \| head -40` | ⬜ | ⬜ |
| 04-12-01 | 12 | gap | PLT-03 / Gap A | T-04-12-01 | Ansible force-recreate OPA + ops probe | static | `rg -n "force-recreate" infra/ansible/roles/uprava_core/tasks/main.yml docs/ops/opa-m1.md \| grep -v '^#'` | ⬜ | ⬜ |
| 04-12-02 | 12 | gap | PLT-03 / Gap A | T-04-12-02 | Real Rego owner_gateway allow | unit | `pytest tests/unit/test_authz_rego_owner_gateway.py -q` | ⬜ | ⬜ |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

*Wave 0 stubs created in plan 04-01; later plans unskip. Plan order waves: 01 stubs → 02 DDL/deps → 03 gateway → 04 domain executors → 10 OPA+410 → 05 agent → 06 litellm → 07 runtime → 08 UI → 09 §22+Nyquist.*

---

## Wave 0 Requirements

- [x] `tests/integration/test_gateway_m3.py` — PLT-03 / idempotency / 410 / identity / external read / cost live / §22
- [x] `tests/integration/test_runtime_m2.py` — AgentRuntime not-SoT + OWNER_DIRECTED + §22 interrupt/resume
- [x] `tests/unit/test_pricing.py` — YAML × usage → minor; skip path
- [x] `tests/unit/test_gateway_idempotency.py` — concurrent in_progress
- [x] `tests/conftest.py` — `gateway_execute` helper + Agent token fixture
- [x] Update `test_api_m0.py` / `test_initiatives_m2.py` / `test_approvals_m1.py` / `test_governance_audit.py` for 410 + Gateway
- [x] `.venv/bin/pip install langgraph==1.2.11 langgraph-checkpoint-postgres==3.1.2 litellm==1.102.0` (+ pyproject deps)

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Owner UI create initiative via gateway.js | UI-SPEC / SPEC-11 | Browser sessionStorage + visual banners | Open `/ui/initiatives.html`, create initiative, confirm no REST `/initiatives` in network; deny/`approval_required` banners RU |
| Agent credential one-time reveal | D-15 / UI-SPEC | Secrets UX | Issue token on `/ui/agents.html`; plaintext once; revoke clears |

*Browser UAT remains for `/gsd-verify-work` — not claimed done by plan 04-09.*

---

## Threat → Test Cross-Ref (from RESEARCH Security Domain)

| Threat | ID | Secure Behavior | Covered By |
|--------|-----|-----------------|------------|
| Agent elevates to Owner | T-04-01 | Server-side capabilities; Agent deny Owner-only | `agent_deny` |
| Double side effect | T-04-02 | Idempotency no double execute | `idempotency` |
| OPA down → allow | T-04-03 | Fail-closed | existing + gateway deny tests |
| SSRF external read | T-04-04 | Allowlist / fixture CI | `external_read` |
| Token in audit | T-04-05 | Redact + payload hash | unit audit assertions |
| Checkpoint Spoofs Task.status | T-04-06 | Runtime not-SoT | `test_runtime_m2` |
| Cost fail fails model | T-04-07 | Best-effort | `cost_skip` |
| §22 side effect before interrupt | T-04-02 / D-37 | approval_required → no `section22.executed`; resume after Owner approve | `test_section22`, `test_section22_agent_interrupt_resume` |

---

## Approval pending → ready notes (04-09)

- §22 tools registered 1:1 with `ACTION_TYPES`; POST `/actions/request` stays 410.
- `approval_required` short-circuits before executor; post-approve path uses `approved_approval_id`.
- Agent OWNER_DIRECTED path: interrupt → `WAITING_APPROVAL` → Owner `approval.approve` → `runtime.resume` → effect.
- Full suite sign-off: `pytest tests -q` → 87 passed (2026-09-21).

---

## Validation Sign-Off

- [x] All tasks have `<automated>` verify or Wave 0 dependencies
- [x] Sampling continuity: no 3 consecutive tasks without automated verify
- [x] Wave 0 covers all MISSING references
- [x] No watch-mode flags
- [x] Feedback latency < 180s
- [x] `nyquist_compliant: true` set in frontmatter after full suite green (plan 04-09)

**Approval:** signed off for automated Nyquist gate (2026-09-21). Manual UI checks remain in Manual-Only table.
