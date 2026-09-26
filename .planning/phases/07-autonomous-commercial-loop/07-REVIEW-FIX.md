---
phase: 07-autonomous-commercial-loop
fixed_at: 2026-09-26T12:51:38Z
review_path: .planning/phases/07-autonomous-commercial-loop/07-REVIEW.md
iteration: 1
findings_in_scope: 9
fixed: 2
skipped: 7
status: all_fixed
---

# Phase 7: Code Review Fix Report

**Fixed at:** 2026-09-26T12:51:38Z  
**Source review:** `.planning/phases/07-autonomous-commercial-loop/07-REVIEW.md`  
**Iteration:** 1

**Summary:**
- Findings in scope: 9 (fix_scope=all: CR-* + WR-* + IN-*)
- Fixed this pass: 2 (IN-01, IN-02)
- Skipped: 7 (CR-01..03, WR-01..04 — verified already applied from prior `--fix` pass; not re-committed)
- End state: all findings resolved

## Fixed Issues

### IN-01: `payment.status.get` убивается stop-loss kill

**Files modified:** `governance/protected_actions/registry.py`, `policies/opa/uprava/authz.rego`  
**Commit:** `c1b6e45`  
**Applied fix:** Removed `payment.status.get` from `PAYMENT_TOOLS` / Rego `payment_tools` kill sets so R0 status reads remain allowed under `disable_payments` and `commercial_external_spend_blocked`. Tool stays in Gateway known_tools / seed (R0). Money-path tools (`create_invoice`, `confirm`, `ledger.refund`) stay in the kill set.

### IN-02: Investment не перепроверяет proposal_hash на resume

**Files modified:** `orchestration/langgraph/commercial/orchestrator.py`, `tests/integration/test_commercial_e2e.py`, `tests/integration/test_commercial_sponsored.py`, `tests/integration/test_commercial_research_debate.py`, `tests/integration/test_commercial_dogfood.py`  
**Commit:** `eb3e42e`  
**Status:** fixed: requires human verification  
**Applied fix:** `approval_gate_node` now requires resume `{approved, proposal_hash}` and denies on bare truthy values, missing fields, or hash mismatch vs `state["proposal_hash"]`. Commercial integration tests updated to pass the structured resume payload.

## Skipped Issues

### CR-01: T-Bank Token — `bool` → `"True"` вместо `"true"`

**File:** `integrations/payments/tbank.py:58-69`  
**Reason:** skipped: already fixed  
**Prior commit:** `75887a9`  
**Original issue:** `str(True)` → `"True"` breaks live T-Bank Notification Token.  
**Verified present:** `_scalar_str` lowercase bool serialization + unit test.

### CR-02: Commercial `payment_wait` не передаёт payload `idempotency_key`

**File:** `orchestration/langgraph/commercial/payment_wait.py:48-59`  
**Reason:** skipped: already fixed  
**Prior commit:** `9b10da9`  
**Original issue:** `create_invoice` payload missing `idempotency_key` (D-32).  
**Verified present:** payload includes `idempotency_key`.

### CR-03: Over-authority refund bypass через любой `approval_id`

**File:** `domain/payments/service.py:324-345`  
**Reason:** skipped: already fixed  
**Prior commit:** `f1a4886`  
**Original issue:** bare `approval_id` bypassed over-authority gate without APPROVED check.  
**Verified present:** verified APPROVED approval required for over-authority refund.

### WR-01: Confirm не сверяет Amount с invoice

**File:** `domain/payments/service.py:231-249`  
**Reason:** skipped: already fixed  
**Prior commit:** `268d522`  
**Original issue:** Notification amount mismatch still marked PAID.  
**Verified present:** `ValidationError` on amount mismatch.

### WR-02: Hard-block stop-loss только in-memory Settings

**File:** `domain/economics/stop_loss.py:104-106`  
**Reason:** skipped: already fixed  
**Prior commit:** `56a75fb` (+ follow-up `72435c7`)  
**Original issue:** hard-block lost on Core restart / multi-worker.  
**Verified present:** Redis persist + lifespan hydrate.

### WR-03: Finance UI показывает hard-block только по `agg.breach`

**File:** `apps/web/js/finance.js:317-338`  
**Reason:** skipped: already fixed  
**Prior commit:** `cfa5f56`  
**Original issue:** UI ignored `commercial_external_spend_blocked` / hard budget.  
**Verified present:** aggregate flags + Finance hardBlock render.

### WR-04: Stop-loss после confirm — silent swallow

**File:** `domain/payments/service.py:264-270`  
**Reason:** skipped: already fixed  
**Prior commit:** `bc39d47`  
**Original issue:** `except Exception: pass` hid stop-loss evaluate failures.  
**Verified present:** `logger.warning(..., exc_info=True)`.

---

_Fixed: 2026-09-26T12:51:38Z_  
_Fixer: Claude (gsd-code-fixer)_  
_Iteration: 1_
