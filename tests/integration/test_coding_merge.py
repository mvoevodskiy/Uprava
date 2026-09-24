"""Coding merge gates via OPA stage + Core Approvals (CODE-04 / D-22/D-23)."""

from __future__ import annotations

import json
import uuid
from typing import Any

import httpx
import pytest
from httpx import ASGITransport, AsyncClient

from tests.conftest import OPA_DECISION_PATH, OPA_MATRIX_PATH, gateway_execute


class _MockGitLabMerge:
    """Minimal GitLab CE mock — MR merge endpoint + call counter."""

    def __init__(self, bot_token: str = "core-bot-pat") -> None:
        self.bot_token = bot_token
        self.merge_calls = 0
        self.last_merge_path: str | None = None
        self.mrs: dict[int, dict[str, Any]] = {
            7: {
                "iid": 7,
                "title": "feat",
                "web_url": "http://gitlab.test/p/-/merge_requests/7",
                "source_branch": "job/x",
                "target_branch": "main",
                "state": "opened",
                "merge_status": "can_be_merged",
            }
        }

    def handler(self, request: httpx.Request) -> httpx.Response:
        auth = request.headers.get("PRIVATE-TOKEN", "")
        path = request.url.path
        method = request.method.upper()
        if auth != self.bot_token:
            return httpx.Response(401, json={"message": "401 Unauthorized"})

        # PUT …/merge_requests/:iid/merge
        if method == "PUT" and path.rstrip("/").endswith("/merge"):
            self.merge_calls += 1
            self.last_merge_path = path
            parts = path.rstrip("/").split("/")
            try:
                iid = int(parts[-2])
            except (ValueError, IndexError):
                return httpx.Response(404)
            mr = self.mrs.get(iid)
            if mr is None:
                return httpx.Response(404, json={"message": "Not Found"})
            merged = {**mr, "state": "merged", "merge_status": "merged"}
            self.mrs[iid] = merged
            return httpx.Response(200, json=merged)

        if method == "GET" and "/merge_requests/" in path:
            parts = path.rstrip("/").split("/")
            try:
                iid = int(parts[-1])
            except ValueError:
                return httpx.Response(404)
            mr = self.mrs.get(iid)
            if mr is None:
                return httpx.Response(404)
            return httpx.Response(200, json=mr)

        return httpx.Response(404, json={"message": "Not Found", "path": path})


