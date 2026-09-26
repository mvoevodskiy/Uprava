---
phase: 07-autonomous-commercial-loop
fixed_at: 2026-09-26T12:28:00Z
review_path: .planning/phases/07-autonomous-commercial-loop/07-REVIEW.md
iteration: 1
findings_in_scope: 7
fixed: 7
skipped: 0
status: all_fixed
---

# Phase 7: Code Review Fix Report

**Fixed at:** 2026-09-26T12:28:00Z  
**Source review:** `.planning/phases/07-autonomous-commercial-loop/07-REVIEW.md`  
**Iteration:** 1

**Summary:**
- Findings in scope: 7 (CR-* + WR-*; IN-* skipped by fix_scope)
- Fixed: 7
- Skipped: 0

## Fixed Issues

### CR-01: T-Bank Token — `bool` → `"True"` вместо `"true"`

**Files modified:** `integrations/payments/tbank.py`, `tests/unit/test_tbank_token.py`  
**Commit:** `75887a9`  
**Applied fix:** Added `_scalar_str` so booleans serialize as lowercase `true`/`false` in Token concat; unit test asserts digest against PSP-style `"true"`.

### CR-02: Commercial `payment_wait` не передаёт payload `idempotency_key`

**Files modified:** `orchestration/langgraph/commercial/payment_wait.py`  
**Commit:** `9b10da9`  
**Applied fix:** Included `idempotency_key` in Gateway payload for `payment.create_invoice` (D-32), matching the top-level Gateway key.

### CR-03: Over-authority refund bypass через любой `approval_id`

**Files modified:** `domain/payments/service.py`, `domain/tools/executors/payments.py`, `tests/unit/test_payment_refund.py`  
**Commit:** `f1a4886`  
**Status:** fixed: requires human verification  
**Applied fix:** Over-authority path now requires a verified APPROVED approval (`action_type`, `psp_payment_id`, `amount_minor` match). Forged UUID rejected. Executor prefers `approved_approval_id`.

### WR-01: Confirm не сверяет Amount с invoice

**Files modified:** `domain/payments/service.py`  
**Commit:** `268d522`  
**Status:** fixed: requires human verification  
**Applied fix:** `confirm_payment` raises `ValidationError` when Notification `amount_minor` is set and differs from `invoice.amount_minor` (no silent PAID at wrong sum).

### WR-02: Hard-block stop-loss только in-memory Settings

**Files modified:** `domain/economics/stop_loss.py`, `domain/proposals/service.py`, `apps/api/main.py`, `tests/integration/test_stop_loss.py`  
**Commit:** `56a75fb`  
**Status:** fixed: requires human verification  
**Applied fix:** Persist hard-block to Redis; hydrate from open stop-loss Proposal + Redis at Core lifespan; evaluate restores flag after restart; clear path clears Redis too.

### WR-03: Finance UI показывает hard-block только по `agg.breach`

**Files modified:** `domain/initiatives/service.py`, `apps/web/js/finance.js`  
**Commit:** `cfa5f56`  
**Applied fix:** Aggregate now returns `commercial_external_spend_blocked` and `hard_budget_breached`; Finance UI renders hardBlock from those flags (not only ratio `breach`).

### WR-04: Stop-loss после confirm — silent swallow

**Files modified:** `domain/payments/service.py`  
**Commit:** `bc39d47`  
**Applied fix:** Replaced bare `except Exception: pass` with `logger.warning(..., exc_info=True)` after confirm stop-loss evaluate.

## Skipped Issues

None — all in-scope findings were fixed.

---

_Fixed: 2026-09-26T12:28:00Z_  
_Fixer: Claude (gsd-code-fixer)_  
_Iteration: 1_

## Follow-up (orchestrator)

After WR-02, Redis leftover hard-block caused `test_stop_loss_hard_blocks_on_breach` to skip soft_hold.
Fixed in follow-up commit: soft_hold always on breach + test `_settings` clears Redis via `set_commercial_hard_block`.

