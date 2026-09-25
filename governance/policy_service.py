"""PolicyService — hard-kill → OPA(+kill_flags) → Decision (D-03, D-04, D-08, D-09)."""

from __future__ import annotations

from typing import Any, Protocol

import httpx

from apps.api.settings import Settings
from governance.permissions.capabilities import (
    capabilities_for_actor,
    capabilities_for_subject,
)
from governance.policy_client import Decision, OpaClient, deny
from governance.protected_actions.registry import (
    EXTERNAL_WRITE_TOOLS,
    FINANCIAL_TOOLS,
    OUTBOUND_NETWORK_TOOLS,
    PAYMENT_TOOLS,
    SELF_MOD_TOOLS,
    WORKER_TOOLS,
    is_non_protected_path,
)


class _SubjectLike(Protocol):
    type: str
    id: str


def kill_flags_from_settings(settings: Settings) -> dict[str, bool]:
    """Mirror Settings.disable_* into OPA input.kill_flags (D-04 OPA layer)."""
    return {
        "disable_all_external_writes": settings.disable_all_external_writes,
        "disable_financial_actions": settings.disable_financial_actions,
        "disable_workers": settings.disable_workers,
        "disable_self_modification": settings.disable_self_modification,
        "disable_production_deploy": settings.disable_production_deploy,
        "disable_outbound_network": settings.disable_outbound_network,
        "disable_telegram": settings.disable_telegram,
        "disable_vk": settings.disable_vk,
        "disable_payments": settings.disable_payments,
        # Phase 7 stop-loss hard-block (Q3 / D-21)
        "commercial_external_spend_blocked": settings.commercial_external_spend_blocked,
    }


def hard_kill_applies(settings: Settings, action_type: str) -> bool:
    """Core hard-kill tripwire before any OPA call (D-04 Core layer)."""
    if settings.disable_all_external_writes and action_type in EXTERNAL_WRITE_TOOLS:
        return True
    if settings.disable_financial_actions and action_type in FINANCIAL_TOOLS:
        return True
    if settings.disable_outbound_network and action_type in OUTBOUND_NETWORK_TOOLS:
        return True
    if settings.disable_production_deploy and action_type == "protected_deploy":
        return True
    if settings.disable_self_modification and action_type in SELF_MOD_TOOLS:
        return True
    if settings.disable_workers and action_type in WORKER_TOOLS:
        return True
    # Phase 6 messenger kills (D-18 / CHAT-03) — dedicated before OPA
    if settings.disable_telegram and action_type == "telegram.send":
        return True
    if settings.disable_vk and action_type == "vk.send":
        return True
    # Phase 7 payments kill (D-12) — distinct from disable_financial_actions
    if settings.disable_payments and action_type in PAYMENT_TOOLS:
        return True
    # Phase 7 stop-loss hard-block (D-21 / Q3) — commercial spend + outbound + payments
    if settings.commercial_external_spend_blocked and (
        action_type in FINANCIAL_TOOLS
        or action_type in PAYMENT_TOOLS
        or action_type in OUTBOUND_NETWORK_TOOLS
        or action_type in {"avito.send", "web.publish", "marketplace.send", "social.send"}
    ):
        return True
    return False


class PolicyService:
    """PEP orchestration: non-protected bypass → hard-kill → OPA decide."""

    def __init__(
        self,
        *,
        settings: Settings,
        http_client: httpx.AsyncClient | None = None,
        opa_client: OpaClient | None = None,
    ) -> None:
        self._settings = settings
        if opa_client is not None:
            self._opa = opa_client
        else:
            self._opa = OpaClient(settings=settings, http_client=http_client)

    async def evaluate(
        self,
        actor_id: str,
        action_type: str,
        resource: dict[str, Any],
        environment: str,
        *,
        path: str | None = None,
        risk: str | None = None,
    ) -> Decision:
        """Decide allow/deny for a governed action.

        Order:
        1. Non-protected path → allow without OPA (D-09) — only for classified routes
        2. Hard kill for action class → deny, no OPA (D-04 Core)
        3. Build input with capabilities + kill_flags; call OPA (D-04 OPA / D-08)
        """
        if path is not None and is_non_protected_path(path):
            return Decision(allow=True, approval_required=False, constraints={}, error=None)

        if hard_kill_applies(self._settings, action_type):
            return deny(error="hard_kill")

        caps = capabilities_for_actor(actor_id)
        action: dict[str, Any] = {"tool": action_type}
        if risk is not None:
            action["risk"] = risk

        input_doc: dict[str, Any] = {
            "actor": {"id": actor_id, "capabilities": caps},
            "action": action,
            "resource": resource,
            "environment": environment,
            "kill_flags": kill_flags_from_settings(self._settings),
        }
        return await self._opa.decide(input_doc)

    async def evaluate_tool(
        self,
        subject: _SubjectLike,
        tool_id: str,
        risk_class: str,
        resource: dict[str, Any],
        environment: str,
    ) -> Decision:
        """Gateway tool authz — NEVER uses is_non_protected_path (D-21 / T-04-03).

        OPA input carries action.tool=tool_id, action.risk=R0|R1|R2, and
        subject.type/subject.id. Capabilities are server-derived (T-04-01).
        """
        if hard_kill_applies(self._settings, tool_id):
            return deny(error="hard_kill")

        caps = capabilities_for_subject({"type": subject.type, "id": subject.id})
        input_doc: dict[str, Any] = {
            "actor": {"id": subject.id, "capabilities": caps},
            "subject": {"type": subject.type, "id": subject.id},
            "action": {"tool": tool_id, "risk": risk_class},
            "resource": resource,
            "environment": environment,
            "kill_flags": kill_flags_from_settings(self._settings),
        }
        return await self._opa.decide(input_doc)
