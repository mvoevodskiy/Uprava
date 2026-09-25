"""AgentRuntime M2 — not-SoT + OWNER_DIRECTED (plan 04-07)."""

from __future__ import annotations

import asyncio
import os
import uuid

import httpx
import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import func, select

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
from orchestration.langgraph.checkpointer import setup_checkpointer, reset_checkpointer_for_tests
from orchestration.runtime.service import (
    reset_runtime_service_for_tests,
    set_runtime_policy_override,
)
from storage.db.models import AuditEvent, Initiative, Project, Task, TaskRun
from storage.db.session import get_session_factory
from storage.repositories import commands
from tests.conftest import gateway_execute, issue_agent_token


def _settings() -> Settings:
    get_settings.cache_clear()
    # Pin coding off — earlier suites may leave ENABLE_CODING_WORKERS=true in env
    # (dogfood / coding_kernel), which would hit live WC and fail SSL in happy path.
    return Settings(
        disable_all_external_writes=False,
        disable_financial_actions=False,
        disable_workers=False,
        disable_self_modification=False,
        disable_production_deploy=False,
        disable_outbound_network=False,
        enable_coding_workers=False,
        owner_api_token="dev-owner-token",
        opa_url="http://opa.test",
        external_read_mode="fixture",
        external_read_allowlist="example.com,httpbin.org",
    )


@pytest.fixture
def auth_headers() -> dict[str, str]:
    return {"Authorization": "Bearer dev-owner-token"}


@pytest.fixture
async def runtime_client(opa_mock_transport):
    """ASGI client + in-process PolicyService override for Runtime→Gateway."""
    # Isolate from Phase 5/7 coding suites that leave ENABLE_CODING_WORKERS=true.
    os.environ.pop("ENABLE_CODING_WORKERS", None)
    os.environ.pop("WC_BASE_URL", None)
    os.environ.pop("WC_SERVICE_TOKEN", None)
    reset_registry_for_tests()
    reset_runtime_service_for_tests()
    reset_checkpointer_for_tests()
    settings = _settings()
    get_settings.cache_clear()
    http = httpx.AsyncClient(
        transport=opa_mock_transport("allow"), base_url="http://opa.test"
    )
    svc = PolicyService(settings=settings, http_client=http)
    opa = OpaClient(settings=settings, http_client=http)
    set_runtime_policy_override(svc)
    await setup_checkpointer(settings)

    app = create_app()
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_policy_service] = lambda: svc
    app.dependency_overrides[get_opa_client] = lambda: opa

    client = AsyncClient(transport=ASGITransport(app=app), base_url="http://test")
    try:
        yield client, settings
    finally:
        await client.aclose()
        await http.aclose()
        app.dependency_overrides.clear()
        set_runtime_policy_override(None)
        reset_runtime_service_for_tests()
        reset_registry_for_tests()
        reset_checkpointer_for_tests()


async def _seed_owner_directed_task(
    *,
    initiative_type: str = "OWNER_DIRECTED",
    with_agent: bool = True,
) -> tuple[uuid.UUID, uuid.UUID | None, str | None]:
    """Create Initiative + Project + Task (+ Agent credential). Returns task_id, agent_id, token."""
    suffix = uuid.uuid4().hex[:8]
    agent_id = None
    token = None
    if with_agent:
        agent_id, token = await issue_agent_token(agent_name=f"rt-agent-{suffix}")

    factory = get_session_factory()
    async with factory() as session:
        init = Initiative(
            name=f"rt-init-{suffix}",
            initiative_type=initiative_type,
            status="active",
            client_source="inbound" if initiative_type == "CLIENT_DELIVERY" else None,
        )
        session.add(init)
        await session.flush()
        project = await commands.create_project(
            session, name=f"rt-proj-{suffix}", actor_id="owner"
        )
        # create_project commits — reattach and link initiative
        proj = await session.get(Project, project.id)
        assert proj is not None
        proj.initiative_id = init.id
        await session.commit()
        task = await commands.create_task(
            session,
            project_id=proj.id,
            title=f"rt-task-{suffix}",
            assigned_agent_id=agent_id,
            actor_id="owner",
        )
        return task.id, agent_id, token


