"""Shared coding kernel (CODE-01/02 / D-04/D-08/D-24/D-40).

Gateway coding.execute wiring lands in 05-08 — that FSM test stays skipped.
Stub adapter + no_direct_task_status unskipped here (05-07).
"""

from __future__ import annotations

import ast
import re
import uuid
from pathlib import Path

import pytest
from httpx import ASGITransport, AsyncClient

_SKIP_GATEWAY = pytest.mark.skip(reason="M4 Wave 0 stub — unskip in later plan")
_REPO = Path(__file__).resolve().parents[2]
_WORKERS = _REPO / "workers"


@_SKIP_GATEWAY
@pytest.mark.asyncio
async def test_coding_kernel_two_types_same_path():
    """OWNER_DIRECTED + CLIENT_DELIVERY share the same coding path (CODE-01 / D-24)."""
    assert False, "unskip in plan 05-08"


@pytest.mark.asyncio
async def test_coding_kernel_stub_adapter_gateway_job_fsm(opa_mock_transport):
    """Stub adapter: Gateway→job FSM reaches SUCCEEDED without LLM (CODE-02 / D-08/D-40)."""
    import os

    import httpx
    from httpx import ASGITransport, AsyncClient
    from sqlalchemy import select

    os.environ.setdefault("OWNER_API_TOKEN", "dev-owner-token")
    os.environ["DISABLE_WORKERS"] = "false"

    from apps.api.deps import get_opa_client, get_policy_service
    from apps.api.main import create_app
    from apps.api.settings import Settings, get_settings
    from domain.tools.registry import reset_registry_for_tests
    from governance.policy_client import OpaClient
    from governance.policy_service import PolicyService
    from storage.db.models import Initiative, Job, Project
    from storage.db.session import get_session_factory
    from storage.repositories import commands
    from tests.conftest import gateway_execute
    from workers.client import WcClient

    reset_registry_for_tests()
    get_settings.cache_clear()
    settings = Settings(
        disable_all_external_writes=False,
        disable_financial_actions=False,
        disable_workers=False,
        disable_self_modification=False,
        disable_production_deploy=False,
        disable_outbound_network=False,
        enable_coding_workers=True,
        owner_api_token="dev-owner-token",
        opa_url="http://opa.test",
        wc_base_url="http://wc.test",
        wc_service_token="test-wc-token",
    )
    opa_http = httpx.AsyncClient(
        transport=opa_mock_transport("allow"), base_url="http://opa.test"
    )
    svc = PolicyService(settings=settings, http_client=opa_http)
    opa = OpaClient(settings=settings, http_client=opa_http)
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_policy_service] = lambda: svc
    app.dependency_overrides[get_opa_client] = lambda: opa

    def wc_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/jobs" and request.method == "POST":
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

    wc_http = httpx.AsyncClient(
        transport=httpx.MockTransport(wc_handler), base_url="http://wc.test"
    )
    from domain.tools.executors import coding as coding_mod

    coding_mod.set_wc_client_override(
        WcClient(base_url="http://wc.test", service_token="test-wc-token", http=wc_http)
    )

    suffix = uuid.uuid4().hex[:8]
    factory = get_session_factory()
    async with factory() as session:
        init = Initiative(
            name=f"stub-fsm-{suffix}",
            initiative_type="OWNER_DIRECTED",
            status="active",
        )
        session.add(init)
        await session.flush()
        project = await commands.create_project(
            session, name=f"stub-fsm-proj-{suffix}", actor_id="owner"
        )
        proj = await session.get(Project, project.id)
        assert proj is not None
        proj.initiative_id = init.id
        await session.commit()
        task = await commands.create_task(
            session,
            project_id=proj.id,
            title=f"stub-fsm-task-{suffix}",
            assigned_agent_id=None,
            actor_id="owner",
        )
        task_id = task.id

    headers = {"Authorization": "Bearer dev-owner-token"}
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
                headers=headers,
            )
            assert resp.status_code == 200, resp.text
            body = resp.json()
            assert body["status"] == "ok", body
            job_id = body["result"]["job_id"]
            assert body["result"].get("status") == "SUCCEEDED"

        async with factory() as session:
            row = (
                await session.execute(select(Job).where(Job.id == uuid.UUID(job_id)))
            ).scalar_one()
            assert row.status == "SUCCEEDED"
            assert row.adapter == "stub"
            assert (row.meta or {}).get("branch") == f"job/{job_id}"
    finally:
        await wc_http.aclose()
        await opa_http.aclose()
        coding_mod.set_wc_client_override(None)
        app.dependency_overrides.clear()
        reset_registry_for_tests()


