---
phase: 4
slug: runtime-gateway-m2-m3
status: verified
threats_open: 0
asvs_level: 1
created: 2026-09-22
---

# Phase 4 — Security

> Per-phase security contract: threat register, accepted risks, and audit trail.

---

## Trust Boundaries

| Boundary | Description | Data Crossing |
|----------|-------------|---------------|
| Owner Bearer → Gateway | Exact `OWNER_API_TOKEN` match → `subject.type=owner` | Owner API token (plaintext in memory only) |
| Agent Bearer → Gateway | SHA-256 hash lookup in `agent_credentials` → `subject.type=agent` | Opaque agent token; only `token_hash` at rest |
| Gateway → OPA | `evaluate_tool` Decision API; fail-closed on transport/undefined | subject, tool_id, risk, capabilities (server-derived) |
| Gateway → Domain SoT | Executors mutate Postgres only after OPA allow + idempotency | Domain payloads; audit hashes |
| LangGraph Runtime → Gateway | Agent credential of Task's agent; never Task.status SQL | Tool calls / checkpoints (not Task SoT) |
| LiteLLM → COST-01 | Best-effort model attribution; writer errors do not fail completion | Usage tokens; RUB minor amounts |
| Owner UI → Gateway | Static JS + sessionStorage Bearer; domain via `/v1/gateway/execute` only | Bearer token; RU i18n banners |
| Host → OPA | Port 8181 unpublished; probe on compose network only | Policy Decision/Data API |

---

## Threat Register

| Threat ID | Category | Component | Disposition | Mitigation | Status |
|-----------|----------|-----------|-------------|------------|--------|
| T-04-01 | Elevation of privilege | identity / credentials / Rego | mitigate | Hash-only agent credentials; Bearer→subject.type; server-derived caps; agent without tool capability denied | closed |
| T-04-02 | Tampering | idempotency | mitigate | UNIQUE(idempotency_key); replay completed; 409 in_progress | closed |
| T-04-03 | Elevation of privilege | OPA / evaluate_tool | mitigate | Fail-closed Decision.error; pipeline deny; Rego default-deny | closed |
| T-04-04 | Information disclosure | external_read / LLM path | mitigate | Host allowlist + fixture mode; UNKNOWN on break; no secrets logged on model path | closed |
| T-04-05 | Information disclosure | audit / token reveal | accept | Audit redact / one-time UI reveal accepted residual; see Accepted Risks Log | closed |
| T-04-06 | Spoofing | LangGraph runtime | mitigate | Task.status only via Gateway `task.transition`; runtime not-SoT tests | closed |
| T-04-07 | Denial of service / integrity | COST-01 accounting | mitigate | Best-effort writer; cost_skip / write-fail never fails completion | closed |
| T-04-SC | Tampering | npm/pip installs | accept | Owner-verified pins; no new unpinned installs — Accepted Risks Log | closed |
| T-04-11-01 | Spoofing | change-token UI | mitigate | clearToken + `#token-gate`; no auto-login | closed |
| T-04-11-02 | Information disclosure | deny banner | mitigate | RU i18n `gateway.deny`; no raw OPA/JSON body | closed |
| T-04-11-03 | Elevation | agent token as Owner | accept | changeTokenHint warns; identity still exact Owner match — Accepted Risks Log | closed |
| T-04-11-SC | Tampering | npm/pip | accept | No new packages in 04-11 — Accepted Risks Log | closed |
| T-04-12-01 | Tampering | OPA after rsync | mitigate | Ansible `--force-recreate opa` on every policy deploy | closed |
| T-04-12-02 | Elevation | owner_gateway Rego | mitigate | Real-Rego pytest allow for agent.list/approval.list | closed |
| T-04-12-03 | Denial of service | OPA recreate window | accept | Brief unavailability; fail-closed already — Accepted Risks Log | closed |
| T-04-12-04 | Information disclosure | OPA ops probe | mitigate | Probe on compose network; 8181 unpublished | closed |
| T-04-12-SC | Tampering | OPA image pull | mitigate | Pin `openpolicyagent/opa:1.20.2` in compose + test | closed |

*Status: open · closed*
*Disposition: mitigate (implementation required) · accept (documented risk) · transfer (third-party)*

---

## Accepted Risks Log