async def _wait_inspect(
    client: AsyncClient,
    headers: dict[str, str],
    task_run_id: str,
    *,
    terminal: set[str],
    timeout: float = 15.0,
) -> dict:
    deadline = asyncio.get_event_loop().time() + timeout
    last: dict = {}
    while asyncio.get_event_loop().time() < deadline:
        resp = await gateway_execute(
            client,
            "runtime.inspect",
            {"task_run_id": task_run_id},
            headers=headers,
        )
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["status"] == "ok"
        last = body["result"]
        if last.get("status") in terminal or last.get("cancelled"):
            return last
        await asyncio.sleep(0.15)
    return last


@pytest.mark.asyncio
async def test_runtime_start_inspect_cancel_not_sot(runtime_client, auth_headers):
    """D-19: cancel/inspect affect TaskRun; Task.status unchanged by cancel itself."""
    client, _settings = runtime_client
    task_id, agent_id, _token = await _seed_owner_directed_task()
    assert agent_id is not None

    factory = get_session_factory()
    async with factory() as session:
        task_before = await session.get(Task, task_id)
        status_before = task_before.status

    # Slow the graph slightly so cancel can win the race.
    import orchestration.langgraph.owner_directed as od

    original = od.run_owner_directed

    async def _slow(**kwargs):
        await asyncio.sleep(2.0)
        if kwargs["cancel_flag"].is_set():
            return {"status": "CANCELLED", "cancelled": True}
        return await original(**kwargs)

    od.run_owner_directed = _slow  # type: ignore[assignment]
    try:
        start = await gateway_execute(
            client,
            "runtime.start",
            {"task_id": str(task_id)},
            headers=auth_headers,
        )
        assert start.status_code == 200, start.text
        body = start.json()
        assert body["status"] == "ok"
        task_run_id = body["result"]["task_run_id"]
        assert body["result"]["status"] in {"CREATED", "READY", "RUNNING"}

        cancel = await gateway_execute(
            client,
            "runtime.cancel",
            {"task_run_id": task_run_id},
            headers=auth_headers,
        )
        assert cancel.status_code == 200, cancel.text
        assert cancel.json()["status"] == "ok"
        assert cancel.json()["result"]["cancelled"] is True

        inspected = await _wait_inspect(
            client,
            auth_headers,
            task_run_id,
            terminal={"CANCELLED", "SUCCEEDED", "FAILED"},
        )
        assert inspected["cancelled"] is True or inspected["status"] == "CANCELLED"

        async with factory() as session:
            task_after = await session.get(Task, task_id)
            # Cancel must not write Task.status (D-19 not-SoT).
            assert task_after.status == status_before
            run = await session.get(TaskRun, uuid.UUID(task_run_id))
            assert run is not None
            assert run.status == "CANCELLED" or inspected["cancelled"] is True
    finally:
        od.run_owner_directed = original  # type: ignore[assignment]


@pytest.mark.asyncio
async def test_owner_directed_happy_path(runtime_client, auth_headers):
    """OWNER_DIRECTED: LiteLLM mock + Task.status via Gateway Agent subject (D-14/D-19)."""
    client, _ = runtime_client
    task_id, agent_id, _token = await _seed_owner_directed_task()
    assert agent_id is not None

    start = await gateway_execute(
        client,
        "runtime.start",
        {"task_id": str(task_id), "enable_external_read": True},
        headers=auth_headers,
    )
    assert start.status_code == 200, start.text
    body = start.json()
    assert body["status"] == "ok", body
    task_run_id = body["result"]["task_run_id"]

    # D-17: start returned before completion (status not yet SUCCEEDED on handle).
    assert body["result"]["status"] != "SUCCEEDED"

    inspected = await _wait_inspect(
        client,
        auth_headers,
        task_run_id,
        terminal={"SUCCEEDED", "FAILED", "CANCELLED"},
        timeout=30.0,
    )
    assert inspected["status"] == "SUCCEEDED", inspected

    factory = get_session_factory()
    async with factory() as session:
        task = await session.get(Task, task_id)
        assert task is not None
        assert task.status == "SUCCEEDED"
        # D-14: transitions audited as agent subject (Gateway), not silent SQL.
        audits = (
            await session.execute(
                select(AuditEvent)
                .where(
                    AuditEvent.event_type == "gateway.execute.post",
                    AuditEvent.resource_id == "task.transition",
                    AuditEvent.actor_type == "agent",
                    AuditEvent.actor_id == str(agent_id),
                )
                .order_by(AuditEvent.occurred_at.desc())
                .limit(20)
            )
        ).scalars().all()
        assert audits, "expected task.transition via Task agent credential (D-14)"


