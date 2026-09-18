"""Wave 0 stubs: PolicyService decision parsing / default-deny (D-03).

Threat: T-02-01 / T-default-deny — missing `result` or empty body must never allow.
Unskip when governance.policy_client (or PolicyService) is implemented.
"""

from __future__ import annotations

import pytest

SKIP = pytest.mark.skip(reason="M1 Wave 0 stub — unskip in later plan")


@SKIP
def test_parse_allow_decision():
    """D-03: OPA body with result.allow=true → Decision(allow=True, approval_required=…)."""
    # Expected: PolicyService maps {"result": {"allow": True, "approval_required": False,
    # "constraints": {}}} → {"allow": True, "approval_required": False, "constraints": {}}
    raise NotImplementedError("unskip when PolicyService.parse_decision exists")


@SKIP
def test_missing_result_is_deny():
    """D-03 / default-deny: missing or undefined `result` → deny with _error=opa_undefined."""
    # Expected: body {} or {"result": None} → allow=False, _error in {"opa_undefined"}
    raise NotImplementedError("unskip when PolicyService handles undefined result")


@SKIP
def test_empty_body_never_allow():
    """D-03 / T-02-01: empty HTTP body must never be treated as allow (fail-open regression)."""
    # Expected: b"" / whitespace → deny, never allow=True
    raise NotImplementedError("unskip when PolicyService rejects empty bodies")
