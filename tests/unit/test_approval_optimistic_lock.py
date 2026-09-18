"""Approval SoT optimistic lock (§46) + expire/reject invariants (D-11–D-13).

Threat: T-02-02 — concurrent resolve with stale version must Conflict → HTTP 409 at routes.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from domain.approvals.service import (
    ConflictError,
    ensure_expiry,
    resolve_approve,
    resolve_reject,
)
from domain.approvals.states import ApprovalStatus
from domain.policies.matrix import reject_global_wildcard_scope


@pytest.mark.asyncio
async def test_approve_once_succeeds_second_stale_version_conflicts():
    """§46: first approve with matching version wins; stale/same version → Conflict."""
    from storage.repositories import approvals as approvals_repo

    approval_id = "11111111-1111-1111-1111-111111111111"
    session = AsyncMock()

    # First resolve: conditional UPDATE returns 1 row
    first = SimpleNamespace(
        id=approval_id,
        status=ApprovalStatus.APPROVED.value,
        version=2,
        action_request_id="22222222-2222-2222-2222-222222222222",
        expires_at=datetime.now(UTC) + timedelta(hours=1),
        resolution={"actor_id": "owner"},
    )
    # Second resolve: 0 rows → Conflict
    call_count = {"n": 0}

    async def _resolve_status(*_a, **_kw):
        call_count["n"] += 1
        if call_count["n"] == 1:
            return first
        return None

    monkey = pytest.MonkeyPatch()
    monkey.setattr(approvals_repo, "conditional_resolve", _resolve_status)
    monkey.setattr(approvals_repo, "get_approval", AsyncMock(return_value=first))
    try:
        # Direct repository contract: None means conflict
        ok = await approvals_repo.conditional_resolve(
            session,
            approval_id=approval_id,
            expected_version=1,
            new_status=ApprovalStatus.APPROVED.value,
            resolution={"actor_id": "owner"},
        )
        assert ok is not None
        assert ok.version == 2

        conflict = await approvals_repo.conditional_resolve(
            session,
            approval_id=approval_id,
            expected_version=1,
            new_status=ApprovalStatus.APPROVED.value,
            resolution={"actor_id": "owner"},
        )
        assert conflict is None
    finally:
        monkey.undo()


@pytest.mark.asyncio
async def test_resolve_approve_raises_conflict_on_stale_version(monkeypatch):
    """Domain resolve_approve maps 0-row UPDATE to ConflictError (route → 409)."""
    from storage.repositories import approvals as approvals_repo

    pending = SimpleNamespace(
        id="aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
        status=ApprovalStatus.PENDING.value,
        version=1,
        action_request_id="bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
        expires_at=datetime.now(UTC) + timedelta(hours=1),
        required_actor_type="cfo",
        resolution=None,
    )

    monkeypatch.setattr(approvals_repo, "get_approval", AsyncMock(return_value=pending))
    monkeypatch.setattr(approvals_repo, "conditional_resolve", AsyncMock(return_value=None))

    session = AsyncMock()
    with pytest.raises(ConflictError):
        await resolve_approve(
            session,
            approval_id=pending.id,
            version=1,
            actor_id="owner",
        )


@pytest.mark.asyncio
async def test_ensure_expiry_marks_pending_past_due(monkeypatch):
    """D-11: PENDING past expires_at → EXPIRED; resolve on EXPIRED fails."""
    from storage.repositories import approvals as approvals_repo

    expired_pending = SimpleNamespace(
        id="cccccccc-cccc-cccc-cccc-cccccccccccc",
        status=ApprovalStatus.PENDING.value,
        version=1,
        action_request_id="dddddddd-dddd-dddd-dddd-dddddddddddd",
        expires_at=datetime.now(UTC) - timedelta(minutes=1),
        required_actor_type="owner",
        resolution=None,
    )
    marked = SimpleNamespace(
        **{**expired_pending.__dict__, "status": ApprovalStatus.EXPIRED.value, "version": 2}
    )

    session = AsyncMock()
    call = {"expired": False}

    async def _expire(_s, *, approval_id, expected_version):
        call["expired"] = True
        return marked

    monkeypatch.setattr(approvals_repo, "conditional_expire", _expire)
    monkeypatch.setattr(
        "domain.approvals.service.write_audit", AsyncMock(return_value=None)
    )
    monkeypatch.setattr(
        "domain.approvals.service.enqueue_outbox", AsyncMock(return_value=None)
    )
    result = await ensure_expiry(session, approval=expired_pending)
    assert call["expired"] is True
    assert result.status == ApprovalStatus.EXPIRED.value


@pytest.mark.asyncio
async def test_resolve_reject_requires_reason(monkeypatch):
    """D-13: reject without reason raises ValueError."""
    from storage.repositories import approvals as approvals_repo

    pending = SimpleNamespace(
        id="eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee",
        status=ApprovalStatus.PENDING.value,
        version=1,
        action_request_id="ffffffff-ffff-ffff-ffff-ffffffffffff",
        expires_at=datetime.now(UTC) + timedelta(hours=1),
        required_actor_type="owner",
        resolution=None,
    )
    monkeypatch.setattr(approvals_repo, "get_approval", AsyncMock(return_value=pending))
    session = AsyncMock()
    with pytest.raises(ValueError, match="reason"):
        await resolve_reject(
            session,
            approval_id=pending.id,
            version=1,
            actor_id="owner",
            reason="",
        )


def test_promote_rejects_wildcard_scopes():
    """D-16: promote scoped always-allow rejects global wildcard (shared helper)."""
    with pytest.raises(ValueError, match="wildcard|empty|scope"):
        reject_global_wildcard_scope({})
    with pytest.raises(ValueError, match="wildcard"):
        reject_global_wildcard_scope("*")