@pytest.mark.asyncio
async def test_owner_directed_unsupported_type(runtime_client, auth_headers):
    """Non-supported initiative start → explicit unsupported deny (D-24 / CODE-01).

    Phase 7 supports AUTONOMOUS_COMMERCIAL / OWNER_SPONSORED_COMMERCIAL; use
    INTERNAL_CAPABILITY as the remaining unsupported type for this deny contract.
    """
    client, _ = runtime_client
    task_id, agent_id, _ = await _seed_owner_directed_task(
        initiative_type="INTERNAL_CAPABILITY"
    )
    assert agent_id is not None

    start = await gateway_execute(
        client,
        "runtime.start",
        {"task_id": str(task_id)},
        headers=auth_headers,
    )
    assert start.status_code == 200, start.text
    body = start.json()
    assert body["status"] == "deny"
    assert body.get("code") == "unsupported"
    assert "INTERNAL_CAPABILITY" in (body.get("message") or "")

    factory = get_session_factory()
    async with factory() as session:
        runs = (
            await session.execute(select(TaskRun).where(TaskRun.task_id == task_id))
        ).scalars().all()
        assert runs == []


@pytest.mark.asyncio
async def test_client_delivery_runtime_start_supported(runtime_client, auth_headers):
    """CLIENT_DELIVERY runtime.start is accepted (05-13 / D-24); graph may run without coding."""
    client, _ = runtime_client
    task_id, agent_id, _ = await _seed_owner_directed_task(
        initiative_type="CLIENT_DELIVERY"
    )
    assert agent_id is not None

    start = await gateway_execute(
        client,
        "runtime.start",
        {"task_id": str(task_id)},
        headers=auth_headers,
    )
    assert start.status_code == 200, start.text
    body = start.json()
    assert body["status"] == "ok", body
    assert body["result"]["task_run_id"]

    inspected = await _wait_inspect(
        client,
        auth_headers,
        body["result"]["task_run_id"],
        terminal={"SUCCEEDED", "FAILED", "CANCELLED"},
        timeout=30.0,
    )
    assert inspected["status"] == "SUCCEEDED", inspected

    factory = get_session_factory()
    async with factory() as session:
        task = await session.get(Task, task_id)
        assert task is not None
        assert task.status == "SUCCEEDED"


