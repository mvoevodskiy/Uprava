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


def capabilities_for_actor(actor_id: str) -> list[str]:
    """Derive capabilities server-side from authenticated actor_id (T-02-03).

    Never accept a client-supplied capability list. Manager/CFO map to Owner at
    approval resolve (D-07); M1 tokens are Owner-only.
    """
    if actor_id in {"owner", "manager", "cfo"}:
        return list(_OWNER_CAPABILITIES)
    return []


def capabilities_for_subject(subject: dict[str, str] | object) -> list[str]:
    """Capabilities for Gateway subject (D-21). Agent set lands in plan 04-05.

    Owner → capabilities_for_actor; other types → empty until Agent catalog.
    """
    if isinstance(subject, dict):
        stype = subject.get("type", "")
        sid = subject.get("id", "")
    else:
        stype = getattr(subject, "type", "")
        sid = getattr(subject, "id", "")
    if stype == "owner":
        return capabilities_for_actor(str(sid) or "owner")
    # TODO(04-05): return Agent capability allowlist (runtime.* + external read).
    return []
