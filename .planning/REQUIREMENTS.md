# Requirements — Управа

## v1 / Active milestone scope

Requirements below include locked domain decisions (modes, CLIENT_DELIVERY, coding kernel, costs) and delivery milestones after M0.

### Initiative & economics

- [x] **INIT-01** Domain supports product modes 1–4 (autonomous business, Owner/trusted, external client delivery, mixed)
- [x] **INIT-02** `initiative_type` includes `CLIENT_DELIVERY` alongside existing types
- [x] **INIT-03** `client_source` ∈ {owner_provided, trusted_referral, inbound, autonomous_pipeline}
- [x] **INIT-04** Mixed work via `parent_initiative_id` and/or PipelineProfile — no silent P&L blend
- [x] **COST-01** Development cost (model + worker + infra) attributed on every Task/TaskRun for all types
- [x] **COST-02** Owner-directed spend excluded from autonomous commercial AI Cost Ratio kill/scale signals
- [x] **COST-03** CLIENT_DELIVERY tracks order margin / acceptance / rework cost

### Shared coding kernel

- [x] **CODE-01** Single IMPLEMENTATION→QA→[PREVIEW]→ACCEPTANCE/DELIVERY kernel for all modes
- [x] **CODE-02** Runtime is replaceable (OpenHands and/or coding-orch sidecar); Core owns Task status
- [x] **CODE-03** Port pathGuard + port allocator + live TTL/quotas onto staging/workers trust zone
- [x] **CODE-04** Human merge/acceptance gates map to Core Approvals (not messenger-only truth)
- [x] **CODE-05** Group/project onboarding & repo credentials via integrations + Secret refs

### Channels

- [x] **CHAT-01** Telegram (then VK) for Owner approvals
- [x] **CHAT-02** Shop-style intake commands for OWNER_DIRECTED / CLIENT_DELIVERY through Gateway
- [x] **CHAT-03** No Agent→messenger side effects bypassing Tool Gateway

### Platform (from existing plan)

- [x] **PLT-01** Variant A deploy (core + data) — LAN done; EDGE nginx deferred
- [x] **PLT-02** OPA default-deny wired (M1)
- [x] **PLT-03** Tool Gateway mandatory boundary (M3)
- [x] **PLT-04** Workers untrusted, no Data plane access (M4)

## Out of scope (explicit)

- Messenger/SQLite orchestrator as company SoT
- Skipping cost attribution for Owner-directed tasks
- Separate incompatible coding stacks per initiative type without strong justification

## Traceability

| Req | Spec / ADR |
|-----|------------|
| INIT-*, COST-* | Bootstrap §1, §8, §10, §15, §44; ADR-021 |
| CODE-* | Technical Spec §13A, §69; ADR-021 |
| CHAT-* | Technical Spec §47; Bootstrap Constitution |
| PLT-* | ADR-001..013; implementation-plan.md |

---
*Last updated: 2026-09-09*
