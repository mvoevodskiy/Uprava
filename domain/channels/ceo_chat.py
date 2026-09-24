"""CEO Chat session + message persistence (SPEC-13 / D-14/D-15).

Singleton Task with metadata.ceo_chat=true on OWNER_DIRECTED; turns in
ceo_chat_messages. Never import LiteLLM — model path is Gateway/Runtime only.
"""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from storage.db.models import Agent, AgentCredential, CeoChatMessage, Initiative, Project, Task

CEO_CHAT_META_KEY = "ceo_chat"
SYSTEM_CEO_AGENT_NAME = "uprava-ceo"
SYSTEM_CEO_AGENT_ROLE = "ceo"
CEO_TASK_TITLE = "CEO Chat"
CEO_PROJECT_NAME = "CEO Chat"
CEO_INITIATIVE_NAME = "CEO Chat"


class CeoChatError(Exception):
    """Fail-closed CEO Chat bootstrap / persistence error."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def _message_dict(row: CeoChatMessage) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "role": row.role,
        "body": row.body,
        "task_run_id": str(row.task_run_id) if row.task_run_id else None,
        "created_at": row.created_at.isoformat() if row.created_at else None,
    }


async def find_ceo_agent(session: AsyncSession) -> Agent | None:
    """Prefer active role=ceo with credential, else any ceo / system name."""
    result = await session.execute(
        select(Agent)
        .join(
            AgentCredential,
            AgentCredential.agent_id == Agent.id,
        )
        .where(
            Agent.role == SYSTEM_CEO_AGENT_ROLE,
            Agent.status == "active",
            AgentCredential.status == "active",
        )
        .order_by(Agent.created_at)
        .limit(1)
    )
    agent = result.scalar_one_or_none()
    if agent is not None:
        return agent
    result = await session.execute(
        select(Agent)
        .where(Agent.role == SYSTEM_CEO_AGENT_ROLE, Agent.status == "active")
        .order_by(Agent.created_at)
        .limit(1)
    )
    agent = result.scalar_one_or_none()
    if agent is not None:
        return agent
    result = await session.execute(
        select(Agent).where(Agent.name == SYSTEM_CEO_AGENT_NAME, Agent.status == "active")
    )
    return result.scalar_one_or_none()


async def resolve_ceo_agent(session: AsyncSession, *, seed_if_missing: bool = True) -> Agent:
    """Reuse CEO/default agent or seed documented system Agent (Open Q3).

    Fail closed if still missing after optional seed (no LiteLLM bypass).
    Always ensures an active AgentCredential exists (Runtime D-14 gate).
    """
    agent = await find_ceo_agent(session)
    if agent is not None:
        await ensure_ceo_agent_credential(session, agent)
        return agent
    if not seed_if_missing:
        raise CeoChatError(
            "ceo_chat.agent_missing",
            "CEO agent is not configured (expected role=ceo or name=uprava-ceo)",
        )
    agent = Agent(
        name=SYSTEM_CEO_AGENT_NAME,
        role=SYSTEM_CEO_AGENT_ROLE,
        status="active",
        metadata_json={"system": True, "ceo_chat": True},
    )
    session.add(agent)
    await session.flush()
    await ensure_ceo_agent_credential(session, agent)
    return agent


async def agent_has_active_credential(session: AsyncSession, agent_id: uuid.UUID) -> bool:
    result = await session.execute(
        select(AgentCredential.id).where(
            AgentCredential.agent_id == agent_id,
            AgentCredential.status == "active",
        )
    )
    return result.scalar_one_or_none() is not None


async def ensure_ceo_agent_credential(session: AsyncSession, agent: Agent) -> None:
    """Ensure system CEO Agent has an active credential row (D-14).

    Runtime only checks that a row exists — plaintext is not needed after issue.
    """
    if await agent_has_active_credential(session, agent.id):
        return
    import secrets

    from domain.tools.executors.agent_credentials import hash_agent_token

    plaintext = secrets.token_urlsafe(32)
    session.add(
        AgentCredential(
            agent_id=agent.id,
            token_hash=hash_agent_token(plaintext),
            status="active",
        )
    )
    await session.flush()


async def find_ceo_task(session: AsyncSession) -> Task | None:
    result = await session.execute(
        select(Task)
        .where(Task.metadata_json.contains({CEO_CHAT_META_KEY: True}))
        .order_by(Task.created_at)
        .limit(1)
    )
    return result.scalar_one_or_none()


async def ensure_session(session: AsyncSession, *, actor_id: str = "owner") -> Task:
    """Create or reuse singleton CEO Chat Task (metadata.ceo_chat=true).

    Raises CeoChatError if no CEO agent can be resolved (fail closed).
    """
    del actor_id  # reserved for audit callers
    agent = await resolve_ceo_agent(session)
    existing = await find_ceo_task(session)
    if existing is not None:
        needs_reassign = existing.assigned_agent_id is None
        if not needs_reassign and existing.assigned_agent_id is not None:
            if not await agent_has_active_credential(session, existing.assigned_agent_id):
                # Prefer a credentialed CEO agent when the session agent is bare.
                needs_reassign = await agent_has_active_credential(session, agent.id)
        if needs_reassign:
            existing.assigned_agent_id = agent.id
            await session.flush()
        return existing

    init = Initiative(
        name=CEO_INITIATIVE_NAME,
        initiative_type="OWNER_DIRECTED",
        status="active",
    )
    session.add(init)
    await session.flush()
    project = Project(name=CEO_PROJECT_NAME, initiative_id=init.id)
    session.add(project)
    await session.flush()
    task = Task(
        project_id=project.id,
        title=CEO_TASK_TITLE,
        assigned_agent_id=agent.id,
        status="CREATED",
        metadata_json={CEO_CHAT_META_KEY: True},
    )
    session.add(task)
    await session.flush()
    return task


async def append_message(
    session: AsyncSession,
    *,
    role: str,
    body: str,
    task_run_id: uuid.UUID | None = None,
) -> CeoChatMessage:
    """Persist one CEO Chat turn (role owner|agent)."""
    if role not in {"owner", "agent"}:
        raise CeoChatError("ceo_chat.invalid_role", f"role must be owner|agent, got {role!r}")
    text = str(body or "").strip()
    if not text:
        raise CeoChatError("ceo_chat.empty_body", "message body is required")
    row = CeoChatMessage(role=role, body=text, task_run_id=task_run_id)
    session.add(row)
    await session.flush()
    return row


async def list_messages(
    session: AsyncSession,
    *,
    limit: int = 100,
) -> list[dict[str, Any]]:
    """Return chronological CEO Chat history (D-15)."""
    lim = max(1, min(int(limit or 100), 500))
    result = await session.execute(
        select(CeoChatMessage).order_by(CeoChatMessage.created_at.asc()).limit(lim)
    )
    rows = list(result.scalars().all())
    return [_message_dict(r) for r in rows]