@pytest.mark.asyncio
async def test_coding_kernel_stub_adapter():
    """Stub CodingRuntime: start → SUCCEEDED with dummy branch/MR (D-08/D-40)."""
    from workers.adapters.stub import StubCodingRuntime

    runtime = StubCodingRuntime()
    job_id = str(uuid.uuid4())
    handle = await runtime.start({"id": job_id, "profile": "coding_default"})
    assert handle.status == "SUCCEEDED"
    assert handle.branch == f"job/{job_id}"
    assert handle.mr_iid == 1
    assert handle.message  # deterministic fixture message


def test_coding_kernel_no_direct_task_status():
    """Worker/adapter never UPDATEs Task SoT status (CODE-02 / T-05-SOT)."""
    offenders: list[str] = []
    pattern = re.compile(r"tasks\.status")
    for path in _WORKERS.rglob("*.py"):
        if "test_" in path.name:
            continue
        text = path.read_text(encoding="utf-8")
        for i, line in enumerate(text.splitlines(), start=1):
            code = line.split("#", 1)[0]
            if pattern.search(code):
                offenders.append(f"{path}:{i}: {line.strip()}")
        try:
            tree = ast.parse(text)
        except SyntaxError:
            continue
        for node in ast.walk(tree):
            if isinstance(node, ast.Assign):
                for target in node.targets:
                    if isinstance(target, ast.Attribute) and target.attr == "status":
                        val = target.value
                        if isinstance(val, ast.Name) and val.id.lower() in {"task", "tasks"}:
                            offenders.append(f"{path}:{node.lineno} assign {val.id}.status")
        if re.search(r"update\s*\(\s*Task\b", text) and re.search(
            r"\.status\s*=", text
        ):
            offenders.append(f"{path}: suspicious Task status update")
    assert not offenders, "workers must not write Task SoT status:\n" + "\n".join(offenders)


@pytest.mark.asyncio
async def test_coding_kernel_callback_rejects_missing_job_token(monkeypatch):
    """Workers→Core callback requires job-scoped token (D-04); not Gateway-as-Agent."""
    from apps.api.main import create_app
    from apps.api.settings import get_settings

    get_settings.cache_clear()
    monkeypatch.setenv("OWNER_API_TOKEN", "dev-owner-token")
    app = create_app()
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        job_id = str(uuid.uuid4())
        r = await client.post(
            f"/v1/workers/jobs/{job_id}/status",
            json={"status": "SUCCEEDED"},
        )
        assert r.status_code in {401, 403}


@pytest.mark.asyncio
async def test_wc_client_create_job_uses_bearer():
    """Core WcClient sends Bearer wc_service_token (D-03)."""
    import httpx

    from workers.client import WcClient

    captured: dict = {}

    async def handler(request: httpx.Request) -> httpx.Response:
        captured["authorization"] = request.headers.get("authorization")
        captured["url"] = str(request.url)
        return httpx.Response(
            201,
            json={
                "id": "11111111-1111-4111-8111-111111111111",
                "status": "RUNNING",
                "profile": "coding_default",
                "adapter": "stub",
            },
        )

    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport, base_url="http://wc.test") as http:
        client = WcClient(base_url="http://wc.test", service_token="secret-wc-token", http=http)
        job = await client.create_job(profile="coding_default", adapter="stub")
        assert job["status"] == "RUNNING"
        assert captured["authorization"] == "Bearer secret-wc-token"
        assert "/jobs" in captured["url"]


