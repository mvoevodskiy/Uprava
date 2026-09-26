"""Dogfood path: commercial loop → coding kernel → GitLab MR → Owner Approval (SPEC-18).

D-28/D-29: OWNER_SPONSORED self-mod of Управа; no INTERNAL_CAPABILITY; no auto-merge.
Live Owner accept of the MR remains UAT — this module proves the runnable path.
"""

from __future__ import annotations

import asyncio
import json
import os
import uuid
from typing import Any
from urllib.parse import parse_qs, urlparse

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

from apps.api.settings import Settings, get_settings
from domain.tasks.state_machine import TaskStatus
from integrations.adapters.gitlab_ce import GitLabCeClient
from orchestration.langgraph.commercial.dogfood import dogfood_artifact_complete
from orchestration.langgraph.commercial.orchestrator import run_commercial_orchestrator
from tests.conftest import OPA_DECISION_PATH, OPA_MATRIX_PATH, gateway_execute, issue_agent_token


# Управа GitLab project id used in dogfood (mocked).
_UPRAVA_GITLAB_PROJECT_ID = 42


class _MockGitLabDogfood:
    """GitLab CE mock: Project Access Tokens + merge_requests create/list/merge."""

    def __init__(self, bot_token: str = "core-bot-pat") -> None:
        self.bot_token = bot_token
        self.tokens: dict[int, dict[str, Any]] = {}
        self._next_token_id = 100
        self.mrs: list[dict[str, Any]] = []
        self._next_iid = 1
        self.mr_create_calls = 0
        self.merge_calls = 0

    def handler(self, request: httpx.Request) -> httpx.Response:
        auth = request.headers.get("PRIVATE-TOKEN", "")
        path = request.url.path
        method = request.method.upper()

        if path == "/api/v4/user" and method == "GET":
            if auth == self.bot_token:
                return httpx.Response(200, json={"id": 1, "username": "uprava-bot"})
            for tok in self.tokens.values():
                if tok.get("token") == auth and not tok.get("revoked"):
                    return httpx.Response(200, json={"id": 2, "username": "job-pat"})
            return httpx.Response(401, json={"message": "401 Unauthorized"})

        if "/access_tokens" in path and method == "POST":
            if auth != self.bot_token:
                return httpx.Response(401, json={"message": "401 Unauthorized"})
            body = json.loads(request.content.decode() or "{}")
            tid = self._next_token_id
            self._next_token_id += 1
            token = f"glpat-job-{tid}"
            self.tokens[tid] = {
                "id": tid,
                "name": body.get("name", "job"),
                "token": token,
                "revoked": False,
            }
            return httpx.Response(
                201,
                json={"id": tid, "name": body.get("name", "job"), "token": token},
            )

        if "/access_tokens/" in path and method == "DELETE":
            if auth != self.bot_token:
                return httpx.Response(401, json={"message": "401 Unauthorized"})
            try:
                tid = int(path.rstrip("/").split("/")[-1])
            except ValueError:
                return httpx.Response(404)
            if tid in self.tokens:
                self.tokens[tid]["revoked"] = True
            return httpx.Response(204)

        if "merge_requests" in path:
            if auth != self.bot_token:
                return httpx.Response(401, json={"message": "401 Unauthorized"})
            if method == "GET" and path.rstrip("/").endswith("merge_requests"):
                qs = parse_qs(urlparse(str(request.url)).query)
                source = (qs.get("source_branch") or [None])[0]
                target = (qs.get("target_branch") or [None])[0]
                state = (qs.get("state") or ["opened"])[0]
                hits = [
                    m
                    for m in self.mrs
                    if m["state"] == state
                    and (source is None or m["source_branch"] == source)
                    and (target is None or m["target_branch"] == target)
                ]
                return httpx.Response(200, json=hits)
            if method == "GET" and "/merge_requests/" in path:
                try:
                    iid = int(path.rstrip("/").split("/")[-1])
                except ValueError:
                    return httpx.Response(404)
                for m in self.mrs:
                    if m["iid"] == iid:
                        return httpx.Response(200, json=m)
                return httpx.Response(404)
            if method == "POST":
                self.mr_create_calls += 1
                body = json.loads(request.content.decode() or "{}")
                iid = self._next_iid
                self._next_iid += 1
                row = {
                    "iid": iid,
                    "title": body.get("title", ""),
                    "web_url": f"http://gitlab.test/uprava/-/merge_requests/{iid}",
                    "source_branch": body["source_branch"],
                    "target_branch": body["target_branch"],
                    "state": "opened",
                    "merge_status": "can_be_merged",
                }
                self.mrs.append(row)
                return httpx.Response(201, json=row)
            if method == "PUT" and path.rstrip("/").endswith("/merge"):
                self.merge_calls += 1
                try:
                    iid = int(path.rstrip("/").split("/")[-2])
                except (ValueError, IndexError):
                    return httpx.Response(404)
                for i, m in enumerate(self.mrs):
                    if m["iid"] == iid:
                        merged = {**m, "state": "merged", "merge_status": "merged"}
                        self.mrs[i] = merged
                        return httpx.Response(200, json=merged)
                return httpx.Response(404)

        return httpx.Response(404, json={"message": "Not Found", "path": path})


