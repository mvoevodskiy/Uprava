"""Bootstrap §22 matrix seed invariants (D-05, D-07, D-16).

Threat: T-02-04 — seed must be full §22 action set, not a wildcard / demo-only slice.
Threat: T-02-01 — promote_scoped rejects global wildcard scopes.
"""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from domain.policies.matrix import (
    build_opa_matrix_document,
    can_owner_resolve,
    reject_global_wildcard_scope,
)
from domain.policies.seed import SECTION_22_SEED_ROWS, load_seed_definitions
from governance.protected_actions.registry import ACTION_TYPES

# Bootstrap §22 Approval matrix v1 — full action set (no wildcard scopes).
SECTION_22_ACTIONS = (
    "research_inside_task_budget",
    "create_temporary_subagent",
    "replace_weak_subordinate",
    "outbound_inside_limit",
    "pricing_test",
    "discount_inside_limit",
    "refund_inside_limit",
    "spend_inside_limit",
    "spend_above_limit",
    "launch_new_commercial_project",
    "close_project",
    "reallocate_capital",
    "material_org_restructuring",
    "constitution_change",
    "protected_deploy",
    "standard_contract",
)


def test_seed_includes_full_section_22_action_set():
    """D-05: seed includes every Bootstrap §22 action — not a 2–4 row demo slice."""
    defs = load_seed_definitions()
    assert len(SECTION_22_ACTIONS) == 16
    assert len(defs) == len(SECTION_22_ACTIONS)
    assert len(SECTION_22_SEED_ROWS) == len(SECTION_22_ACTIONS)
    assert set(defs) == set(SECTION_22_ACTIONS)
    assert set(defs) == set(ACTION_TYPES)
    # Forbidden: wildcard scope rows or always-allow stubs (T-02-04).
    for action_type, row in defs.items():
        assert row["scope"] == {} or isinstance(row["scope"], dict)
        assert row["scope"] != "*"
        assert row.get("enabled") is True


def test_manager_cfo_required_actor_maps_to_owner_in_m1():
    """D-07: required_actor_type manager/CFO rows resolve to Owner for M1 approval."""
    defs = load_seed_definitions()
    assert defs["create_temporary_subagent"]["required_actor_type"] == "manager"
    assert defs["replace_weak_subordinate"]["required_actor_type"] == "manager"
    assert defs["spend_above_limit"]["required_actor_type"] == "cfo"

    assert can_owner_resolve("owner") is True
    assert can_owner_resolve("manager") is True
    assert can_owner_resolve("cfo") is True
    assert can_owner_resolve("CFO") is True
    assert can_owner_resolve("guest") is False
    assert can_owner_resolve(None) is False


def test_build_opa_matrix_document_shape():
    """OPA Data API document keyed by action_type with Rego-expected fields."""
    rows = [
        SimpleNamespace(
            action_type="spend_above_limit",
            enabled=True,
            autonomous=False,
            approval_required=True,
            required_actor_type="cfo",
            scope={"project_id": "p1"},
        ),
        SimpleNamespace(
            action_type="pricing_test",
            enabled=False,
            autonomous=True,
            approval_required=False,
            required_actor_type=None,
            scope={},
        ),
    ]
    doc = build_opa_matrix_document(rows)
    assert set(doc) == {"spend_above_limit", "pricing_test"}
    assert doc["spend_above_limit"] == {
        "enabled": True,
        "autonomous": False,
        "approval_required": True,
        "required_actor_type": "cfo",
        "scope": {"project_id": "p1"},
    }
    assert doc["pricing_test"]["enabled"] is False


def test_reject_global_wildcard_promote_scope():
    """D-16 / T-02-01: promote helper rejects global allow inputs."""
    with pytest.raises(ValueError, match="wildcard"):
        reject_global_wildcard_scope("*")
    with pytest.raises(ValueError, match="wildcard"):
        reject_global_wildcard_scope({"*": True})
    with pytest.raises(ValueError, match="wildcard|empty|scope"):
        reject_global_wildcard_scope({})
    with pytest.raises(ValueError, match="wildcard|empty|scope"):
        reject_global_wildcard_scope(None)
    # Scoped object is accepted (returns None / no raise).
    reject_global_wildcard_scope({"project_id": "proj-1"})
    reject_global_wildcard_scope({"resource_type": "agent", "resource_id": "a1"})
