"""Shared coding kernel (CODE-01/02 / D-04/D-08/D-24/D-40).

LangGraph OWNER_DIRECTED / CLIENT_DELIVERY coding nodes land in 05-13.
"""

from __future__ import annotations

import ast
import asyncio
import os
import re
import uuid
from pathlib import Path

import httpx
import pytest
from httpx import ASGITransport, AsyncClient

_REPO = Path(__file__).resolve().parents[2]
_WORKERS = _REPO / "workers"
_ORCHESTRATION = _REPO / "orchestration"


def _coding_runtime_env() -> None:
    os.environ.setdefault("OWNER_API_TOKEN", "dev-owner-token")
    os.environ["DISABLE_WORKERS"] = "false"
    os.environ["DISABLE_ALL_EXTERNAL_WRITES"] = "false"
    os.environ["DISABLE_FINANCIAL_ACTIONS"] = "false"
    os.environ["DISABLE_SELF_MODIFICATION"] = "false"
    os.environ["DISABLE_PRODUCTION_DEPLOY"] = "false"
    os.environ["DISABLE_OUTBOUND_NETWORK"] = "false"
    os.environ["ENABLE_CODING_WORKERS"] = "true"
    os.environ["WC_BASE_URL"] = "http://wc.test"
    os.environ["WC_SERVICE_TOKEN"] = "test-wc-token"
    os.environ["OPA_URL"] = "http://opa.test"
    os.environ["EXTERNAL_READ_MODE"] = "fixture"


def _clear_coding_runtime_env() -> None:
    for key in (
        "ENABLE_CODING_WORKERS",
        "DISABLE_WORKERS",
        "DISABLE_ALL_EXTERNAL_WRITES",
        "DISABLE_FINANCIAL_ACTIONS",
        "DISABLE_SELF_MODIFICATION",
        "DISABLE_PRODUCTION_DEPLOY",
        "DISABLE_OUTBOUND_NETWORK",
        "WC_BASE_URL",
        "WC_SERVICE_TOKEN",
        "OPA_URL",
        "EXTERNAL_READ_MODE",
    ):
        os.environ.pop(key, None)


