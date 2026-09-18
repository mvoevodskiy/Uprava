"""§22 action_type registry + non-protected path allowlist (D-09, D-18)."""

from __future__ import annotations

# Bootstrap §22 seed ids — new action types only via code/migration (D-18).
ACTION_TYPES: frozenset[str] = frozenset(
    {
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
    }
)

# Mutating / external-write class — mirrors policies/opa/uprava/authz.rego
EXTERNAL_WRITE_TOOLS: frozenset[str] = frozenset(
    {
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
    }
)

FINANCIAL_TOOLS: frozenset[str] = frozenset(
    {
        "pricing_test",
        "discount_inside_limit",
        "refund_inside_limit",
        "spend_inside_limit",
        "spend_above_limit",
        "reallocate_capital",
        "launch_new_commercial_project",
    }
)

WORKER_TOOLS: frozenset[str] = frozenset(
    {
        "create_temporary_subagent",
        "replace_weak_subordinate",
    }
)

SELF_MOD_TOOLS: frozenset[str] = frozenset(
    {
        "constitution_change",
        "material_org_restructuring",
    }
)

# Exact path prefixes / paths classified non-protected in Core (D-09) — not Rego.
_NON_PROTECTED_EXACT: frozenset[str] = frozenset(
    {
        "/health/live",
        "/health/ready",
        "/version",
        "/agents",
        "/projects",
        "/audit/events",
    }
)


def is_non_protected_path(path: str) -> bool:
    """Return True if path is allowlisted as non-protected (bypass OPA).

    Mutating /actions/*, approvals resolve, matrix promote/revoke are protected.
    Static /ui/* GET is non-protected in M1.
    """
    normalized = path.split("?", 1)[0].rstrip("/") or "/"
    if normalized in _NON_PROTECTED_EXACT:
        return True
    if normalized.startswith("/ui/") or normalized == "/ui":
        return True
    return False