def _stage_aware_opa_handler(request: httpx.Request) -> httpx.Response:
    """OPA mock: coding.merge.execute gated by resource.stage (D-22)."""
    path = request.url.path
    if path == OPA_MATRIX_PATH and request.method == "PUT":
        return httpx.Response(204)
    if path == OPA_DECISION_PATH and request.method == "POST":
        try:
            body = json.loads(request.content.decode("utf-8") or "{}")
        except (json.JSONDecodeError, UnicodeDecodeError):
            body = {}
        inp = body.get("input") or {}
        tool = ((inp.get("action") or {}).get("tool")) or ""
        resource = inp.get("resource") or {}
        stage = str(resource.get("stage") or "").upper()
        if tool == "coding.merge.execute":
            protected = stage in {
                "ACCEPTANCE",
                "DELIVERY",
                "PROD",
                "PRODUCTION",
            }
            return httpx.Response(
                200,
                json={
                    "result": {
                        "allow": True,
                        "approval_required": protected,
                        "constraints": {"stage": stage} if stage else {},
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


async def _seed_task_and_app(opa_http: httpx.AsyncClient, gl_client: Any):
    """Shared ASGI app + initiative/task seed for merge tests."""
    import os

    from apps.api.deps import get_opa_client, get_policy_service
    from apps.api.main import create_app
    from apps.api.settings import Settings, get_settings
    from domain.tools.executors import coding as coding_mod
    from domain.tools.registry import reset_registry_for_tests
    from governance.policy_client import OpaClient
    from governance.policy_service import PolicyService
    from storage.db.models import Initiative, Project
    from storage.db.session import get_session_factory
    from storage.repositories import commands

    os.environ.setdefault("OWNER_API_TOKEN", "dev-owner-token")
    os.environ["DISABLE_WORKERS"] = "false"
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
        gitlab_base_url="http://gitlab.test",
        gitlab_bot_token="core-bot-pat",
    )
    svc = PolicyService(settings=settings, http_client=opa_http)
    opa = OpaClient(settings=settings, http_client=opa_http)
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_policy_service] = lambda: svc
    app.dependency_overrides[get_opa_client] = lambda: opa

    coding_mod.set_gitlab_client_override(gl_client)

    suffix = uuid.uuid4().hex[:8]
    factory = get_session_factory()
    async with factory() as session:
        init = Initiative(
            name=f"merge-{suffix}",
            initiative_type="OWNER_DIRECTED",
            status="active",
        )
        session.add(init)
        await session.flush()
        project = await commands.create_project(
            session, name=f"merge-proj-{suffix}", actor_id="owner"
        )
        proj = await session.get(Project, project.id)
        assert proj is not None
        proj.initiative_id = init.id
        await session.commit()
        task = await commands.create_task(
            session,
            project_id=proj.id,
            title=f"merge-task-{suffix}",
            assigned_agent_id=None,
            actor_id="owner",
        )
        task_id = task.id
        initiative_id = init.id

    headers = {"Authorization": "Bearer dev-owner-token"}
    return app, settings, task_id, initiative_id, headers, coding_mod


@pytest.mark.asyncio
async def test_coding_merge_implementation_auto_without_approval():
    """IMPLEMENTATION stage merge.execute without Approval OK (CODE-04 / D-22)."""
    mock = _MockGitLabMerge()
    gl_http = httpx.AsyncClient(
        transport=httpx.MockTransport(mock.handler), base_url="http://gitlab.test"
    )
    from integrations.adapters.gitlab_ce import GitLabCeClient

    gl_client = GitLabCeClient(
        base_url="http://gitlab.test", bot_token=mock.bot_token, client=gl_http
    )
    opa_http = httpx.AsyncClient(
        transport=httpx.MockTransport(_stage_aware_opa_handler),
        base_url="http://opa.test",
    )
    app, _settings, task_id, _init_id, headers, coding_mod = await _seed_task_and_app(
        opa_http, gl_client
    )
    try:
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test"
        ) as client:
            resp = await gateway_execute(
                client,
                "coding.merge.execute",
                {
                    "task_id": str(task_id),
                    "stage": "IMPLEMENTATION",
                    "gitlab_project_id": 42,
                    "mr_iid": 7,
                },
                headers=headers,
            )
            assert resp.status_code == 200, resp.text
            body = resp.json()
            assert body["status"] == "ok", body
            assert body["result"]["merged"] is True
            assert body["result"]["mr_iid"] == 7
        assert mock.merge_calls == 1
    finally:
        coding_mod.set_gitlab_client_override(None)
        await gl_http.aclose()
        await opa_http.aclose()
        app.dependency_overrides.clear()
        from apps.api.settings import get_settings
        from domain.tools.registry import reset_registry_for_tests

        get_settings.cache_clear()
        reset_registry_for_tests()


