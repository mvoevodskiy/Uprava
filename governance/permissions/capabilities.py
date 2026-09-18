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
