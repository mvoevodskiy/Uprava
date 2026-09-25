# Dogfood M7 — Управа self-mod via commercial loop (SPEC-18 / D-28/D-29)

**Updated:** 2026-09-25 (plan 07-11)  
**Host:** Core (`uprava-core`) + Управа GitLab CE project  
**Absorbs backlog:** **999.2** (closed by Phase 7 — commercial/coding path, not a separate `INTERNAL_CAPABILITY` DoD)

## Purpose

Prove a **runnable** dogfood path: Owner-sponsored (or autonomous) commercial objective → shared coding kernel → GitLab **MR** on the Управа project → **Owner Approval** before merge. Docs alone are insufficient; CI covers the mocked path (`tests/integration/test_commercial_dogfood.py`). Live Owner accept of a real MR remains human UAT.

## Decisions (locked)

| Decision | Lock |
|----------|------|
| D-28 | Dogfood = `OWNER_SPONSORED_COMMERCIAL` or `AUTONOMOUS_COMMERCIAL` with self-mod objective + coding on Управа GitLab — **not** mandatory `INTERNAL_CAPABILITY` |
| D-29 | Merge / ACCEPTANCE / DELIVERY / prod — **Owner Approval**; **no auto-merge** to main |
| SPEC-18 | Phase DoD fails without Owner-accepted MR artifact (ids below) |

## Prerequisites

| Item | Notes |
|------|-------|
| GitLab bot PAT | `gitlab_bot_token` in SOPS / Settings (Core-only; never in job env) |
| Управа `gitlab_project_id` | Numeric project id on GitLab CE |
| Coding workers | `ENABLE_CODING_WORKERS=true`; kills `disable_self_modification` / `disable_workers` off for the run |
| Finance / Approvals UI | Owner can open Approvals for CEO investment + merge gates |
| CI path | MockTransport GitLab — `pytest tests/integration/test_commercial_dogfood.py -q` |

## Runnable steps (live UAT)

1. Create **`OWNER_SPONSORED_COMMERCIAL`** Initiative (or AUTONOMOUS after payment) with thesis/objective containing dogfood / self-mod / Управа.
2. Start Runtime / commercial orchestrator with `skip_opportunity=true` (sponsored) and coding enabled; pass Управа `gitlab_project_id` as dogfood target (`dogfood_gitlab_project_id` on orchestrator / ops wiring).
3. Approve CEO Proposal / investment **Approval** when the graph interrupts.
4. Confirm coding job succeeds and Core trusted adapter creates an **opened MR** on the Управа GitLab project (bot PAT).
5. Confirm a **PENDING** merge Approval exists for stage `ACCEPTANCE` (`coding.merge.request`) — do **not** merge without Owner.
6. Owner reviews MR diff on GitLab → Approves merge Approval in Управа → only then `coding.merge.execute` with `approved_approval_id`.
7. Record acceptance artifact fields in the table below (phase DoD).

## Acceptance table (Owner-accepted MR artifact)

Phase 7 dogfood DoD **fails** if any required field is blank after live UAT.

| Field | Required | Example / where to find | Recorded value |
|-------|----------|-------------------------|----------------|
| **MR id** (`mr_iid` or full URL) | yes | GitLab `…/-/merge_requests/<iid>` | |
| **Initiative id** | yes | Owner Initiatives / dogfood Initiative UUID | |
| **Task id** | yes | Coding / Task linked to dogfood Initiative | |
| **Approval id** | yes | Approvals UI — merge gate for ACCEPTANCE (D-29) | |
| GitLab project id | recommended | Управа CE project | |
| Job id | optional | `coding.execute` result | |
| Auto-merge used? | must be **no** | Deny if merge without Owner Approval | no |

## CI verification (not a substitute for live Owner accept)

```bash
cd /home/mvoevodskiy/Projects/uprava
.venv/bin/pytest tests/integration/test_commercial_dogfood.py -q
```

Expected: green; asserts MR + Initiative + Task + Approval linkage and that ACCEPTANCE `coding.merge.execute` without Approval returns `approval_required` (GitLab merge not called).

## Threat notes

| Threat | Mitigation |
|--------|------------|
| Auto-merge to main | Owner Approval required; dogfood path never calls merge without Approval |
| Tampered dogfood objective | Same Gateway / coding OPA path as Phase 5 |

## Related

- `docs/ops/payments-m7.md` — payments / dual smoke (AUTONOMOUS may require paid Project before DELIVERY)
- `orchestration/langgraph/commercial/dogfood.py` — `run_dogfood_coding_mr`
- Backlog **999.2** — absorbed/closed by this phase (see `.planning/ROADMAP.md`)
