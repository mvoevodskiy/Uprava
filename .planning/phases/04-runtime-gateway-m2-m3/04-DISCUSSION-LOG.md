# Phase 4: Runtime & Gateway (M2–M3) - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-09-21
**Phase:** 04-runtime-gateway-m2-m3
**Areas discussed:** Gateway API, Process topology, Owner UI migration, Agent credentials, Runtime execution, OPA↔domain tools, Price table, Idempotency store, Audit, OWNER_DIRECTED prep, §22+Approvals

---

## 1. Gateway API shape

| Q | Options | Selected |
|---|---------|----------|
| 1.1 Contract | (1) POST /gateway/execute ★ (2) REST /gateway/tools/{id} (3) JSON-RPC | ✓ 1 |
| 1.2 Tool ids | (1) initiative.create style ★ (2) path mirror (3) discretion | ✓ 1 |
| 1.3 Versioning | (1) no URL version ★rec was 1 (2) /v1/gateway (3) header | ✓ **2** |
| 1.4 approval_required | (1) sync body ★ (2) 403 (3) long poll | ✓ 1 |

**Notes:** User overrode recommendation on 1.3 → explicit `/v1/gateway/...`.

---

## 2. Process topology

| Q | Options | Selected |
|---|---------|----------|
| 2.1 Gateway home | (1) in-process core ★ (2) separate container (3) on data host | ✓ 1 |
| 2.2 LiteLLM | (1) lib + optional proxy URL ★ (2) mandatory sidecar (3) raw SDKs | ✓ 1 |
| 2.3 Runtime | (1) in-process + PG checkpoint ★ (2) separate worker (3) CLI-only | ✓ 1 |
| 2.4 New compose | (1) none required ★ (2) litellm (3) litellm+runtime | ✓ 1 |

---

## 3. Owner UI migration

| Q | Options | Selected |
|---|---------|----------|
| 3.1 Client | (1) gateway.js ★ (2) apiFetch remap (3) framework rewrite | ✓ 1 |
| 3.2 Mapping | (1) explicit table ★ (2) OpenAPI autogen (3) discretion | ✓ 1 |
| 3.3 Errors | (1) ru.json + Approval link ★ (2) raw JSON (3) toast-only | ✓ 1 |
| 3.4 Idempotency keys | (1) UUID per mutation/read ★ (2) session key (3) reads without key | ✓ 1 |

---

## 4. Agent credentials

| Q | Options | Selected |
|---|---------|----------|
| 4.1 Format | (1) opaque + hash-at-rest ★ (2) JWT (3) mTLS | ✓ 1 |
| 4.2 Binding | (1) per-Agent ★ (2) per-TaskRun (3) shared SA | ✓ 1 |
| 4.3 UX | (1) API tools + UI ★ (2) API only (3) CLI only | ✓ 1 |
| 4.4 Present | (1) Bearer agent token ★ (2) body field (3) mTLS | ✓ 1 |

---

## 5. Runtime execution

| Q | Options | Selected |
|---|---------|----------|
| 5.1 Start | (1) async in-process ★ (2) sync HTTP (3) external queue | ✓ 1 |
| 5.2 Checkpoint | (1) Postgres ★ (2) memory (3) Redis | ✓ 1 |
| 5.3 Task.status | (1) Core via Gateway only ★ (2) Runtime SQL (3) discretion+tests | ✓ 1 |
| 5.4 External read | (1) optional branch ★ (2) always (3) Owner-only manual | ✓ 1 |

---

## 6. OPA ↔ domain tools

| Q | Options | Selected |
|---|---------|----------|
| 6.1 Classification | (1) tool_id + risk_class, not §22 ★ (2) every CRUD=§22 (3) Owner bypass OPA | ✓ 1 |
| 6.2 Seed | (1) Owner allow domain+runtime; Agent limited; deny Owner-only ★ (2) all deny (3) discretion | ✓ 1 |
| 6.3 Reads via OPA | (1) yes R0 ★ (2) bypass after authn (3) Owner bypass) | ✓ 1 |

---

## 7. Price table

| Q | Options | Selected |
|---|---------|----------|
| 7.1 Storage | (1) YAML/JSON + env ★ (2) DB+CRUD (3) hardcoded | ✓ 1 |
| 7.2 Currency | (1) RUB ★ (2) USD+FX (3) multi | ✓ 1 |
| 7.3 Missing price | (1) skip+metric ★ (2) amount=0 (3) fail model) | ✓ 1 |

---

## 8. Idempotency store

| Q | Options | Selected |
|---|---------|----------|
| 8.1 Store | (1) Postgres table ★ (2) Redis (3) memory | ✓ 1 |
| 8.2 TTL | (1) 7 days ★ (2) forever (3) 24h | ✓ 1 |
| 8.3 Concurrent | (1) wait/409 no double exec ★ (2) both exec (3) discretion | ✓ 1 |

---

## 9. Audit Gateway

| Q | Options | Selected |
|---|---------|----------|
| 9.1 Events | (1) pre+post ★ (2) post success only (3) deny only | ✓ 1 |
| 9.2 Payload | (1) redact + hash ★ (2) full always (3) tool_id only | ✓ 1 |

---

## 10. OWNER_DIRECTED prep

| Q | Options | Selected |
|---|---------|----------|
| 10.1 Task create | (1) task.create then runtime.start ★ (2) start auto-creates Task (3) TaskRun-only | ✓ 1 |
| 10.2 TaskRun | (1) start creates TaskRun; re-start 409 ★ (2) separate create (3) discretion | ✓ 1 |

---

## 11. §22 + Approvals

| Q | Options | Selected |
|---|---------|----------|
| 11.1 Approve path | (1) Gateway only; /approvals 410 ★ (2) keep REST (3) dual | ✓ 1 |
| 11.2 Always-allow | (1) keep as Gateway tools ★ (2) remove (3) API only defer UI | ✓ 1 |
| 11.3 approval_required | (1) sync + no side effect + interrupt ★ (2) auto-queue (3) discretion | ✓ 1 |

---

## Claude's Discretion

Listed in CONTEXT.md (tool id spelling details, checkpointer impl, asyncio mechanism, OPA seed row shape, price YAML schema, external-read fixture vs HTTP in CI).

## Deferred Ideas

- Mandatory LiteLLM/runtime compose sidecars
- Redis for idempotency/checkpoints
- JSON-RPC / path-mirrored tool ids
- Full §37 executors, Telegram approvals, coding kernel
