"""Wave 0 stubs: governance audit event types (D-03, D-13, policy lifecycle).

Threat: T-audit — allow/deny/unavailable + approval + policy promote/revoke must be auditable.
Unskip when PolicyService / Approvals / policy_versions write audit events.
"""

from __future__ import annotations

import pytest

SKIP = pytest.mark.skip(reason="M1 Wave 0 stub — unskip in later plan")

# Expected audit event type strings (names may stabilize in implementation plans).
GOVERNANCE_AUDIT_TYPES = (
    "opa.allow",
    "opa.deny",
    "opa.unavailable",
    "approval.approved",
    "approval.rejected",
    "policy.promoted",
    "policy.revoked",
)


@SKIP
@pytest.mark.asyncio
async def test_audit_records_opa_allow_deny_unavailable():
    """D-03 / T-audit: audit events for opa allow, deny, and unavailable outcomes."""
    raise NotImplementedError("unskip when PolicyService emits opa.* audit events")


@SKIP
@pytest.mark.asyncio
async def test_audit_records_approval_approved_and_rejected():
    """D-13 / T-audit: approval.approved and approval.rejected audit event types."""
    raise NotImplementedError("unskip when Approval resolve writes audit")


@SKIP
@pytest.mark.asyncio
async def test_audit_records_policy_promoted_and_revoked():
    """Policy lifecycle: policy.promoted / policy.revoked appear in audit trail."""
    assert "policy.promoted" in GOVERNANCE_AUDIT_TYPES
    assert "policy.revoked" in GOVERNANCE_AUDIT_TYPES
    raise NotImplementedError("unskip when policy_versions promote/revoke audits")
