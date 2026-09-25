"""Tool Gateway registry — Phase-4 domain executors + remaining stubs (D-02 / SPEC §37)."""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any

from domain.tools.executors.agent_credentials import AGENT_CREDENTIAL_EXECUTORS
from domain.tools.executors.approvals_policies import APPROVAL_POLICY_EXECUTORS
from domain.tools.executors.channels import CHANNELS_EXECUTORS
from domain.tools.executors.coding import CODING_EXECUTORS
from domain.tools.executors.domain_initiatives import DOMAIN_INITIATIVE_EXECUTORS
from domain.tools.executors.domain_projects_tasks import DOMAIN_PROJECT_TASK_EXECUTORS
from domain.tools.executors.external_read import EXTERNAL_READ_EXECUTORS
from domain.tools.executors.payments import PAYMENT_EXECUTORS
from domain.tools.executors.proposals import PROPOSAL_EXECUTORS
from domain.tools.executors.runtime import RUNTIME_EXECUTORS
from domain.tools.executors.section22 import SECTION22_EXECUTORS
from domain.tools.executors.stubs import (
    execute_echo,
    execute_echo_write,
    not_implemented_executor,
)
from domain.tools.responses import GatewayResult
from governance.protected_actions.registry import ACTION_TYPES

Executor = Callable[[Any, dict[str, Any]], Awaitable[GatewayResult]]

# Domain / approvals / policies / agent credentials / runtime / external / §22 — live.
_LIVE_EXECUTORS: dict[str, Executor] = {
    **DOMAIN_INITIATIVE_EXECUTORS,
    **DOMAIN_PROJECT_TASK_EXECUTORS,
    **APPROVAL_POLICY_EXECUTORS,
    **AGENT_CREDENTIAL_EXECUTORS,
    **RUNTIME_EXECUTORS,
    **EXTERNAL_READ_EXECUTORS,
    **SECTION22_EXECUTORS,
    **CODING_EXECUTORS,
    **CHANNELS_EXECUTORS,
    **PAYMENT_EXECUTORS,
    **PROPOSAL_EXECUTORS,
}

# Domain / runtime / approval / policy / agent / cost / project / task /
# pipeline_profile / economics / external — locked prefixes (RESEARCH catalog).
_DOMAIN_READS: tuple[tuple[str, str], ...] = (
    ("initiative.list", "R0"),
    ("initiative.get", "R0"),
    ("cost.list", "R0"),
    ("project.list", "R0"),
    ("task.list", "R0"),
    ("task.get", "R0"),
    ("pipeline_profile.list", "R0"),
    ("economics.commercial_ai_cost.get", "R0"),
    ("settings.commercial_ai_cost_ratio_threshold.get", "R0"),
    ("runtime.inspect", "R0"),
    ("approval.list", "R0"),
    ("approval.get", "R0"),
    ("policy.list", "R0"),
    ("agent.list", "R0"),
    ("agent.credential.list", "R0"),
    ("coding.job.get", "R0"),
    ("coding.job.list", "R0"),
    ("preview.get", "R0"),
    ("channel.status.get", "R0"),
    ("channel.allowlist.list", "R0"),
    ("settings.brief.get", "R0"),
    ("ceo_chat.message.list", "R0"),
    ("ceo_chat.ensure_session", "R0"),
    ("proposal.list", "R0"),
    ("proposal.get", "R0"),
)

_DOMAIN_WRITES: tuple[tuple[str, str], ...] = (
    ("initiative.create", "R2"),
    ("initiative.update", "R2"),
    ("initiative.profile.assign", "R2"),
    ("initiative.stage.toggle", "R2"),
    ("cost.create", "R2"),
    ("project.link_initiative", "R2"),
    ("project.economics.update", "R2"),
    ("task.create", "R2"),
    ("task.transition", "R2"),
    ("runtime.start", "R2"),
    ("runtime.resume", "R2"),
    ("runtime.cancel", "R2"),
    ("approval.approve", "R2"),
    ("approval.reject", "R2"),
    ("policy.always_allow", "R2"),
    ("policy.revoke", "R2"),
    ("agent.credential.issue", "R2"),
    ("agent.credential.revoke", "R2"),
    ("coding.execute", "R2"),
    ("coding.job.cancel", "R2"),
    ("browser.execute", "R2"),
    ("preview.create", "R2"),
    ("preview.destroy", "R2"),
    ("coding.merge.request", "R2"),
    ("coding.merge.execute", "R2"),
    ("telegram.send", "R2"),
    ("vk.send", "R2"),
    ("channel.allowlist.bind_link", "R2"),
    ("channel.allowlist.revoke", "R2"),
    ("settings.brief.update", "R2"),
    ("settings.commercial_ai_cost_ratio_threshold.update", "R2"),
    # Phase 7 payments (D-09 / SPEC-06) — financial R2
    ("payment.create_invoice", "R2"),
    ("payment.confirm", "R2"),
    ("payment.ledger.refund", "R2"),
    # Phase 7 §16 sales outbound (D-14 / SPEC-09..12)
    ("avito.send", "R2"),
    ("web.publish", "R2"),
    ("marketplace.send", "R2"),
    ("social.send", "R2"),
    # Phase 7 proposals (D-22 / SPEC-15) — Approval-gated execute
    ("proposal.create", "R2"),
    ("proposal.apply", "R2"),
    ("proposal.execute", "R2"),
)