@pytest.mark.asyncio
async def test_coding_kernel_two_types_same_path(opa_mock_transport):
    """OWNER_DIRECTED + CLIENT_DELIVERY share the same coding path (CODE-01 / D-24)."""
    from apps.api.deps import get_opa_client, get_policy_service
    from apps.api.main import create_app
    from apps.api.settings import get_settings
    from domain.tools.executors import coding as coding_mod
    from domain.tools.registry import reset_registry_for_tests
    from governance.policy_client import OpaClient
    from governance.policy_service import PolicyService
    from orchestration.langgraph.checkpointer import (
        reset_checkpointer_for_tests,
        setup_checkpointer,
    )
    from orchestration.runtime.service import (
        reset_runtime_service_for_tests,
        set_runtime_policy_override,
    )
    from storage.db.models import Initiative, Project
    from storage.db.session import get_session_factory
    from storage.repositories import commands
    from tests.conftest import gateway_execute, issue_agent_token
    from workers.client import WcClient

    _coding_runtime_env()
    reset_registry_for_tests()
    reset_runtime_service_for_tests()
    reset_checkpointer_for_tests()
    get_settings.cache_clear()
    settings = get_settings()
    assert settings.enable_coding_workers is True

    opa_http = httpx.AsyncClient(
        transport=opa_mock_transport("allow"), base_url="http://opa.test"
    )
    svc = PolicyService(settings=settings, http_client=opa_http)
    opa = OpaClient(settings=settings, http_client=opa_http)
    set_runtime_policy_override(svc)
    await setup_checkpointer(settings)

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

    app = create_app()
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_policy_service] = lambda: svc
    app.dependency_overrides[get_opa_client] = lambda: opa
    headers = {"Authorization": "Bearer dev-owner-token"}
    factory = get_session_factory()
    job_ids: dict[str, str] = {}

    try:
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test"
        ) as client:
            for initiative_type in ("OWNER_DIRECTED", "CLIENT_DELIVERY"):
                suffix = uuid.uuid4().hex[:8]
                agent_id, _ = await issue_agent_token(
                    agent_name=f"two-types-{initiative_type[:4]}-{suffix}"
                )
                async with factory() as session:
                    init = Initiative(
                        name=f"two-types-{suffix}",
                        initiative_type=initiative_type,
                        status="active",
                        client_source="inbound"
                        if initiative_type == "CLIENT_DELIVERY"
                        else None,
                    )
                    session.add(init)
                    await session.flush()
                    project = await commands.create_project(
                        session, name=f"two-types-proj-{suffix}", actor_id="owner"
                    )
                    proj = await session.get(Project, project.id)
                    assert proj is not None
                    proj.initiative_id = init.id
                    await session.commit()
                    task = await commands.create_task(
                        session,
                        project_id=proj.id,
                        title=f"two-types-task-{suffix}",
                        assigned_agent_id=agent_id,
                        actor_id="owner",
                    )
                    task_id = task.id

                start = await gateway_execute(
                    client,
                    "runtime.start",
                    {"task_id": str(task_id), "enable_coding": True},
                    headers=headers,
                )
                assert start.status_code == 200, start.text
                body = start.json()
                assert body["status"] == "ok", (
                    f"{initiative_type} runtime.start failed: {body}"
                )
                task_run_id = body["result"]["task_run_id"]

                deadline = asyncio.get_event_loop().time() + 30.0
                inspected: dict = {}
                while asyncio.get_event_loop().time() < deadline:
                    resp = await gateway_execute(
                        client,
                        "runtime.inspect",
                        {"task_run_id": task_run_id},
                        headers=headers,
                    )
                    assert resp.status_code == 200, resp.text
                    inspected = resp.json()["result"]
                    if inspected.get("status") in {"SUCCEEDED", "FAILED", "CANCELLED"}:
                        break
                    await asyncio.sleep(0.15)

                assert inspected.get("status") == "SUCCEEDED", (
                    f"{initiative_type}: {inspected}"
                )
                detail = inspected.get("detail") or {}
                graph = detail.get("graph_result") or {}
                job_id = (
                    detail.get("coding_job_id")
                    or graph.get("coding_job_id")
                    or (graph.get("coding_result") or {}).get("job_id")
                )
                assert job_id, f"{initiative_type}: missing coding job_id in {inspected}"
                job_ids[initiative_type] = str(job_id)

        assert set(job_ids) == {"OWNER_DIRECTED", "CLIENT_DELIVERY"}
        assert job_ids["OWNER_DIRECTED"] != job_ids["CLIENT_DELIVERY"]
    finally:
        coding_mod.set_wc_client_override(None)
        await wc_http.aclose()
        await opa_http.aclose()
        app.dependency_overrides.clear()
        set_runtime_policy_override(None)
        reset_runtime_service_for_tests()
        reset_registry_for_tests()
        reset_checkpointer_for_tests()
        get_settings.cache_clear()
        _clear_coding_runtime_env()


