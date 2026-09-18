"""Wave 0 stubs: Bootstrap §22 matrix seed invariants (D-05, D-07).

Threat: T-02-04 — seed must be full §22 action set, not a wildcard / demo-only slice.
Unskip when approval_matrix seed + Owner mapping are implemented.
"""

from __future__ import annotations

import pytest

SKIP = pytest.mark.skip(reason="M1 Wave 0 stub — unskip in later plan")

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


@SKIP
def test_seed_includes_full_section_22_action_set():
    """D-05: seed includes every Bootstrap §22 action — not a 2–4 row demo slice."""
    # Expected: len(seed_rows) == len(SECTION_22_ACTIONS); every tool/action present.
    # Forbidden: wildcard scope rows or always-allow stubs (T-02-04).
    assert len(SECTION_22_ACTIONS) == 16
    raise NotImplementedError("unskip when matrix seed loader exists")


@SKIP
def test_manager_cfo_required_actor_maps_to_owner_in_m1():
    """D-07: required_actor_type manager/CFO rows resolve to Owner for M1 approval."""
    # Expected: spend_above_limit / create_temporary_subagent / replace_weak_subordinate
    # store manager/CFO as required_actor_type but resolver accepts Owner.
    raise NotImplementedError("unskip when M1 actor-type mapping exists")
