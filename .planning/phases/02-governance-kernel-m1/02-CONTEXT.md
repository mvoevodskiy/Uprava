# Phase 2: Governance kernel (M1) - Context

**Gathered:** 2026-09-18
**Status:** Ready for planning

<domain>
## Phase Boundary

Deliver OPA default-deny enforcement for protected actions and an Approval DB entity path for human gates (foundation for later coding merge gates). Scope is M1 governance kernel on the existing Variant A spine (`uprava-core` / `uprava-data`): policy client, matrix data, approval engine, Owner API + minimal Web UI, audit of allow/deny/approval outcomes. Not in this phase: Tool Gateway (Phase 4), Telegram approvals (Phase 6), Initiative schema (Phase 3), coding workers (Phase 5).

</domain>

<decisions>
## Implementation Decisions

### OPA runtime
- **D-01:** OPA runs as a **separate service on `uprava-core`** (own container/process lifecycle — not an API sidecar).
- **D-02:** Core ↔ OPA over **HTTP REST** (gRPC rejected: no material win for small allow/deny JSON; revisit only with proven need).
- **D-03:** OPA unavailable for a protected action → **fail closed (deny)** plus **audit event** and **metric/outbox** (no Telegram in M1).
- **D-04:** Kill switches: **hard kill outside OPA** (global tripwire) **and** kill/feature flags as **policy inputs** inside OPA.

### Protected actions & matrix
- **D-05:** Load the **full Bootstrap §22 approval matrix** into DB as rows from day one (not a 2–4 action demo-only slice).
- **D-06:** Matrix storage = **DB rows** (approval_matrix / equivalent policy rows); Rego and/or Core consume them. Files are bootstrap seed only.
- **D-07:** In M1, §22 roles **manager / CFO** (and any non-Owner approver) **temporarily map to Owner**.
- **D-08:** OPA input includes **`actor.capabilities`** from day one (Tech Spec §44).
- **D-09:** No in-OPA “safe allow” list. **Health and read-only endpoints are non-protected** (bypass OPA). All other governed actions go through the §22 matrix (autonomous / approval_required / deny).

### Approval entity & UX
- **D-10:** Owner resolves approvals via **Bearer API + minimal Web UI**: pending list **and** detail card (action / resource / constraints) with Approve/Reject.
- **D-11:** Mandatory **`expires_at`**; status **`EXPIRED`** when past due.
- **D-12:** Approver model: **Owner** can act now; persist **`required_actor_type` / `required_actor_id` stubs** for future managers.
- **D-13 (discretion):** Approve → Task `WAITING_APPROVAL` → `RUNNING`; Reject → `FAILED` with reason in audit. **Approval entity is SoT** for the gate; optimistic locking / version check per Tech Spec §46. Task FSM mirrors wait/resume only.

### Policy lifecycle
- **D-14:** **DB `policy_versions` is SoT**; repo files seed on deploy only.
- **D-15:** M1 policy updates via **PR → redeploy** (load/seed into DB). **Hot-reload deferred**.
- **D-16:** After Approve, Owner may **“Always allow this action type (scoped)”** → writes/updates matrix row with audit; **no global wildcard**.
- **D-17:** Revoke permanent rule via **API/UI** (disable/revoke matrix row) with trail in **`policy_versions`**.
- **D-18:** **New action types** in M1 only via **code / migration / seed**. Runtime registration of new action ids — later.

### Claude's Discretion
- Task FSM transition details on reject (FAILED vs CANCELLED): prefer **FAILED + reason** unless planner finds a stronger existing convention.
- Exact table shapes for matrix / `action_requests` / `policy_versions`: follow Tech Spec package layout (`governance.*`, `core.approvals`) where present; researcher/planner fill schema.

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Requirements & roadmap
- `.planning/REQUIREMENTS.md` — **PLT-02** (OPA default-deny); CODE-04 / CHAT-01 note deferred channels
- `.planning/ROADMAP.md` — Phase 2 goal and success criteria
- `.planning/PROJECT.md` — authority = deterministic control plane
- `docs/implementation-plan.md` — M1 = OPA milestone

### Specs (OPA / Approvals / matrix)
- `spec/Uprava_TECHNICAL_SPEC_v0.2.md` §43 OPA (normalized input, allow / approval_required, fail closed)
- `spec/Uprava_TECHNICAL_SPEC_v0.2.md` §44 Capabilities
- `spec/Uprava_TECHNICAL_SPEC_v0.2.md` §45 Approval Engine (entity fields & states)
- `spec/Uprava_TECHNICAL_SPEC_v0.2.md` §46 Approval concurrency (optimistic lock)
- `spec/Uprava_v0.2_Bootstrap_Specification.md` §22 Approval matrix v1 (policy/config, not hardcoded)
- `spec/Управа — настройки проекта.md` — Approval system / OPA mentions (project settings)

### Existing code
- `domain/tasks/state_machine.py` — `WAITING_APPROVAL` already in Task FSM
- `governance/` — package stubs: `policy_client`, `protected_actions`, `permissions`, `constitution`
- `domain/approvals/`, `domain/policies/` — empty packages ready to fill
- `observability/audit/` / `storage` audit schema — reuse for OPA/approval audit events
- `apps/api/` — Owner Bearer auth pattern to extend for approvals + matrix admin

</canonical_refs>

<code_context>
## Existing Code Insights

### Reusable Assets
- Task FSM `WAITING_APPROVAL` — wire Approval resolution to existing transitions
- Audit writer / `audit.events` — OPA deny, OPA-down, approval outcomes, matrix revoke/promote
- Owner Bearer auth — same credential for API and minimal Web UI
- Empty `governance/*` and `domain/approvals` packages — intended homes for M1 code

### Established Patterns
- Modular monolith on core; data plane on `uprava-data` (Postgres/Redis)
- Kill switches default ON (Phase 1) — keep as hard tripwire outside OPA
- Expand/contract migrations mindset (ADR-020) for new governance tables

### Integration Points
- Deploy OPA service via Ansible/compose on `uprava-core` next to API
- Policy seed on deploy into Postgres; OPA bundle or data API fed from DB SoT
- API routes for approvals + matrix promote/revoke; small Web UI consuming same APIs
- Outbox/metrics path for OPA-unavailable signals

</code_context>

<specifics>
## Specific Ideas

- Web UI approval **card** must show action, resource, and constraints — not only Approve/Reject buttons.
- “Always allow (scoped)” is an explicit Owner action after a one-off Approve, not an automatic side effect.
- Health/read are **non-protected** (do not call OPA), rather than listed in an OPA allow rule.

</specifics>

<deferred>
## Deferred Ideas

- Telegram approval cards / messenger callbacks — Phase 6 (CHAT-01)
- Tool Gateway as mandatory side-effect boundary — Phase 4 (PLT-03)
- OPA policy **hot-reload** without redeploy — post-M1
- Runtime registration of new action types — post-M1
- gRPC transport to OPA — not planned unless proven need
- Real manager/CFO actors (un-map from Owner) — when multi-actor auth exists
- Initiative / cost schema — Phase 3

</deferred>

---

*Phase: 2-Governance kernel (M1)*
*Context gathered: 2026-09-18*