def _stage_aware_opa_handler(request: httpx.Request) -> httpx.Response:
    """OPA: coding.merge.execute requires Approval on ACCEPTANCE/DELIVERY/PROD."""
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


@pytest.mark.asyncio
async def test_commercial_dogfood_sponsored_mr_approval_gate():
    """OWNER_SPONSORED dogfood → coding MR on uprava GitLab → Owner Approval (no auto-merge)."""
    from apps.api.deps import get_opa_client, get_policy_service
    from apps.api.main import create_app
    from domain.tools.executors import coding as coding_mod
    from domain.tools.registry import reset_registry_for_tests
    from governance.policy_client import OpaClient
    from governance.policy_service import PolicyService
    from orchestration.runtime.service import (
        reset_runtime_service_for_tests,
        set_runtime_policy_override,
    )
    from storage.db.models import Initiative, Project
    from storage.db.session import get_session_factory
    from storage.repositories import commands
    from workers.client import WcClient

    os.environ["DISABLE_WORKERS"] = "false"
    os.environ["ENABLE_CODING_WORKERS"] = "true"
    reset_registry_for_tests()
    reset_runtime_service_for_tests()
    get_settings.cache_clear()

    mock = _MockGitLabDogfood()
    gl_http = httpx.AsyncClient(
        transport=httpx.MockTransport(mock.handler), base_url="http://gitlab.test"
    )
    gl_client = GitLabCeClient(
        base_url="http://gitlab.test", bot_token=mock.bot_token, client=gl_http
    )
    coding_mod.set_gitlab_client_override(gl_client)

    opa_http = httpx.AsyncClient(
        transport=httpx.MockTransport(_stage_aware_opa_handler),
        base_url="http://opa.test",
    )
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
        gitlab_base_url="http://gitlab.test",
        gitlab_bot_token="core-bot-pat",
    )
    svc = PolicyService(settings=settings, http_client=opa_http)
    opa = OpaClient(settings=settings, http_client=opa_http)
    set_runtime_policy_override(svc)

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

    suffix = uuid.uuid4().hex[:8]
    agent_id, _token = await issue_agent_token(agent_name=f"dogfood-ceo-{suffix}")
    factory = get_session_factory()
    async with factory() as session:
        init = Initiative(
            name=f"dogfood-uprava-{suffix}",
            initiative_type="OWNER_SPONSORED_COMMERCIAL",
            status="active",
        )
        session.add(init)
        await session.flush()
        project = await commands.create_project(
            session, name=f"dogfood-proj-{suffix}", actor_id="owner"
        )
        proj = await session.get(Project, project.id)
        assert proj is not None
        proj.initiative_id = init.id
        await session.commit()
        task = await commands.create_task(
            session,
            project_id=proj.id,
            title=f"dogfood self-mod Управа {suffix}",
            assigned_agent_id=agent_id,
            actor_id="owner",
        )
        task_id = task.id
        initiative_id = init.id
        project_id = proj.id

    cancel = asyncio.Event()
    task_run_id = uuid.uuid4()
    thesis = (
        f"dogfood: Owner-sponsored self-mod of Управа GitLab project "
        f"(SPEC-18) [{suffix}]"
    )

    try:
        waiting = await run_commercial_orchestrator(
            task_id=task_id,
            task_run_id=task_run_id,
            agent_id=agent_id,
            enable_external_read=False,
            settings=settings,
            cancel_flag=cancel,
            skip_opportunity=True,
            thesis=thesis,
            enable_coding=True,
            dogfood_gitlab_project_id=_UPRAVA_GITLAB_PROJECT_ID,
            project_id=str(project_id),
        )
        assert waiting["status"] == TaskStatus.WAITING_APPROVAL.value
        assert waiting.get("opportunity_skipped") is True

        done = await run_commercial_orchestrator(
            task_id=task_id,
            task_run_id=task_run_id,
            agent_id=agent_id,
            enable_external_read=False,
            settings=settings,
            cancel_flag=cancel,
            resume_value={
                "approved": True,
                "proposal_hash": waiting.get("proposal_hash"),
            },
            enable_coding=True,
            dogfood_gitlab_project_id=_UPRAVA_GITLAB_PROJECT_ID,
        )
        assert done["status"] == TaskStatus.SUCCEEDED.value, done
        assert done.get("investment_active") is True

        artifact = done.get("dogfood_artifact") or {}
        handoff = done.get("child_delivery_handoff") or {}
        assert handoff.get("dogfood") is True
        assert handoff.get("auto_merge") is False
        assert handoff.get("merge_requires_owner_approval") is True
        assert dogfood_artifact_complete(artifact), (
            f"MR/Approval/Initiative/Task linkage required: {artifact}"
        )
        assert str(artifact["initiative_id"]) == str(initiative_id)
        assert str(artifact["task_id"]) == str(task_id)
        assert artifact.get("mr_iid")
        assert artifact.get("approval_id")
        assert mock.mr_create_calls >= 1
        assert mock.merge_calls == 0, "dogfood must not auto-merge"

        # ACCEPTANCE merge without approved Approval → blocked (D-29 / CODE-04).
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test"
        ) as client:
            blocked = await gateway_execute(
                client,
                "coding.merge.execute",
                {
                    "task_id": str(task_id),
                    "stage": "ACCEPTANCE",
                    "gitlab_project_id": _UPRAVA_GITLAB_PROJECT_ID,
                    "mr_iid": int(artifact["mr_iid"]),
                },
                headers=headers,
            )
            assert blocked.status_code in (200, 202), blocked.text
            body = blocked.json()
            assert body["status"] == "approval_required", body
            assert body.get("approval_id"), body
        assert mock.merge_calls == 0, "deny path must not call GitLab merge"
    finally:
        coding_mod.set_gitlab_client_override(None)
        coding_mod.set_wc_client_override(None)
        set_runtime_policy_override(None)
        await gl_http.aclose()
        await wc_http.aclose()
        await opa_http.aclose()
        app.dependency_overrides.clear()
        os.environ.pop("ENABLE_CODING_WORKERS", None)
        get_settings.cache_clear()
        reset_registry_for_tests()
        reset_runtime_service_for_tests()


@pytest.mark.asyncio
async def test_commercial_dogfood_fails_without_mr_approval_linkage():
    """assemble/complete gate rejects incomplete dogfood artifacts (acceptance automation)."""
    incomplete = {
        "mr_iid": 1,
        "initiative_id": str(uuid.uuid4()),
        "task_id": str(uuid.uuid4()),
        "approval_id": None,
        "auto_merge": False,
    }
    assert dogfood_artifact_complete(incomplete) is False
    assert dogfood_artifact_complete(None) is False
    complete = {**incomplete, "approval_id": str(uuid.uuid4())}
    assert dogfood_artifact_complete(complete) is True
