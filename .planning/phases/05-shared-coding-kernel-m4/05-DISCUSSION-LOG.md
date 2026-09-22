# Phase 5: Shared coding kernel (M4+) - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-09-22
**Phase:** 05-shared-coding-kernel-m4
**Mode:** batch `--all` (single list, all gray areas)
**Areas discussed:** Worker Controller, Sandbox/runtimes, Node orch, Jobs/artifacts, Preview/pathGuard, Secrets/GitFlic, Approvals/merge, LangGraph/Gateway tools, Cost, Network/Ansible/observe, Owner UI, Quotas, Testing/UI-SPEC

---

## A. Топология процессов и хостов

| # | Topic | Options | Selected |
|---|--------|---------|----------|
| 1 | WC placement | A remote Docker from core / B in-process / C service on workers + thin client | ✓ C |
| 2 | WC language | A Python / B Python Phase 5 / C Go-Rust | ✓ B |
| 3 | Core↔WC protocol | A HTTPS JSON / B gRPC / C Redis queue only | ✓ A |
| 4 | Workers→Core | A scoped callbacks / B full Gateway Agent / C polling only | ✓ A |

## B. Sandbox / runtime

| # | Topic | Options | Selected |
|---|--------|---------|----------|
| 5 | Container runtime | A Docker Engine / B Podman rootless / C Kata now | ✓ B |
| 6 | Default network_profile | A none / B registry+GitFlic / C full egress | ✓ B |
| 7 | OpenHands packaging | A per-job container / B long-lived daemon / C on core | ✓ A |
| 8 | Stub adapter | A deterministic fixture / B no-op SUCCEEDED / C tests only | ✓ A |

## C. Node orch

| # | Topic | Options | Selected |
|---|--------|---------|----------|
| 9 | Sidecar placement | A workers/staging / B core / C Python-only port | ✓ A |
| 10 | Port strategy | A sidecar+adapters / B copy modules / C full orch SoT | ✓ A |
| 11 | Re-review timing | A Wave 0 RESEARCH / B parallel WC / C after OpenHands | ✓ A |

## D. Jobs / artifacts

| # | Topic | Options | Selected |
|---|--------|---------|----------|
| 12 | Job SoT | A Postgres Data / B workers local DB / C Redis only | ✓ A |
| 13 | TaskRun↔Job | A 0..N via FKs / B 1:1 / C logs only | ✓ A |
| 14 | Artifacts | A Core presign/store / B workers FS / C MR only | ✓ A |
| 15 | Browser | A Playwright+Chromium / B Puppeteer / C curl HTML | ✓ A |

## E. Preview / pathGuard

| # | Topic | Options | Selected |
|---|--------|---------|----------|
| 16 | Preview host | A staging / B workers / C tunnel to core | ✓ A |
| 17 | pathGuard | A workspace enforce / B prompt only / C LSM only | ✓ A |
| 18 | Ports/quota | A pool+quota+TTL / B random / C single preview | ✓ A |

## F. Secrets / GitFlic

| # | Topic | Options | Selected |
|---|--------|---------|----------|
| 19 | Secret bootstrap | A SOPS+SecretReference / B Vault now / C plainenv | ✓ A |
| 20 | Job GitFlic creds | A short-lived inject / B long PAT / C SSH forward | ✓ A |
| 21 | Who creates MR | A trusted adapter / B OpenHands admin / C Owner manual | ✓ A |

## G. Approvals / merge

| # | Topic | Options | Selected |
|---|--------|---------|----------|
| 22 | Auto vs Approval | A OPA stage+action / B Python hardcode / C OpenHands flag | ✓ A |
| 23 | Merge tools | A coding.merge.* + Approval / B reuse §22 / C new table | ✓ A |

## H. LangGraph / Gateway

| # | Topic | Options | Selected |
|---|--------|---------|----------|
| 24 | Coding graph types | A OWNER_DIRECTED+CLIENT_DELIVERY / B all types / C OWNER only | ✓ A |
| 25 | Tool set | A granular coding/browser/preview/merge / B mega-tool / C expose WC | ✓ A |
| 26 | Idempotency | A Phase-4 write semantics / B always new / C dedup task_run only | ✓ A |

## I. Cost

| # | Topic | Options | Selected |
|---|--------|---------|----------|
| 27 | Pricing | A YAML rates / B flat count only / C Owner UI editor | ✓ A |
| 28 | Failed/orphan cost | A partial usage / B SUCCEEDED only / C never | ✓ A |

## J. Network / Ansible / observe

| # | Topic | Options | Selected |
|---|--------|---------|----------|
| 29 | workers↛data | A nftables+test / B no DATABASE_URL only / C VLAN mandatory | ✓ A |
| 30 | Observe stack | A Prom+Grafana+exporters / B full ELK / C netdata only | ✓ A |
| 31 | Provision order | A WC→staging→observe / B all parallel / C observe first | ✓ A |

## K. Owner UI

| # | Topic | Options | Selected |
|---|--------|---------|----------|
| 32 | UI surface | A /ui/coding.html + Approvals / B initiative card only / C API only | ✓ A |
| 33 | Preview in UI | A LAN URL+TTL+Destroy / B logs only / C iframe | ✓ A |
| 34 | i18n | A ru.json / B hardcoded HTML | ✓ A |

## L. Quotas / timing

| # | Topic | Options | Selected |
|---|--------|---------|----------|
| 35 | Lease/orphan | A 30s/90s/30min / B long leases / C orphan on 1 miss | ✓ A |
| 36 | Concurrency | A cap 2–4 / B unlimited / C 1 only | ✓ A |

## M. Testing / UI-SPEC

| # | Topic | Options | Selected |
|---|--------|---------|----------|
| 37 | E2E locus | A CI containers+mock GitFlic / B manual hosts only / C unit only | ✓ A |
| 38 | OpenHands in CI | A stub required; OH lab/opt-in / B OH every CI / C docs only | ✓ A |
| 39 | UI-SPEC | A short UI-SPEC yes / B skip | ✓ A |

**User's choice:** Accepted recommended package in full (`1C`…`39A` / all ★).

**Notes:** No deviations from recommended defaults. Claude discretion left for Alembic naming, Podman vs containerd tie-break, exact port pool if busy, artifact blob backend, mTLS vs shared token.

## Claude's Discretion

See CONTEXT.md «Claude's Discretion» (D-03 token flavor, D-05 runtime tie-break, D-14 store, D-18 pool).

## Deferred Ideas

EDGE public staging; Vault; Kata/gVisor; 2nd worker; AUTONOMOUS full graphs; Telegram notify; job alerts; other forges — see CONTEXT `<deferred>`.
