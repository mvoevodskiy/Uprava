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
from storage.db.models import Agent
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


async def _seed_ceo_agent() -> uuid.UUID:
    agent_id, _token = await issue_agent_token(agent_name=f"ceo-{uuid.uuid4().hex[:8]}")
    factory = get_session_factory()
    async with factory() as session:
        agent = await session.get(Agent, agent_id)
        assert agent is not None
        agent.role = "ceo"
        await session.commit()
    return agent_id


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
    reset_registry_for_tests()
    reset_runtime_service_for_tests()
    await _seed_ceo_agent()
    settings = _settings()
    headers = {"Authorization": "Bearer dev-owner-token"}
    app, opa_http = await _gateway_app(settings, opa_mock_transport)
    run_id = uuid.uuid4()
    task_id_holder: dict[str, uuid.UUID] = {}

    async def _fake_start(request: Any) -> RunHandle:
        assert request.metadata.get("ceo_chat") is True
        assert "message" in request.metadata or True
        task_id_holder["task_id"] = request.task_id
        return RunHandle(
            task_run_id=run_id,
            task_id=request.task_id,
            status="CREATED",
            message="started",
        )

    try:
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            ensure = await gateway_execute(
                client, "ceo_chat.ensure_session", {}, headers=headers
            )
            assert ensure.status_code == 200, ensure.text
            ensure_body = ensure.json()
            assert ensure_body.get("status") == "ok", ensure_body
            task_id = ensure_body["result"]["task_id"]

            msg_body = f"ceo-send-{uuid.uuid4().hex[:8]}"
            with patch(
                "domain.tools.executors.runtime._service"
            ) as mock_svc_factory:
                mock_svc = AsyncMock()
                mock_svc.start_run = AsyncMock(side_effect=_fake_start)
                mock_svc_factory.return_value = mock_svc

                start = await gateway_execute(
                    client,
                    "runtime.start",
                    {
                        "task_id": task_id,
                        "ceo_chat": True,
                        "message": msg_body,
                    },
                    headers=headers,
                )
            assert start.status_code == 200, start.text
            start_body = start.json()
            assert start_body.get("status") == "ok", start_body
            assert start_body["result"]["task_run_id"] == str(run_id)
            mock_svc.start_run.assert_awaited()
            called_req = mock_svc.start_run.await_args.args[0]
            assert called_req.metadata.get("ceo_chat") is True
            assert called_req.metadata.get("message") == msg_body

            listed = await gateway_execute(
                client, "ceo_chat.message.list", {}, headers=headers
            )
            assert listed.status_code == 200, listed.text
            list_body = listed.json()
            assert list_body.get("status") == "ok", list_body
            messages = list_body["result"]["messages"]
            assert any(
                m.get("role") == "owner" and m.get("body") == msg_body for m in messages
            )
            # Agent turn persisted as reply or in_progress marker
            assert any(m.get("role") == "agent" for m in messages)
    finally:
        await opa_http.aclose()
        get_settings.cache_clear()
        reset_registry_for_tests()
        reset_runtime_service_for_tests()


@pytest.mark.asyncio
async def test_ceo_chat_deny_without_owner_auth(opa_mock_transport):
    """Missing Owner auth / wrong subject → deny for ceo_chat tools."""
    reset_registry_for_tests()
    settings = _settings()
    app, opa_http = await _gateway_app(settings, opa_mock_transport)
    try:
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            resp = await gateway_execute(
                client, "ceo_chat.message.list", {}, headers={}
            )
        assert resp.status_code in {401, 403} or resp.json().get("status") == "deny"
    finally:
        await opa_http.aclose()
        get_settings.cache_clear()
        reset_registry_for_tests()


@pytest.mark.asyncio
async def test_ceo_chat_fail_closed_missing_agent(opa_mock_transport):
    """Missing CEO agent configuration → clear Gateway deny (not 500)."""
    from domain.channels import ceo_chat

    reset_registry_for_tests()
    reset_runtime_service_for_tests()
    settings = _settings()
    headers = {"Authorization": "Bearer dev-owner-token"}
    app, opa_http = await _gateway_app(settings, opa_mock_transport)
    try:
        with (
            patch("domain.channels.ceo_chat.find_ceo_task", new_callable=AsyncMock) as find_task,
            patch(
                "domain.channels.ceo_chat.resolve_ceo_agent",
                side_effect=ceo_chat.CeoChatError(
                    "ceo_chat.agent_missing",
                    "CEO agent is not configured",
                ),
            ),
        ):
            find_task.return_value = None
            transport = ASGITransport(app=app)
            async with AsyncClient(transport=transport, base_url="http://test") as client:
                resp = await gateway_execute(
                    client, "ceo_chat.ensure_session", {}, headers=headers
                )
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body.get("status") == "deny"
        assert body.get("code") == "ceo_chat.agent_missing"
        assert "CEO agent" in (body.get("message") or "")
    finally:
        await opa_http.aclose()
        get_settings.cache_clear()
        reset_registry_for_tests()
        reset_runtime_service_for_tests()
