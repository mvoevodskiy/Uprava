"""Gateway coding tools (SPEC kill / D-25 / D-26) — plan 05-08."""

from __future__ import annotations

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
from domain.tools import registry as registry_mod
from domain.tools.registry import get_registry, reset_registry_for_tests
from governance.policy_client import OpaClient
from governance.policy_service import PolicyService
from storage.db.models import Initiative, Job, Project
from storage.db.session import get_session_factory
from storage.repositories import commands
from tests.conftest import gateway_execute
from workers.client import WcClient


def _settings(*, enable_coding: bool = True, disable_workers: bool = False) -> Settings:
    get_settings.cache_clear()
    return Settings(
        disable_all_external_writes=False,
        disable_financial_actions=False,
        disable_workers=disable_workers,
        disable_self_modification=False,
        disable_production_deploy=False,
        disable_outbound_network=False,
        enable_coding_workers=enable_coding,
        owner_api_token="dev-owner-token",
        opa_url="http://opa.test",
        wc_base_url="http://wc.test",
        wc_service_token="test-wc-token",
    )


@pytest.fixture
def auth_headers() -> dict[str, str]:
    return {"Authorization": "Bearer dev-owner-token"}


def _wc_mock_transport() -> httpx.MockTransport:
    """WC stub: create → RUNNING; cancel → CANCELLED."""
    jobs: dict[str, dict] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path == "/jobs" and request.method == "POST":
            jid = str(uuid.uuid4())
            body = {
                "id": jid,
                "status": "RUNNING",
                "profile": "coding_default",
                "adapter": "stub",
            }
            jobs[jid] = body
            return httpx.Response(201, json=body)
        if path.startswith("/jobs/") and path.endswith("/cancel") and request.method == "POST":
            jid = path.split("/")[2]
            body = {
                "id": jid,
                "status": "CANCELLED",
                "profile": "coding_default",
                "adapter": "stub",
            }
            jobs[jid] = body
            return httpx.Response(200, json=body)
        if path.startswith("/jobs/") and request.method == "GET":
            jid = path.rsplit("/", 1)[-1]
            if jid in jobs:
                return httpx.Response(200, json=jobs[jid])
            return httpx.Response(404, json={"detail": "not found"})
        return httpx.Response(404, json={"detail": f"unexpected {path}"})

    return httpx.MockTransport(handler)


def _install_wc_override(wc_http: httpx.AsyncClient) -> None:
    """Wire WcClient override when coding executor module is live."""
    from domain.tools.executors import coding as coding_mod

    coding_mod.set_wc_client_override(
        WcClient(base_url="http://wc.test", service_token="test-wc-token", http=wc_http)
    )


def _clear_wc_override() -> None:
    from domain.tools.executors import coding as coding_mod

    coding_mod.set_wc_client_override(None)


async def _seed_task() -> uuid.UUID:
    suffix = uuid.uuid4().hex[:8]
    factory = get_session_factory()
    async with factory() as session:
        init = Initiative(
            name=f"coding-init-{suffix}",
            initiative_type="OWNER_DIRECTED",
            status="active",
        )
        session.add(init)
        await session.flush()
        project = await commands.create_project(
            session, name=f"coding-proj-{suffix}", actor_id="owner"
        )
        proj = await session.get(Project, project.id)
        assert proj is not None
        proj.initiative_id = init.id
        await session.commit()
        task = await commands.create_task(
            session,
            project_id=proj.id,
            title=f"coding-task-{suffix}",
            assigned_agent_id=None,
            actor_id="owner",
        )
        return task.id


async def _count_jobs() -> int:
    factory = get_session_factory()
    async with factory() as session:
        result = await session.execute(select(func.count()).select_from(Job))
        return int(result.scalar_one())


async def _gateway_app(settings: Settings, opa_mock_transport):
    opa_http = httpx.AsyncClient(
        transport=opa_mock_transport("allow"), base_url="http://opa.test"
    )
    svc = PolicyService(settings=settings, http_client=opa_http)
    opa = OpaClient(settings=settings, http_client=opa_http)
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_policy_service] = lambda: svc
    app.dependency_overrides[get_opa_client] = lambda: opa
    return app, opa_http