@pytest.mark.asyncio
async def test_section22_agent_interrupt_resume(opa_mock_transport, auth_headers):
    """D-37: Agent §22 → approval_required interrupt; Owner approve; resume → effect."""
    import json

    from governance.protected_actions.registry import ACTION_TYPES
    from storage.db.models import AuditEvent
    from tests.conftest import OPA_DECISION_PATH, OPA_MATRIX_PATH

    reset_registry_for_tests()
    reset_runtime_service_for_tests()
    reset_checkpointer_for_tests()
    settings = _settings()
    get_settings.cache_clear()

    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path == OPA_MATRIX_PATH and request.method == "PUT":
            return httpx.Response(204)
        if path == OPA_DECISION_PATH and request.method == "POST":
            try:
                body = json.loads(request.content.decode("utf-8") or "{}")
            except (json.JSONDecodeError, UnicodeDecodeError):
                body = {}
            tool = ((body.get("input") or {}).get("action") or {}).get("tool")
            if tool in ACTION_TYPES:
                return httpx.Response(
                    200,
                    json={
                        "result": {
                            "allow": True,
                            "approval_required": True,
                            "constraints": {},
                        }
                    },
                )
            return httpx.Response(
                200,
                json={
                    "result": {
                        "allow": True,
                        "approval_required": False,
                        "constraints": {},
                    }
                },
            )
        return httpx.Response(404)

    http = httpx.AsyncClient(transport=httpx.MockTransport(handler), base_url="http://opa.test")
    svc = PolicyService(settings=settings, http_client=http)
    opa = OpaClient(settings=settings, http_client=http)
    set_runtime_policy_override(svc)
    await setup_checkpointer(settings)

    app = create_app()
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_policy_service] = lambda: svc
    app.dependency_overrides[get_opa_client] = lambda: opa

    tool_id = "spend_above_limit"
    marker = uuid.uuid4().hex[:8]
    client = AsyncClient(transport=ASGITransport(app=app), base_url="http://test")
    try:
        task_id, agent_id, _token = await _seed_owner_directed_task()
        assert agent_id is not None

        factory = get_session_factory()
        async with factory() as session:
            before_fx = int(
                (
                    await session.execute(
                        select(func.count())
                        .select_from(AuditEvent)
                        .where(
                            AuditEvent.event_type == "section22.executed",
                            AuditEvent.resource_id == tool_id,
                        )
                    )
                ).scalar_one()
            )

        start = await gateway_execute(
            client,
            "runtime.start",
            {
                "task_id": str(task_id),
                "section22_tool_id": tool_id,
                "section22_payload": {
                    "resource": {"marker": marker},
                    "environment": "dev",
                },
            },
            headers=auth_headers,
        )
        assert start.status_code == 200, start.text
        assert start.json()["status"] == "ok"
        task_run_id = start.json()["result"]["task_run_id"]

        waiting = await _wait_inspect(
            client,
            auth_headers,
            task_run_id,
            terminal={"WAITING_APPROVAL", "FAILED", "SUCCEEDED", "CANCELLED"},
            timeout=30.0,
        )
        assert waiting["status"] == "WAITING_APPROVAL", waiting
        interrupt_payload = (waiting.get("detail") or {}).get("interrupt_payload") or {}
        approval_id = interrupt_payload.get("approval_id")
        assert approval_id, waiting

        async with factory() as session:
            mid_fx = int(
                (
                    await session.execute(
                        select(func.count())
                        .select_from(AuditEvent)
                        .where(
                            AuditEvent.event_type == "section22.executed",
                            AuditEvent.resource_id == tool_id,
                        )
                    )
                ).scalar_one()
            )
            assert mid_fx == before_fx, "no §22 side effect before Owner approve"

        get_ap = await gateway_execute(
            client,
            "approval.get",
            {"approval_id": approval_id},
            headers=auth_headers,
        )
        assert get_ap.json()["status"] == "ok", get_ap.text
        version = get_ap.json()["result"]["version"]
        appr = await gateway_execute(
            client,
            "approval.approve",
            {"approval_id": approval_id, "version": version},
            headers=auth_headers,
        )
        assert appr.json()["status"] == "ok", appr.text

        resume = await gateway_execute(
            client,
            "runtime.resume",
            {"task_run_id": task_run_id, "resume": True},
            headers=auth_headers,
        )
        assert resume.status_code == 200, resume.text
        assert resume.json()["status"] == "ok"

        done = await _wait_inspect(
            client,
            auth_headers,
            task_run_id,
            terminal={"SUCCEEDED", "FAILED", "CANCELLED"},
            timeout=30.0,
        )
        assert done["status"] == "SUCCEEDED", done
        effect = ((done.get("detail") or {}).get("graph_result") or {}).get(
            "section22_effect"
        )
        assert effect and effect.get("executed") is True, done

        async with factory() as session:
            after_fx = int(
                (
                    await session.execute(
                        select(func.count())
                        .select_from(AuditEvent)
                        .where(
                            AuditEvent.event_type == "section22.executed",
                            AuditEvent.resource_id == tool_id,
                        )
                    )
                ).scalar_one()
            )
            assert after_fx == before_fx + 1
    finally:
        await client.aclose()
        await http.aclose()
        app.dependency_overrides.clear()
        set_runtime_policy_override(None)
        reset_runtime_service_for_tests()
        reset_registry_for_tests()
        reset_checkpointer_for_tests()