@pytest.mark.asyncio
async def test_coding_kernel_owner_directed_via_runtime(opa_mock_transport):
    """OWNER_DIRECTED TaskRun → Gateway coding.execute → stub job_id (CODE-01 / D-24)."""
    from sqlalchemy import select

    from apps.api.deps import get_opa_client, get_policy_service
    from apps.api.main import create_app
    from apps.api.settings import get_settings
    from domain.tools.executors import coding as coding_mod
    from domain.tools.registry import reset_registry_for_tests
    from governance.policy_client import OpaClient
    from governance.policy_service import PolicyService
    from orchestration.langgraph.checkpointer import (
        reset_checkpointer_for_tests,
        setup_checkpointer,
    )
    from orchestration.runtime.service import (
        reset_runtime_service_for_tests,
        set_runtime_policy_override,
    )
    from storage.db.models import Initiative, Job, Project, Task
    from storage.db.session import get_session_factory
    from storage.repositories import commands
    from tests.conftest import gateway_execute, issue_agent_token
    from workers.client import WcClient

    _coding_runtime_env()
    reset_registry_for_tests()
    reset_runtime_service_for_tests()
    reset_checkpointer_for_tests()
    get_settings.cache_clear()
    settings = get_settings()
    assert settings.enable_coding_workers is True
    assert settings.disable_workers is False
    opa_http = httpx.AsyncClient(
        transport=opa_mock_transport("allow"), base_url="http://opa.test"
    )
    svc = PolicyService(settings=settings, http_client=opa_http)
    opa = OpaClient(settings=settings, http_client=opa_http)
    set_runtime_policy_override(svc)
    await setup_checkpointer(settings)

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

    app = create_app()
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_policy_service] = lambda: svc
    app.dependency_overrides[get_opa_client] = lambda: opa

    suffix = uuid.uuid4().hex[:8]
    agent_id, _token = await issue_agent_token(agent_name=f"od-coding-{suffix}")
    factory = get_session_factory()
    async with factory() as session:
        init = Initiative(
            name=f"od-coding-init-{suffix}",
            initiative_type="OWNER_DIRECTED",
            status="active",
        )
        session.add(init)
        await session.flush()
        project = await commands.create_project(
            session, name=f"od-coding-proj-{suffix}", actor_id="owner"
        )
        proj = await session.get(Project, project.id)
        assert proj is not None
        proj.initiative_id = init.id
        await session.commit()
        task = await commands.create_task(
            session,
            project_id=proj.id,
            title=f"od-coding-task-{suffix}",
            assigned_agent_id=agent_id,
            actor_id="owner",
        )
        task_id = task.id
        status_before = task.status

    headers = {"Authorization": "Bearer dev-owner-token"}
    try:
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test"
        ) as client:
            start = await gateway_execute(
                client,
                "runtime.start",
                {"task_id": str(task_id), "enable_coding": True},
                headers=headers,
            )
            assert start.status_code == 200, start.text
            body = start.json()
            assert body["status"] == "ok", body
            task_run_id = body["result"]["task_run_id"]

            # Task SoT unchanged until graph completes via task.transition (CODE-02).
            async with factory() as session:
                mid = await session.get(Task, task_id)
                assert mid is not None
                assert mid.status == status_before

            deadline = asyncio.get_event_loop().time() + 30.0
            inspected: dict = {}
            while asyncio.get_event_loop().time() < deadline:
                resp = await gateway_execute(
                    client,
                    "runtime.inspect",
                    {"task_run_id": task_run_id},
                    headers=headers,
                )
                assert resp.status_code == 200, resp.text
                inspected = resp.json()["result"]
                if inspected.get("status") in {"SUCCEEDED", "FAILED", "CANCELLED"}:
                    break
                await asyncio.sleep(0.15)

            assert inspected.get("status") == "SUCCEEDED", inspected
            detail = inspected.get("detail") or {}
            graph = detail.get("graph_result") or {}
            job_id = (
                detail.get("coding_job_id")
                or graph.get("coding_job_id")
                or (graph.get("coding_result") or {}).get("job_id")
            )
            assert job_id, f"expected coding job_id via Gateway path, got {inspected}"

        async with factory() as session:
            task = await session.get(Task, task_id)
            assert task is not None
            assert task.status == "SUCCEEDED"
            row = (
                await session.execute(select(Job).where(Job.id == uuid.UUID(str(job_id))))
            ).scalar_one()
            assert row.status == "SUCCEEDED"
            assert row.adapter == "stub"
    finally:
        coding_mod.set_wc_client_override(None)
        await wc_http.aclose()
        await opa_http.aclose()
        app.dependency_overrides.clear()
        set_runtime_policy_override(None)
        reset_runtime_service_for_tests()
        reset_registry_for_tests()
        reset_checkpointer_for_tests()
        get_settings.cache_clear()
        _clear_coding_runtime_env()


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
    """Workers + Runtime/LangGraph never UPDATE Task SoT status (CODE-02 / T-05-SOT)."""
    offenders: list[str] = []
    pattern = re.compile(r"tasks\.status")
    roots = (_WORKERS, _ORCHESTRATION / "runtime", _ORCHESTRATION / "langgraph")

    def _executable_text(src: str) -> str:
        """Drop string/docstring literals so prose mentions of tasks.status are ignored."""
        stripped = re.sub(r'("""[\s\S]*?"""|\'\'\'[\s\S]*?\'\'\')', '""', src)
        stripped = re.sub(r'("([^"\\]|\\.)*"|\'([^\'\\]|\\.)*\')', '""', stripped)
        return stripped

    for root in roots:
        if not root.is_dir():
            continue
        for path in root.rglob("*.py"):
            if "test_" in path.name:
                continue
            text = path.read_text(encoding="utf-8")
            code_text = _executable_text(text)
            for i, line in enumerate(code_text.splitlines(), start=1):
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
                            if isinstance(val, ast.Name) and val.id.lower() in {
                                "task",
                                "tasks",
                            }:
                                offenders.append(
                                    f"{path}:{node.lineno} assign {val.id}.status"
                                )
            if re.search(r"update\s*\(\s*Task\b", code_text) and re.search(
                r"\.status\s*=", code_text
            ):
                offenders.append(f"{path}: suspicious Task status update")
    assert not offenders, "must not write Task SoT status:\n" + "\n".join(offenders)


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