@pytest.mark.asyncio
async def test_coding_kernel_worker_cost_on_terminal_stub_jobs(opa_mock_transport):
    """N terminal stub jobs → N kind=worker attributions when rates present (COST-01)."""
    import os

    import httpx
    from sqlalchemy import func, select

    from apps.api.deps import get_opa_client, get_policy_service
    from apps.api.main import create_app
    from apps.api.settings import Settings, get_settings
    from domain.tools.executors import coding as coding_mod
    from domain.tools.registry import reset_registry_for_tests
    from governance.policy_client import OpaClient
    from governance.policy_service import PolicyService
    from storage.db.models import CostAttribution, Initiative, Project
    from storage.db.session import get_session_factory
    from storage.repositories import commands
    from tests.conftest import gateway_execute
    from workers.client import WcClient

    os.environ.setdefault("OWNER_API_TOKEN", "dev-owner-token")
    os.environ["DISABLE_WORKERS"] = "false"
    reset_registry_for_tests()
    get_settings.cache_clear()
    settings = Settings(
        disable_workers=False,
        enable_coding_workers=True,
        owner_api_token="dev-owner-token",
        opa_url="http://opa.test",
        wc_base_url="http://wc.test",
        wc_service_token="test-wc-token",
    )
    opa_http = httpx.AsyncClient(
        transport=opa_mock_transport("allow"), base_url="http://opa.test"
    )
    svc = PolicyService(settings=settings, http_client=opa_http)
    opa = OpaClient(settings=settings, http_client=opa_http)
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_policy_service] = lambda: svc
    app.dependency_overrides[get_opa_client] = lambda: opa

    def wc_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/jobs" and request.method == "POST":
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

    wc_http = httpx.AsyncClient(
        transport=httpx.MockTransport(wc_handler), base_url="http://wc.test"
    )
    coding_mod.set_wc_client_override(
        WcClient(base_url="http://wc.test", service_token="test-wc-token", http=wc_http)
    )

    n_jobs = 3
    suffix = uuid.uuid4().hex[:8]
    factory = get_session_factory()
    headers = {"Authorization": "Bearer dev-owner-token"}
    try:
        async with factory() as session:
            init = Initiative(
                name=f"worker-cost-{suffix}",
                initiative_type="OWNER_DIRECTED",
                status="active",
            )
            session.add(init)
            await session.flush()
            project = await commands.create_project(
                session, name=f"wc-proj-{suffix}", actor_id="owner"
            )
            proj = await session.get(Project, project.id)
            assert proj is not None
            proj.initiative_id = init.id
            await session.commit()
            task = await commands.create_task(
                session,
                project_id=proj.id,
                title=f"wc-task-{suffix}",
                assigned_agent_id=None,
                actor_id="owner",
            )
            task_id = task.id
            initiative_id = init.id

        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test"
        ) as client:
            for _ in range(n_jobs):
                resp = await gateway_execute(
                    client,
                    "coding.execute",
                    {
                        "task_id": str(task_id),
                        "adapter": "stub",
                        "profile": "coding_default",
                    },
                    headers=headers,
                )
                assert resp.status_code == 200, resp.text
                assert resp.json()["result"]["status"] == "SUCCEEDED"

        async with factory() as session:
            count = int(
                (
                    await session.execute(
                        select(func.count())
                        .select_from(CostAttribution)
                        .where(
                            CostAttribution.initiative_id == initiative_id,
                            CostAttribution.kind == "worker",
                        )
                    )
                ).scalar_one()
            )
            assert count == n_jobs, f"expected {n_jobs} worker attributions, got {count}"
    finally:
        coding_mod.set_wc_client_override(None)
        await wc_http.aclose()
        await opa_http.aclose()
        app.dependency_overrides.clear()
        get_settings.cache_clear()
        reset_registry_for_tests()