| Risk ID | Threat Ref | Rationale | Accepted By | Date |
|---------|------------|-----------|-------------|------|
| AR-04-05 | T-04-05 | Residual information disclosure around audit redact / one-time credential plaintext in DOM; not treated as ship-blocker for Phase 4 (orchestrator register: accept) | Owner / secure-phase | 2026-09-22 |
| AR-04-SC | T-04-SC | npm/pip supply-chain residual after Owner PyPI legitimacy gate + exact version pins for langgraph/litellm | Owner (verified pins) | 2026-09-22 |
| AR-04-11-03 | T-04-11-03 | Operator may paste agent credential into Owner UI; mitigated only by RU hint (`gateway.changeTokenHint`); server identity unchanged (exact OWNER_API_TOKEN) | Owner / plan 04-11 | 2026-09-22 |
| AR-04-11-SC | T-04-11-SC | No new npm/pip packages in change-token plan; static JS only | Owner / plan 04-11 | 2026-09-22 |
| AR-04-12-03 | T-04-12-03 | `--force-recreate opa` causes brief Decision unavailability; API remains fail-closed during window | Owner / plan 04-12 | 2026-09-22 |

---

## Verification Evidence (2026-09-22)

| Threat ID | Evidence |
|-----------|----------|
| T-04-01 | `domain/tools/executors/agent_credentials.py:hash_agent_token` (SHA-256 only at rest); `domain/tools/identity.py:resolve_gateway_subject` (Bearer→owner/agent); `governance/permissions/capabilities.py:capabilities_for_subject` + `_AGENT_GATEWAY_CAPABILITIES` excludes Owner-only tools; `policies/opa/uprava/authz.rego:agent_gateway_domain_allow` requires `input.action.tool in caps` |
| T-04-02 | `domain/tools/idempotency.py:begin` (UNIQUE race → replay/409); `storage/migrations/versions/0004_runtime_gateway.py` `uq_gateway_idempotency_key`; `tests/unit/test_gateway_idempotency.py` |
| T-04-03 | `governance/policy_client/client.py:decide` → `deny(error="opa_unavailable")`; `governance/policy_service.py:evaluate_tool`; `domain/tools/pipeline.py` `decision.error is not None or not decision.allow` → deny; `authz.rego` `default decision := {"allow": false, ...}` |
| T-04-04 | `domain/tools/executors/external_read.py` allowlist + fixture + UNKNOWN; `llm/gateway/client.py` never logs api_key/Authorization |
| T-04-06 | `orchestration/langgraph/owner_directed.py` transitions via Gateway `task.transition` only; `orchestration/runtime/service.py` docs not-SoT; `tests/integration/test_runtime_m2.py:test_runtime_start_inspect_cancel_not_sot` |
| T-04-07 | `llm/accounting/writer.py:record_model_cost` swallows exceptions; `llm/gateway/client.py` attribution after success; `tests/integration/test_gateway_m3.py:test_cost_skip` |
| T-04-11-01 | `apps/web/js/auth.js:clearToken` (sessionStorage remove); `agents.js`/`initiatives.js`/`approvals.js` `onChangeToken` → clearToken + `showTokenGate` (`#token-gate`) |
| T-04-11-02 | `apps/web/js/gateway.js:showGatewayBanner` deny → `t("gateway.deny")`; `apps/web/i18n/ru.json` `gateway.deny` |
| T-04-12-01 | `infra/ansible/roles/uprava_core/tasks/main.yml` `up -d --force-recreate opa`; `docs/ops/opa-m1.md` |
| T-04-12-02 | `tests/unit/test_authz_rego_owner_gateway.py` real Rego for `agent.list` / `approval.list`; `authz.rego:owner_gateway_domain_allow` |
| T-04-12-04 | `infra/compose/compose.prod.core.yml` opa service no `ports:`; `docs/ops/opa-m1.md` compose-network probe |
| T-04-12-SC | `compose.prod.core.yml` `image: openpolicyagent/opa:1.20.2`; `test_authz_rego_owner_gateway.py` `OPA_IMAGE = "openpolicyagent/opa:1.20.2"` |

### Unregistered Flags

None — SUMMARY `## Threat Flags` entries map to existing T-04-* IDs (no new unmapped attack surface).

---

## Security Audit Trail

| Audit Date | Threats Total | Closed | Open | Run By |
|------------|---------------|--------|------|--------|
| 2026-09-22 | 17 | 17 | 0 | gsd-security-auditor |

---

## Sign-Off

- [x] All threats have a disposition (mitigate / accept / transfer)
- [x] Accepted risks documented in Accepted Risks Log
- [x] `threats_open: 0` confirmed
- [x] `status: verified` set in frontmatter

**Approval:** verified 2026-09-22