@pytest.mark.asyncio
async def test_coding_merge_acceptance_blocked_without_approval():
    """ACCEPTANCE/DELIVERY merge without Approval blocked (CODE-04 / D-23)."""
    mock = _MockGitLabMerge()
    gl_http = httpx.AsyncClient(
        transport=httpx.MockTransport(mock.handler), base_url="http://gitlab.test"
    )
    from integrations.adapters.gitlab_ce import GitLabCeClient

    gl_client = GitLabCeClient(
        base_url="http://gitlab.test", bot_token=mock.bot_token, client=gl_http
    )
    opa_http = httpx.AsyncClient(
        transport=httpx.MockTransport(_stage_aware_opa_handler),
        base_url="http://opa.test",
    )
    app, _settings, task_id, _init_id, headers, coding_mod = await _seed_task_and_app(
        opa_http, gl_client
    )
    try:
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test"
        ) as client:
            resp = await gateway_execute(
                client,
                "coding.merge.execute",
                {
                    "task_id": str(task_id),
                    "stage": "ACCEPTANCE",
                    "gitlab_project_id": 42,
                    "mr_iid": 7,
                },
                headers=headers,
            )
            assert resp.status_code in (200, 202), resp.text
            body = resp.json()
            assert body["status"] == "approval_required", body
            assert body.get("approval_id"), body
        assert mock.merge_calls == 0, "deny path must not call GitLab merge"
    finally:
        coding_mod.set_gitlab_client_override(None)
        await gl_http.aclose()
        await opa_http.aclose()
        app.dependency_overrides.clear()
        from apps.api.settings import get_settings
        from domain.tools.registry import reset_registry_for_tests

        get_settings.cache_clear()
        reset_registry_for_tests()


@pytest.mark.asyncio
async def test_coding_merge_acceptance_allowed_with_approval():
    """ACCEPTANCE merge with approved_approval_id proceeds (CODE-04 / D-23)."""
    mock = _MockGitLabMerge()
    gl_http = httpx.AsyncClient(
        transport=httpx.MockTransport(mock.handler), base_url="http://gitlab.test"
    )
    from integrations.adapters.gitlab_ce import GitLabCeClient

    gl_client = GitLabCeClient(
        base_url="http://gitlab.test", bot_token=mock.bot_token, client=gl_http
    )
    opa_http = httpx.AsyncClient(
        transport=httpx.MockTransport(_stage_aware_opa_handler),
        base_url="http://opa.test",
    )
    app, _settings, task_id, _init_id, headers, coding_mod = await _seed_task_and_app(
        opa_http, gl_client
    )
    try:
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test"
        ) as client:
            # Explicit request creates Approval (action_type=coding.merge.execute)
            req = await gateway_execute(
                client,
                "coding.merge.request",
                {
                    "task_id": str(task_id),
                    "stage": "ACCEPTANCE",
                    "gitlab_project_id": 42,
                    "mr_iid": 7,
                },
                headers=headers,
            )
            assert req.status_code in (200, 202), req.text
            req_body = req.json()
            assert req_body["status"] == "ok", req_body
            approval_id = req_body["result"]["approval_id"]
            assert approval_id

            get_ap = await gateway_execute(
                client,
                "approval.get",
                {"approval_id": approval_id},
                headers=headers,
            )
            assert get_ap.status_code == 200, get_ap.text
            version = get_ap.json()["result"]["version"]

            approved = await gateway_execute(
                client,
                "approval.approve",
                {"approval_id": approval_id, "version": version},
                headers=headers,
            )
            assert approved.status_code == 200, approved.text
            assert approved.json()["result"]["status"] == "APPROVED"

            assert mock.merge_calls == 0

            effect = await gateway_execute(
                client,
                "coding.merge.execute",
                {
                    "task_id": str(task_id),
                    "stage": "ACCEPTANCE",
                    "gitlab_project_id": 42,
                    "mr_iid": 7,
                    "approved_approval_id": approval_id,
                },
                headers=headers,
            )
            assert effect.status_code == 200, effect.text
            body = effect.json()
            assert body["status"] == "ok", body
            assert body["result"]["merged"] is True
        assert mock.merge_calls == 1
    finally:
        coding_mod.set_gitlab_client_override(None)
        await gl_http.aclose()
        await opa_http.aclose()
        app.dependency_overrides.clear()
        from apps.api.settings import get_settings
        from domain.tools.registry import reset_registry_for_tests

        get_settings.cache_clear()
        reset_registry_for_tests()
