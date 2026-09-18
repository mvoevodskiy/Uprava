# Phase 2: Governance kernel (M1) - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-09-18
**Phase:** 2-Governance kernel (M1)
**Areas discussed:** OPA runtime, protected actions, Approval UX, policy SoT, transport revisit, Web UI depth, §22 encoding, OPA-down alert, permission lifecycle

---

## OPA placement

| Option | Description | Selected |
|--------|-------------|----------|
| Sidecar on uprava-core | Share API lifecycle | |
| Separate service on uprava-core | Own lifecycle | ✓ |
| In-process Rego | No separate OPA | |

**User's choice:** Separate service (1b)

---

## Core ↔ OPA transport

| Option | Description | Selected |
|--------|-------------|----------|
| HTTP REST | Native OPA API | ✓ (final) |
| gRPC | Initially chosen, then reverted | initially ✓ then dropped |

**User's choice:** First 2b gRPC; after clarifying OPA win → **HTTP** (no material gRPC benefit for OPA decisions).

---

## OPA unavailable

| Option | Description | Selected |
|--------|-------------|----------|
| Fail closed deny | Spec §43 | ✓ |
| + audit/alert | Explicit signal | ✓ |
| Telegram push | Deferred Phase 6 | |

**User's choice:** 3a+b; later narrowed alert to audit + metric/outbox.

---

## Kill switches vs OPA

| Option | Description | Selected |
|--------|-------------|----------|
| Kill before OPA only | | |
| Kill as OPA input only | | |
| Both hard kill + policy flags | | ✓ |

**User's choice:** 4c

---

## Protected action set / matrix

| Option | Description | Selected |
|--------|-------------|----------|
| Minimal 2–4 actions | | |
| Full §22 as data | | ✓ |
| Minimal + stub matrix | | |

**User's choice:** 5b; encoding **DB rows**; manager/CFO → Owner in M1.

---

## Capabilities

| Option | Description | Selected |
|--------|-------------|----------|
| actor.capabilities day one | | ✓ |
| Later with Gateway | | |

**User's choice:** 7a

---

## Approval UX

| Option | Description | Selected |
|--------|-------------|----------|
| API only | | |
| API + minimal Web UI | | ✓ |
| + card detail | action/resource/constraints | ✓ |

**User's choice:** 8b; then “ещё карточка”, same Owner Bearer.

---

## Approval ↔ Task FSM

| Option | Description | Selected |
|--------|-------------|----------|
| Explicit approve→RUNNING / reject→FAILED | | |
| Entity-only demo path | | |
| You decide (spec §45 + FSM) | | ✓ |

**User's choice:** 9c → Claude: Approve→RUNNING, Reject→FAILED, Approval SoT + optimistic lock.

---

## Expiry / approvers

| Option | Description | Selected |
|--------|-------------|----------|
| Mandatory expires_at + EXPIRED | | ✓ |
| Owner + required_actor stubs | | ✓ |

**User's choice:** 10a, 11b

---

## Policy SoT / updates

| Option | Description | Selected |
|--------|-------------|----------|
| Rego-in-repo SoT | | |
| DB policy_versions SoT | | ✓ |
| PR/redeploy now, hot-reload later | | ✓ |

**User's choice:** 12b, 13c

---

## Safe allow / non-protected

| Option | Description | Selected |
|--------|-------------|----------|
| Small in-OPA safe allow (14b) | | initially |
| Empty in-OPA allow; health/read non-protected (5.4d) | | ✓ final |

**User's choice:** Corrected from 14b/5.4b to **5.4d**.

---

## Permission lifecycle

| Option | Description | Selected |
|--------|-------------|----------|
| Promote Approve → scoped always-allow (Owner+audit) | | ✓ 5.1c |
| Revoke via API/UI + policy_versions trail | | ✓ 5.2c |
| New action types: code/migration/seed only in M1 | | ✓ 5.3c |

**User's choice:** 5.1c, 5.2c, 5.3c

---

## Claude's Discretion

- Approval ↔ Task FSM transitions (user selected “you decide”)
- Exact governance table DDL aligned to Tech Spec package names

## Deferred Ideas

- Telegram approvals — Phase 6
- Tool Gateway — Phase 4
- Hot-reload policies — post-M1
- Runtime action-type registration — post-M1
- gRPC to OPA — not planned
