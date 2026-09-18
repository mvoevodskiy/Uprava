---
gsd_state_version: 1.0
milestone: v1.0
milestone_name: milestone
status: context_gathered
last_updated: "2026-09-18T21:49:00+03:00"
progress:
  total_phases: 8
  completed_phases: 1
  total_plans: 2
  completed_plans: 2
  percent: 13
stopped_at: "Phase 2 context gathered"
resume_file: ".planning/phases/02-governance-kernel-m1/02-CONTEXT.md"
---

# STATE — Управа

## Status

Phase 1 Variant A **deployed including EDGE** (2026-09-11; renamed 2026-09-17): LAN hosts `uprava-core` / `uprava-data`. Public HTTPS still via legacy `https://uklad-dev.mp.aaa0.ru` until Owner applies [`infra/edge/CUTOVER.md`](../infra/edge/CUTOVER.md) (`uprava-dev.mp.aaa0.ru`). `/version` → `"service":"uprava"`.

**Phase 2 context gathered** (2026-09-18) — ready for `/gsd-plan-phase 2`.

## Now

- **Next:** `/gsd-plan-phase 2` (UI-SPEC approved; CONTEXT + RESEARCH ready)
- Owner: apply EDGE DNS + nginx cutover (`infra/edge/CUTOVER.md`) — parallel, not blocking Phase 2 plan
- Optional: off-box encrypted backup destination (still TODO)

## Blocked

- EDGE shell/DNS: jump-only access to `mp.aaa0.ru` — Owner must create `uprava-dev.mp.aaa0.ru` + TLS (SpaceWeb DNS)

## Decisions log (recent)

| Date | Decision |
|------|----------|
| 2026-09-18 | Phase 2: OPA separate service + HTTP; DB matrix/policy_versions SoT; Approval API+Web UI; §22 full; health/read non-protected |
| 2026-09-17 | Full rename Уклад→Управа: hosts, `/opt/uprava`, DB, GitFlic `mvoevodskiy/uprava` |
| 2026-09-10 | vm210→uprava-core (192.168.33.210), vm211→uprava-data (192.168.33.211) |
| 2026-09-10 | API LAN-only `:8000`; no EDGE in this pass |
| 2026-09-10 | On-box backup+restore-test on data; off-box encrypted storage still TODO |
| 2026-09-09 | Four product modes; external clients own or pipeline-found; one coding kernel; always track dev cost; P&L isolation kept |
| 2026-09-09 | ADR-021 accepted |

## Open questions

- Prefer OpenHands-first vs Node orch-sidecar-first for CODE-02 (decide at Phase 5 plan)
- Whether CLIENT_DELIVERY is always separate Initiative vs stage-only under AUTONOMOUS (both allowed; default TBD per case)
