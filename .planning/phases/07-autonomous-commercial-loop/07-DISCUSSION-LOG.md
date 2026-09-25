# Phase 7: Autonomous commercial loop - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-09-25
**Phase:** 7-autonomous-commercial-loop
**Areas discussed:** Runtime/Pipeline, Research/Debate, Payments, Sales channels, Revenue/Ratio, Stop-loss/Proposals, autonomous_pipeline intake, Finance UI, Dogfood, Ops/CI
**Mode:** Unified all-areas question list; user accepted all recommended (★); confirmed Q24a

---

## Batch (Q1–Q32) — recommended acceptance

| Q | Area | Options (short) | Selected |
|---|------|-----------------|----------|
| 1 | Runtime | a monolith / b orchestrator+subgraphs / c stages-only | ✓ b |
| 2 | Runtime | a separate graph / b same orch skip_opportunity / c OWNER_DIRECTED | ✓ b |
| 3 | Pipeline | a patch 2 profiles / b new seed codes / c no seed | ✓ b |
| 4 | Project | a auto Project 1:1 / b after Approval only / c never auto | ✓ a |
| 5 | Research | a 3 LiteLLM aliases / b 3 TaskRuns / c one model sim | ✓ b |
| 6 | Debate | a Agent zoo / b role nodes / c manual transcript | ✓ b |
| 7 | Proposal | a markdown / b structured JSON+hash / c initiative id only | ✓ b |
| 8 | PSP | a T-Bank / b ЮKassa / c Stripe / d discretion | ✓ a |
| 9 | Pay tools | a mega execute / b create/confirm/refund / c manual link | ✓ b |
| 10 | Pay SoT | a Initiative field / b ledger+Project / c Audit only | ✓ b |
| 11 | Webhook | a Core /payments / b microservice / c polling | ✓ a |
| 12 | Kill pay | a reuse outbound / b disable_payments / c OPA-only | ✓ b |
| 13 | Channels | a new stacks / b extend Protocol / c one outbound.send | ✓ b |
| 14 | Tool ids | a per-channel ids / b channel.send / c fake TG/VK | ✓ a |
| 15 | Websites | a raw webhook POST / b httpx+publish template / c HTML only | ✓ b |
| 16 | Social | a all networks / b generic HTTP profile / c defer | ✓ b |
| 17 | Revenue | a order_value / b confirmed payments / c manual | ✓ b |
| 18 | Threshold | a hardcode / b Settings bps default 2500 / c Ansible only | ✓ b |
| 19 | Aggregate | a new fn / b extend commercial_ai_cost_aggregate / c client-side | ✓ b |
| 20 | Detect | a nightly / b write+tick / c Finance open | ✓ b |
| 21 | Breach | a auto PAUSED / b2 hard-block+Approval / c alert only | ✓ b2 |
| 22 | Proposal | a Approval types only / b Proposal entity / c status only | ✓ b |
| 23 | autonomous_pipeline | a wizard allow / b system path only / c Owner UI | ✓ b |
| 24 | Child | a always CLIENT_DELIVERY Initiative / b stage-only / c Owner choose | ✓ a (user explicit) |
| 25 | Finance | a HTML no UI-SPEC / b UI-SPEC+finance.html / c embed initiatives | ✓ b |
| 26 | Finance data | a REST / b gatewayExecute only / c mix | ✓ b |
| 27 | Empty metrics | a hide / b show 0 / c fake | ✓ b |
| 28 | Dogfood start | a INTERNAL_CAPABILITY / b commercial loop / c manual Task | ✓ b |
| 29 | Dogfood merge | a auto-merge / b Owner Approval / c canary DoD | ✓ b |
| 30 | Live CI | a every PR / b opt-in smoke / c docs only | ✓ b |
| 31 | Refund limit | a 0→always Approval / b small Settings default / c unlimited | ✓ b |
| 32 | Pay idempotency | a none / b Gateway+PSP keys / c DB unique only | ✓ b |

**User's choice:** `Все рекомендуемые` + explicit `24a` (same as ★).
**Notes:** Single-list discuss per Owner request; SPEC already locked WHAT.

---

## Claude's Discretion

See CONTEXT.md «Claude's Discretion» — T-Bank wire details, metric formulas at zero, Alembic names, refund default minor, social config keys, orchestrator↔stage mapping.

## Deferred Ideas

- 999.3 contract/billing depth
- Second coding runtime / new workers
- Real PSP refund path
- Full FB+IG+X first-class social suite


## Amendment (2026-09-25)

- **PSP:** Tochka → **T-Bank (Т-Банк)**. D-08 and all payment artifacts updated; secrets keys `tbank_*`.