@pytest.mark.asyncio
async def test_gateway_coding_live_tools_not_not_implemented(
    opa_mock_transport, auth_headers
):
    """coding/browser job tools not NOT_IMPLEMENTED when enable_coding_workers."""
    reset_registry_for_tests()
    assert "coding.execute" not in registry_mod._NOT_IMPLEMENTED_IDS

    settings = _settings(enable_coding=True, disable_workers=False)
    get_settings.cache_clear()
    app, opa_http = await _gateway_app(settings, opa_mock_transport)
    wc_http = httpx.AsyncClient(transport=_wc_mock_transport(), base_url="http://wc.test")
    _install_wc_override(wc_http)

    from domain.tools.executors import coding as coding_mod

    live_ids = (
        "coding.execute",
        "coding.job.get",
        "coding.job.list",
        "coding.job.cancel",
        "browser.execute",
    )
    reg = get_registry()
    for tool_id in live_ids:
        reg.require(tool_id)
        assert tool_id in coding_mod.CODING_EXECUTORS

    task_id = await _seed_task()
    try:
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test"
        ) as client:
            resp = await gateway_execute(
                client,
                "coding.execute",
                {
                    "task_id": str(task_id),
                    "adapter": "stub",
                    "profile": "coding_default",
                },
                headers=auth_headers,
            )
            assert resp.status_code == 200, resp.text
            body = resp.json()
            assert body["status"] == "ok", body
            assert body["result"]["job_id"]

            job_id = body["result"]["job_id"]
            got = await gateway_execute(
                client, "coding.job.get", {"job_id": job_id}, headers=auth_headers
            )
            assert got.status_code == 200
            assert got.json()["status"] == "ok"
            assert got.json()["result"]["id"] == job_id

            listed = await gateway_execute(
                client, "coding.job.list", {}, headers=auth_headers
            )
            assert listed.status_code == 200
            assert listed.json()["status"] == "ok"
            ids = {item["id"] for item in listed.json()["result"]["items"]}
            assert job_id in ids
    finally:
        await wc_http.aclose()
        await opa_http.aclose()
        _clear_wc_override()
        app.dependency_overrides.clear()
        reset_registry_for_tests()


@pytest.mark.asyncio
async def test_gateway_coding_disabled_deny_no_container(
    opa_mock_transport, auth_headers
):
    """enable_coding_workers false → deny coding.disabled; Job count unchanged (SPEC kill / D-25)."""
    reset_registry_for_tests()
    settings = _settings(enable_coding=False, disable_workers=False)
    get_settings.cache_clear()
    app, opa_http = await _gateway_app(settings, opa_mock_transport)

    create_calls = {"n": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/jobs" and request.method == "POST":
            create_calls["n"] += 1
            return httpx.Response(
                201,
                json={
                    "id": str(uuid.uuid4()),
                    "status": "RUNNING",
                    "profile": "coding_default",
                    "adapter": "stub",
                },
            )
        return httpx.Response(404)

    wc_http = httpx.AsyncClient(transport=httpx.MockTransport(handler), base_url="http://wc.test")
    _install_wc_override(wc_http)

    task_id = await _seed_task()
    before = await _count_jobs()
    try:
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test"
        ) as client:
            resp = await gateway_execute(
                client,
                "coding.execute",
                {"task_id": str(task_id), "adapter": "stub"},
                headers=auth_headers,
            )
            assert resp.status_code == 200, resp.text
            body = resp.json()
            assert body["status"] == "deny"
            assert body["code"] == "coding.disabled"
    finally:
        await wc_http.aclose()
        await opa_http.aclose()
        _clear_wc_override()
        app.dependency_overrides.clear()
        reset_registry_for_tests()

    after = await _count_jobs()
    assert after == before
    assert create_calls["n"] == 0


@pytest.mark.asyncio
async def test_gateway_coding_idempotency_same_key_payload(
    opa_mock_transport, auth_headers
):
    """Same idempotency_key+payload → prior job_id (D-26)."""
    reset_registry_for_tests()
    settings = _settings(enable_coding=True, disable_workers=False)
    get_settings.cache_clear()
    app, opa_http = await _gateway_app(settings, opa_mock_transport)
    wc_http = httpx.AsyncClient(transport=_wc_mock_transport(), base_url="http://wc.test")
    _install_wc_override(wc_http)

    task_id = await _seed_task()
    key = f"coding-idem-{uuid.uuid4().hex}"
    payload = {"task_id": str(task_id), "adapter": "stub", "profile": "coding_default"}
    try:
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test"
        ) as client:
            r1 = await gateway_execute(
                client,
                "coding.execute",
                payload,
                headers=auth_headers,
                idempotency_key=key,
            )
            assert r1.status_code == 200, r1.text
            assert r1.json()["status"] == "ok"
            job_id = r1.json()["result"]["job_id"]

            r2 = await gateway_execute(
                client,
                "coding.execute",
                payload,
                headers=auth_headers,
                idempotency_key=key,
            )
            assert r2.status_code == 200, r2.text
            assert r2.json()["status"] == "ok"
            assert r2.json()["result"]["job_id"] == job_id
    finally:
        await wc_http.aclose()
        await opa_http.aclose()
        _clear_wc_override()
        app.dependency_overrides.clear()
        reset_registry_for_tests()
