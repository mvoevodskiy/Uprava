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
        # Phase 6 messenger Gateway writes (CHAT-03 / D-18)
        "telegram.send",
        "vk.send",
        # Phase 7 payment Gateway writes (D-09 / D-12 / Pitfall 5)
        "payment.create_invoice",
        "payment.confirm",
        "payment.ledger.refund",
        # Phase 7 §16 sales outbound (D-14 / SPEC-11 / Pitfall 5)
        "avito.send",
        "web.publish",
        "marketplace.send",
        "social.send",
    }
)

# Commercial outbound tools blocked by disable_outbound_network (SPEC-11 / Pitfall 5)
OUTBOUND_NETWORK_TOOLS: frozenset[str] = frozenset(
    {
        "outbound_inside_limit",
        "avito.send",
        "web.publish",
        "marketplace.send",
        "social.send",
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

# Phase 7 dedicated payments kill class (D-12) — not merged into FINANCIAL_TOOLS.
# R0 read `payment.status.get` intentionally excluded so status remains visible
# under disable_payments / commercial_external_spend_blocked (IN-01).
PAYMENT_TOOLS: frozenset[str] = frozenset(
    {
        "payment.create_invoice",
        "payment.confirm",
        "payment.ledger.refund",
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

# Exact paths classified non-protected in Core (D-09) — not Rego.
# Phase 4 Pitfall 1: /agents and /projects REMOVED — domain JSON goes via Gateway+OPA.
# Owner ops continuity (RESEARCH A2): keep /audit/events; /ops/* via prefix below.
# Never list /v1/gateway/execute here — Gateway always evaluates via evaluate_tool.
_NON_PROTECTED_EXACT: frozenset[str] = frozenset(
    {
        "/",
        "/health/live",
        "/health/ready",
        "/version",
        "/audit/events",
    }
)


def is_non_protected_path(path: str) -> bool:
    """Return True if path is allowlisted as non-protected (bypass OPA).

    Mutating /actions/*, approvals resolve, matrix promote/revoke are protected.
    Static /ui/* GET is non-protected. Owner ops: /audit/events + /ops/*.
    Domain /agents|/projects are protected (must not OPA-bypass).
    """
    normalized = path.split("?", 1)[0].rstrip("/") or "/"
    if normalized in _NON_PROTECTED_EXACT:
        return True
    if normalized.startswith("/ui/") or normalized == "/ui":
        return True
    # Owner ops allowlist extension (RESEARCH A2) — not domain JSON CRUD.
    if normalized.startswith("/ops/") or normalized == "/ops":
        return True
    return False
