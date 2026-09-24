"""CEO Chat Gateway/Runtime (SPEC-13 / D-14/D-15).

Plan 06-09: persistence helpers + Gateway list/send via runtime.start|resume.
"""

from __future__ import annotations

import os
import uuid
from typing import Any
from unittest.mock import AsyncMock, patch

import httpx
import pytest
from httpx import ASGITransport, AsyncClient

os.environ.setdefault("OWNER_API_TOKEN", "dev-owner-token")
os.environ.setdefault(
    "DATABASE_URL", "postgresql+asyncpg://uprava:uprava@127.0.0.1:5434/uprava"
)
os.environ.setdefault(
    "DATABASE_URL_SYNC",
    "postgresql+psycopg://uprava:uprava@127.0.0.1:5434/uprava",
)
os.environ.setdefault("REDIS_URL", "redis://127.0.0.1:6381/0")
os.environ["DISABLE_ALL_EXTERNAL_WRITES"] = "false"
os.environ["DISABLE_FINANCIAL_ACTIONS"] = "false"
os.environ["DISABLE_WORKERS"] = "false"
os.environ["DISABLE_SELF_MODIFICATION"] = "false"
os.environ["DISABLE_PRODUCTION_DEPLOY"] = "false"
os.environ["DISABLE_OUTBOUND_NETWORK"] = "false"

from apps.api.deps import get_opa_client, get_policy_service
from apps.api.main import create_app
from apps.api.settings import Settings, get_settings
from domain.tools.registry import reset_registry_for_tests
from governance.policy_client import OpaClient
from governance.policy_service import PolicyService
from orchestration.runtime.protocol import RunHandle
from orchestration.runtime.service import reset_runtime_service_for_tests
from storage.db.session import get_session_factory
from tests.conftest import gateway_execute, issue_agent_token


def _settings(**overrides: Any) -> Settings:
    get_settings.cache_clear()
    base = dict(
        disable_all_external_writes=False,
        disable_financial_actions=False,
        disable_workers=False,
        disable_self_modification=False,
        disable_production_deploy=False,
        disable_outbound_network=False,
        owner_api_token="dev-owner-token",
        opa_url="http://opa.test",
        external_read_mode="fixture",
    )
    base.update(overrides)
    return Settings(**base)


async def _gateway_app(settings: Settings, opa_mock_transport, opa_mode: str = "allow"):
    opa_http = httpx.AsyncClient(
        transport=opa_mock_transport(opa_mode), base_url="http://opa.test"
    )
    svc = PolicyService(settings=settings, http_client=opa_http)
    opa = OpaClient(settings=settings, http_client=opa_http)
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_policy_service] = lambda: svc
    app.dependency_overrides[get_opa_client] = lambda: opa
    return app, opa_http


@pytest.mark.asyncio
async def test_ceo_chat_append_message_list_messages_persist():
    """append_message then list_messages returns chronological owner/agent turns (D-15)."""
    from domain.channels import ceo_chat

    factory = get_session_factory()
    async with factory() as session:
        await ceo_chat.append_message(session, role="owner", body="hello from owner")
        await ceo_chat.append_message(session, role="agent", body="hello from agent")
        await session.commit()

        messages = await ceo_chat.list_messages(session, limit=50)
    assert len(messages) >= 2
    roles = [m["role"] for m in messages[-2:]]
    bodies = [m["body"] for m in messages[-2:]]
    assert roles == ["owner", "agent"]
    assert bodies == ["hello from owner", "hello from agent"]
    assert all("id" in m and "created_at" in m for m in messages[-2:])


@pytest.mark.asyncio
async def test_ceo_chat_ensure_session_stable_task_id():
    """ensure_session returns stable task_id with metadata.ceo_chat=true."""
    from domain.channels import ceo_chat
    from storage.db.models import Agent, Task

    # Ensure at least one active CEO agent exists (reuse or seed via ensure_session).
    agent_id, _token = await issue_agent_token(agent_name=f"ceo-{uuid.uuid4().hex[:8]}")
    factory = get_session_factory()
    async with factory() as session:
        agent = await session.get(Agent, agent_id)
        assert agent is not None
        agent.role = "ceo"
        await session.flush()

        task_a = await ceo_chat.ensure_session(session, actor_id="owner")
        await session.commit()
        task_id_a = task_a.id

        task_b = await ceo_chat.ensure_session(session, actor_id="owner")
        await session.commit()
        assert task_b.id == task_id_a
        task = await session.get(Task, task_id_a)
        assert task is not None
        assert task.metadata_json.get("ceo_chat") is True
        assert task.assigned_agent_id is not None
        assigned = await session.get(Agent, task.assigned_agent_id)
        assert assigned is not None
        assert assigned.role == "ceo" or assigned.name == ceo_chat.SYSTEM_CEO_AGENT_NAME


@pytest.mark.asyncio
async def test_ceo_chat_list_send_via_gateway(opa_mock_transport):
    """ceo_chat.message.list + send go through Gateway Runtime (D-14)."""
    pytest.skip("M5 Wave 0 stub — unskip in plan 06-09 Task 2")
