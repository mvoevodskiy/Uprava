# ROADMAP — Управа

## Current position

**Phase 1 complete** (uprava-core + uprava-data; EDGE still on legacy `uklad-dev.mp.aaa0.ru` until Owner applies `infra/edge/CUTOVER.md` → `uprava-dev`). Next: Phase 2 (OPA) or Phase 3 (Initiative schema).

## Phases

### Phase 0 — M0 Control plane ✅

- FastAPI, Postgres, Redis outbox, Task/TaskRun FSM, audit, Owner auth
- Spec lock: modes 1–4, CLIENT_DELIVERY, coding kernel, always-on cost

### Phase 1 — Variant A production spine ✅

- ✅ Ansible core+data, hostnames, Docker, LAN API, on-box backup/restore-test, kill switches ON
- ✅ EDGE nginx → `https://uprava-dev.mp.aaa0.ru`

### Phase 2 — Governance kernel (M1)

- OPA default-deny wired to protected actions
- Approval entity path for human gates (foundation for coding merge gates)

### Phase 3 — Initiative domain

**Requirements:** INIT-01..04, COST-01..03

- Tables: initiatives, pipeline_profiles, initiative_stages, cost_attributions
- Types including `CLIENT_DELIVERY` + `client_source`
- Reports: always-on development cost; portfolio isolation

### Phase 4 — Runtime & Gateway (M2–M3)

- LangGraph as AgentRuntime only (not SoT)
- LiteLLM accounting → feeds COST-01
- Tool Gateway + OPA on all side effects

### Phase 5 — Shared coding kernel (M4+)

**Requirements:** CODE-01..05

- Workers + sandbox
- Coding runtime adapter (OpenHands and/or orch-sidecar)
- Preview: ports, TTL, quotas on staging/workers
- pathGuard / workspace isolation
- MR/review/merge → Approvals + Core transitions

### Phase 6 — Channels & shop intake (M5)

**Requirements:** CHAT-01..03

- Telegram approvals
- OWNER_DIRECTED / CLIENT_DELIVERY intake UX (bot), Core-backed
- External client flows: owner_provided vs autonomous_pipeline handoff

### Phase 7 — Autonomous commercial loop

- Opportunity → sales → DELIVERY via same coding kernel
- AI Cost Ratio & stop-loss on commercial portfolio only

## Backlog (999.x)

- 999.1 VK transport parity for shop intake
- 999.2 Dogfood Управа self-mod via INTERNAL_CAPABILITY + coding kernel
- 999.3 Contract/billing depth for CLIENT_DELIVERY agency mode

## Success criteria (near-term)

1. Specs + ADR-021 + GSD planning agree on modes/kernel/costs  
2. Variant A running with healthy backup/restore  
3. Next schema migration can add Initiative without breaking M0 Task model  

---
*Last updated: 2026-09-09*