_EXTERNAL: tuple[tuple[str, str, bool], ...] = (
    ("http.get_allowlisted", "R1", False),
)

# git.write — still NOT_IMPLEMENTED (later phase).
# telegram.send / vk.send / channel.* live via CHANNELS_EXECUTORS (CHAT-03).
_NOT_IMPLEMENTED_IDS: tuple[str, ...] = (
    "git.write",
)


@dataclass(frozen=True, slots=True)
class ToolSpec:
    """Stable tool metadata (D-02) — ids are dotted names, not URL mirrors."""

    tool_id: str
    risk_class: str  # R0 | R1 | R2
    is_write: bool
    executor: Executor
    enabled: bool = True
    payload_schema: type | None = None


class UnknownToolError(LookupError):
    """tool_id absent from registry → pipeline not_implemented path."""


class ToolRegistry:
    """In-process tool catalog (D-05) — no separate Gateway service."""

    def __init__(self) -> None:
        self._tools: dict[str, ToolSpec] = {}

    def register(self, spec: ToolSpec) -> None:
        self._tools[spec.tool_id] = spec

    def get(self, tool_id: str) -> ToolSpec | None:
        return self._tools.get(tool_id)

    def require(self, tool_id: str) -> ToolSpec:
        spec = self._tools.get(tool_id)
        if spec is None:
            raise UnknownToolError(tool_id)
        return spec

    def __contains__(self, tool_id: str) -> bool:
        return tool_id in self._tools

    def ids(self) -> frozenset[str]:
        return frozenset(self._tools)


_REGISTRY: ToolRegistry | None = None


def _build_registry() -> ToolRegistry:
    reg = ToolRegistry()

    # Smoke tools (pipeline / idempotency unit tests)
    reg.register(
        ToolSpec(
            tool_id="gateway.echo",
            risk_class="R0",
            is_write=False,
            executor=execute_echo,
            enabled=True,
        )
    )
    reg.register(
        ToolSpec(
            tool_id="gateway.echo_write",
            risk_class="R2",
            is_write=True,
            executor=execute_echo_write,
            enabled=True,
        )
    )

    for tool_id, risk in _DOMAIN_READS:
        executor = _LIVE_EXECUTORS.get(tool_id) or not_implemented_executor(tool_id)
        reg.register(
            ToolSpec(
                tool_id=tool_id,
                risk_class=risk,
                is_write=False,
                executor=executor,
                enabled=True,
            )
        )
    for tool_id, risk in _DOMAIN_WRITES:
        executor = _LIVE_EXECUTORS.get(tool_id) or not_implemented_executor(tool_id)
        reg.register(
            ToolSpec(
                tool_id=tool_id,
                risk_class=risk,
                is_write=True,
                executor=executor,
                enabled=True,
            )
        )
    for tool_id, risk, is_write in _EXTERNAL:
        executor = _LIVE_EXECUTORS.get(tool_id) or not_implemented_executor(tool_id)
        reg.register(
            ToolSpec(
                tool_id=tool_id,
                risk_class=risk,
                is_write=is_write,
                executor=executor,
                enabled=True,
            )
        )

    # §22 — tool_id == ACTION_TYPES string (HIGH confidence RESEARCH / D-35)
    for action_type in sorted(ACTION_TYPES):
        executor = _LIVE_EXECUTORS.get(action_type) or not_implemented_executor(action_type)
        reg.register(
            ToolSpec(
                tool_id=action_type,
                risk_class="R2",
                is_write=True,
                executor=executor,
                enabled=True,
            )
        )

    for tool_id in _NOT_IMPLEMENTED_IDS:
        reg.register(
            ToolSpec(
                tool_id=tool_id,
                risk_class="R2",
                is_write=True,
                executor=not_implemented_executor(tool_id),
                enabled=True,
            )
        )

    return reg


def get_registry() -> ToolRegistry:
    """Process-wide ToolRegistry singleton (in-process Gateway — D-05/D-08)."""
    global _REGISTRY
    if _REGISTRY is None:
        _REGISTRY = _build_registry()
    return _REGISTRY


def reset_registry_for_tests() -> None:
    """Clear singleton — tests only."""
    global _REGISTRY
    _REGISTRY = None
