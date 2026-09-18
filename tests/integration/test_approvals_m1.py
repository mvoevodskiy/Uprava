"""Wave 0 stubs: Approvals M1 create / resolve / expire / conflict (D-10–D-13).

Threat: T-02-02 — second resolve with stale version → 409.
Auth (T-02-03): Bearer required — covered when Approval API is wired; stubs assume it.
Unskip when Approval API + Task FSM WAITING_APPROVAL paths land.
"""

from __future__ import annotations

import pytest

SKIP = pytest.mark.skip(reason="M1 Wave 0 stub — unskip in later plan")


@SKIP
@pytest.mark.asyncio
async def test_create_pending_approval_with_expires_at():
    """D-11 / D-12: create Approval PENDING with mandatory expires_at (+ required_actor stubs)."""
    # Expected: POST approval/action request → status=PENDING, expires_at set;
    # Task → WAITING_APPROVAL. Bearer Authorization required.
    raise NotImplementedError("unskip when Approval create API exists")


@SKIP
@pytest.mark.asyncio
async def test_approve_with_version_moves_task_to_running():
    """D-13: approve with matching version → Approval SoT granted; Task WAITING_APPROVAL→RUNNING."""
    raise NotImplementedError("unskip when Approval approve path exists")


@SKIP
@pytest.mark.asyncio
async def test_reject_moves_task_to_failed_with_reason():
    """D-13: reject → Task FAILED + reason persisted in audit."""
    raise NotImplementedError("unskip when Approval reject path exists")


@SKIP
@pytest.mark.asyncio
async def test_second_resolve_returns_409():
    """D-13 / T-02-02: optimistic version conflict on second resolve → HTTP 409."""
    raise NotImplementedError("unskip when Approval version locking exists")


@SKIP
@pytest.mark.asyncio
async def test_past_expires_at_becomes_expired():
    """D-11: past expires_at → status EXPIRED (not silently approvable)."""
    raise NotImplementedError("unskip when Approval expiry worker/check exists")
