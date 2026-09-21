"""Gateway executors for agent.list / agent.credential.issue|revoke (D-13..D-16).

D-14: every credential row sets agent_id FK → core.agents. Runtime (04-07)
must use the credential belonging to the Task's agent — not a shared global token.
"""

from __future__ import annotations

import hashlib
import secrets
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select

from apps.api.schemas import AgentOut
from domain.tools.executors._errors import not_found, require_uuid, validation_error
from domain.tools.responses import GatewayResult, ok
from storage.db.models import Agent, AgentCredential


def hash_agent_token(token: str) -> str:
    """SHA-256 hex digest of opaque Bearer token (D-13) — never store plaintext."""
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _agent_dict(agent: Agent) -> dict[str, Any]:
    return AgentOut.model_validate(agent).model_dump(mode="json")


async def execute_agent_list(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "agent.list"
    result = await ctx.session.execute(select(Agent).order_by(Agent.created_at))
    rows = list(result.scalars().all())
    return ok(tool_id, {"items": [_agent_dict(a) for a in rows]})


async def execute_agent_credential_issue(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    """Issue opaque token once; persist hash + agent_id only (D-13/D-14/D-15)."""
    tool_id = "agent.credential.issue"
    agent_id, err = require_uuid(tool_id, payload.get("agent_id"), field="agent_id")
    if err:
        return err

    agent = await ctx.session.get(Agent, agent_id)
    if agent is None:
        return not_found(tool_id, "Agent not found")

    plaintext = secrets.token_urlsafe(32)
    row = AgentCredential(
        agent_id=agent_id,
        token_hash=hash_agent_token(plaintext),
        status="active",
    )
    ctx.session.add(row)
    await ctx.session.flush()
    await ctx.session.commit()

    return ok(
        tool_id,
        {
            "credential_id": str(row.id),
            "agent_id": str(agent_id),
            "token": plaintext,  # one-time reveal; audit redacts key "token"
            "status": "active",
        },
    )


async def execute_agent_credential_revoke(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    """Revoke credential scoped to agent_id (D-14/D-15)."""
    tool_id = "agent.credential.revoke"
    cred_id, err = require_uuid(tool_id, payload.get("credential_id"), field="credential_id")
    if err:
        return err
    agent_id, err = require_uuid(tool_id, payload.get("agent_id"), field="agent_id")
    if err:
        return err

    row = await ctx.session.get(AgentCredential, cred_id)
    if row is None or row.agent_id != agent_id:
        return not_found(tool_id, "Credential not found for agent")

    if row.status == "revoked":
        return ok(
            tool_id,
            {
                "credential_id": str(row.id),
                "agent_id": str(agent_id),
                "status": "revoked",
            },
        )

    row.status = "revoked"
    row.revoked_at = datetime.now(UTC)
    await ctx.session.flush()
    await ctx.session.commit()
    return ok(
        tool_id,
        {
            "credential_id": str(row.id),
            "agent_id": str(agent_id),
            "status": "revoked",
        },
    )


async def execute_agent_credential_list(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    """List credentials for an agent (no plaintext) — used by Owner UI / tests."""
    tool_id = "agent.credential.list"
    agent_id, err = require_uuid(tool_id, payload.get("agent_id"), field="agent_id")
    if err:
        return err

    agent = await ctx.session.get(Agent, agent_id)
    if agent is None:
        return not_found(tool_id, "Agent not found")

    result = await ctx.session.execute(
        select(AgentCredential)
        .where(AgentCredential.agent_id == agent_id)
        .order_by(AgentCredential.created_at)
    )
    rows = list(result.scalars().all())
    items = [
        {
            "credential_id": str(r.id),
            "agent_id": str(r.agent_id),
            "status": r.status,
            "created_at": r.created_at.isoformat() if r.created_at else None,
            "revoked_at": r.revoked_at.isoformat() if r.revoked_at else None,
        }
        for r in rows
    ]
    return ok(tool_id, {"items": items})


# Bind after defs for registry import.
AGENT_CREDENTIAL_EXECUTORS = {
    "agent.list": execute_agent_list,
    "agent.credential.list": execute_agent_credential_list,
    "agent.credential.issue": execute_agent_credential_issue,
    "agent.credential.revoke": execute_agent_credential_revoke,
}
