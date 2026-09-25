"""Actor capability lists for OPA input.actor.capabilities (D-08 / Tech Spec §44)."""

from __future__ import annotations

# M1 Owner stub — full §44 capability set for authenticated Owner Bearer principal.
_OWNER_CAPABILITIES: tuple[str, ...] = (
    "task.create",
    "task.delegate",
    "agent.create",
    "agent.promote",
    "knowledge.read.project",
    "knowledge.write.candidate",
    "tool.external_read",
    "tool.external_write",
    "git.write",
    "worker.execute",
    "deployment.staging",
    "deployment.production_request",
    "policy.propose",
)

# Phase-4 Gateway domain / approval / policy tools (D-22 Owner allow R0/R2).
# Aligned with policies/opa/data/gateway_tools.seed.json — not §22 ACTION_TYPES.
_OWNER_GATEWAY_CAPABILITIES: tuple[str, ...] = (
    "initiative.list",
    "initiative.get",
    "initiative.create",
    "initiative.update",
    "initiative.profile.assign",
    "initiative.stage.toggle",
    "cost.list",
    "cost.create",
    "project.list",
    "project.link_initiative",
    "project.economics.update",
    "task.list",
    "task.get",
    "task.create",
    "task.transition",
    "pipeline_profile.list",
    "economics.commercial_ai_cost.get",
    "settings.commercial_ai_cost_ratio_threshold.get",
    "settings.commercial_ai_cost_ratio_threshold.update",
    "runtime.inspect",
    "runtime.start",
    "runtime.resume",
    "runtime.cancel",
    "approval.list",
    "approval.get",
    "approval.approve",
    "approval.reject",
    "policy.list",
    "policy.always_allow",
    "policy.revoke",
    "agent.list",
    "agent.credential.list",
    "agent.credential.issue",
    "agent.credential.revoke",
    "http.get_allowlisted",
    "gateway.echo",
    "gateway.echo_write",
    "coding.execute",
    "coding.job.get",
    "coding.job.list",
    "coding.job.cancel",
    "browser.execute",
    "preview.create",
    "preview.get",
    "preview.destroy",
    "coding.merge.request",
    "coding.merge.execute",
    # Phase 6 channels (CHAT-03) — Owner Gateway; Agent must NOT get send by default
    "telegram.send",
    "vk.send",
    "channel.status.get",
    "channel.allowlist.list",
    "channel.allowlist.bind_link",
    "channel.allowlist.revoke",
    # Phase 7 payments (D-09) — Owner Gateway; Agent must NOT get payment.* by default
    "payment.create_invoice",
    "payment.confirm",
    "payment.ledger.refund",
    # Phase 7 §16 sales (D-14) — Owner Gateway; Agent must NOT get send by default
    "avito.send",
    "web.publish",
    "marketplace.send",
    "social.send",
    # Phase 7 proposals (D-22/D-26) — Owner Gateway; Agent must NOT get write by default
    "proposal.list",
    "proposal.get",
    "proposal.create",
    "proposal.apply",
    "proposal.execute",
)

# D-22 Agent allowlist: runtime.* + external read + selected reads.
# Explicitly EXCLUDES agent.credential.* and policy.* (Owner-only).
# Pitfall 5 / A5: do NOT add telegram.send, vk.send, payment.*, or §16 sales here.
_AGENT_GATEWAY_CAPABILITIES: tuple[str, ...] = (
    "runtime.inspect",
    "runtime.start",
    "runtime.resume",
    "runtime.cancel",
    "http.get_allowlisted",
    "task.list",
    "task.get",
    "task.transition",
    "gateway.echo",
    # Coding tools when present in agent caps (Phase 5 — mirror D-22)
    "coding.execute",
    "coding.job.get",
    "coding.job.list",
    "coding.job.cancel",
    "browser.execute",
)


def capabilities_for_actor(actor_id: str) -> list[str]:
    """Derive capabilities server-side from authenticated actor_id (T-02-03).

    Never accept a client-supplied capability list. Manager/CFO map to Owner at
    approval resolve (D-07); M1 tokens are Owner-only.
    """
    if actor_id in {"owner", "manager", "cfo"}:
        return list(_OWNER_CAPABILITIES) + list(_OWNER_GATEWAY_CAPABILITIES)
    return []


def capabilities_for_subject(subject: dict[str, str] | object) -> list[str]:
    """Capabilities for Gateway subject (D-21/D-22).

    Owner → full Owner Gateway set; Agent → runtime/external/selected reads only.
    subject.id for agents is the agent_id (D-14); capabilities are type-based.
    """
    if isinstance(subject, dict):
        stype = subject.get("type", "")
        sid = subject.get("id", "")
    else:
        stype = getattr(subject, "type", "")
        sid = getattr(subject, "id", "")
    if stype == "owner":
        return capabilities_for_actor(str(sid) or "owner")
    if stype == "agent":
        return list(_AGENT_GATEWAY_CAPABILITIES)
    return []
