"""Agent credentials: hash-at-rest, per-Agent FK (D-13/D-14), identity resolve (D-16)."""

from __future__ import annotations

import hashlib
import os
import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from fastapi import HTTPException
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy import delete, select

os.environ.setdefault("OWNER_API_TOKEN", "dev-owner-token")
os.environ.setdefault(
    "DATABASE_URL", "postgresql+asyncpg://uprava:uprava@127.0.0.1:5434/uprava"
)
os.environ.setdefault(
    "DATABASE_URL_SYNC",
    "postgresql+psycopg://uprava:uprava@127.0.0.1:5434/uprava",
)

from apps.api.settings import Settings
from domain.tools.executors import agent_credentials as agent_cred_mod
from domain.tools.executors.agent_credentials import (
    execute_agent_credential_issue,
    execute_agent_credential_revoke,
    execute_agent_list,
)
from domain.tools.identity import resolve_gateway_subject
from storage.db.models import Agent, AgentCredential
from storage.db.session import get_session_factory


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


@pytest.mark.asyncio
async def test_issue_returns_plaintext_stores_hash_and_agent_id():
    """D-13/D-14: issue once plaintext; DB has hash + agent_id FK only."""
    factory = get_session_factory()
    name = f"cred-agent-{uuid.uuid4().hex[:8]}"

    async with factory() as session:
        agent = Agent(name=name, role="generic", status="active")
        session.add(agent)
        await session.commit()
        await session.refresh(agent)
        agent_id = agent.id

        ctx = SimpleNamespace(session=session, subject=SimpleNamespace(type="owner", id="owner"))
        result = await execute_agent_credential_issue(ctx, {"agent_id": str(agent_id)})
        assert result.status == "ok", result
        assert result.result is not None
        token = result.result["token"]
        cred_id = result.result["credential_id"]
        assert token and isinstance(token, str)
        assert result.result["agent_id"] == str(agent_id)

        row = await session.get(AgentCredential, uuid.UUID(str(cred_id)))
        assert row is not None
        assert row.agent_id == agent_id
        assert row.status == "active"
        assert row.token_hash == _hash(token)
        assert token not in (row.token_hash or "")
        # plaintext must not appear in any DB text column
        assert row.token_hash != token

        await session.execute(
            delete(AgentCredential).where(AgentCredential.agent_id == agent_id)
        )
        await session.execute(delete(Agent).where(Agent.id == agent_id))
        await session.commit()


@pytest.mark.asyncio
async def test_resolve_agent_bearer_and_revoked_denied():
    """D-16: active Agent Bearer → subject.type=agent; revoked → 401."""
    factory = get_session_factory()
    name = f"id-agent-{uuid.uuid4().hex[:8]}"
    plaintext = f"agt-{uuid.uuid4().hex}"

    async with factory() as session:
        agent = Agent(name=name, role="generic", status="active")
        session.add(agent)
        await session.flush()
        cred = AgentCredential(
            agent_id=agent.id,
            token_hash=_hash(plaintext),
            status="active",
        )
        session.add(cred)
        await session.commit()
        agent_id = agent.id
        cred_id = cred.id

    settings = Settings(owner_api_token="dev-owner-token")
    bearer = HTTPAuthorizationCredentials(scheme="Bearer", credentials=plaintext)

    async with factory() as session:
        subject = await resolve_gateway_subject(
            credentials=bearer, settings=settings, session=session
        )
        assert subject.type == "agent"
        assert subject.id == str(agent_id)

    async with factory() as session:
        ctx = SimpleNamespace(session=session, subject=SimpleNamespace(type="owner", id="owner"))
        revoked = await execute_agent_credential_revoke(
            ctx, {"credential_id": str(cred_id), "agent_id": str(agent_id)}
        )
        assert revoked.status == "ok", revoked
        await session.commit()

    async with factory() as session:
        with pytest.raises(HTTPException) as exc_info:
            await resolve_gateway_subject(
                credentials=bearer, settings=settings, session=session
            )
        assert exc_info.value.status_code == 401

    async with factory() as session:
        await session.execute(
            delete(AgentCredential).where(AgentCredential.agent_id == agent_id)
        )
        await session.execute(delete(Agent).where(Agent.id == agent_id))
        await session.commit()


@pytest.mark.asyncio
async def test_owner_bearer_preferred_over_agent_hash():
    """Deterministic order: exact Owner match first, else Agent hash."""
    settings = Settings(owner_api_token="dev-owner-token")
    bearer = HTTPAuthorizationCredentials(
        scheme="Bearer", credentials="dev-owner-token"
    )
    session = AsyncMock()
    subject = await resolve_gateway_subject(
        credentials=bearer, settings=settings, session=session
    )
    assert subject.type == "owner"
    assert subject.id == "owner"
    session.execute.assert_not_called()


@pytest.mark.asyncio
async def test_agent_list_returns_agents():
    factory = get_session_factory()
    name = f"list-agent-{uuid.uuid4().hex[:8]}"

    async with factory() as session:
        agent = Agent(name=name, role="runner", status="active")
        session.add(agent)
        await session.commit()
        agent_id = agent.id

        ctx = SimpleNamespace(session=session, subject=SimpleNamespace(type="owner", id="owner"))
        result = await execute_agent_list(ctx, {})
        assert result.status == "ok"
        assert result.result is not None
        ids = {item["id"] for item in result.result["items"]}
        assert str(agent_id) in ids

        await session.execute(delete(Agent).where(Agent.id == agent_id))
        await session.commit()


@pytest.mark.asyncio
async def test_issue_requires_agent_id():
    ctx = SimpleNamespace(session=MagicMock(), subject=SimpleNamespace(type="owner", id="owner"))
    result = await execute_agent_credential_issue(ctx, {})
    assert result.status == "deny"
    assert result.code == "validation"


def test_agent_credential_model_has_agent_id_fk():
    assert "agent_id" in AgentCredential.__table__.c
    assert agent_cred_mod is not None
