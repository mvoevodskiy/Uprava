"""GitLab ephemeral tokens + SecretReference (CODE-05 / D-20/D-42).

Mock GitLab via httpx.MockTransport (no new deps). Bot PAT Core-only.
"""

from __future__ import annotations

import hashlib
import json
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import parse_qs, urlparse

import httpx
import pytest

from domain.secrets.gitlab_tokens import (
    BOT_TOKEN_ENV_KEYS,
    EphemeralTokenVault,
    MissingSecretReferenceError,
    build_job_inject_env,
    create_secret_reference_for_mint,
    resolve_ephemeral_token,
)
from domain.secrets.store import load_gitlab_bot_token
from integrations.adapters.gitlab_ce import GitLabCeClient, GitLabCeError
from workers.controller.podman_runtime import sanitize_job_env


class _MockGitLab:
    """In-memory GitLab CE API for Project Access Tokens + probe."""

    def __init__(self, bot_token: str = "bot-pat-core-only") -> None:
        self.bot_token = bot_token
        self.tokens: dict[int, dict[str, Any]] = {}
        self._next_id = 100
        self.revoked: set[int] = set()
        self.create_calls = 0

    def handler(self, request: httpx.Request) -> httpx.Response:
        auth = request.headers.get("PRIVATE-TOKEN", "")
        path = request.url.path
        method = request.method.upper()

        # Probe authenticated API with a project/job token
        if path == "/api/v4/user" and method == "GET":
            if auth == self.bot_token:
                return httpx.Response(200, json={"id": 1, "username": "uprava-bot"})
            for tok in self.tokens.values():
                if tok["token"] == auth and tok["id"] not in self.revoked:
                    return httpx.Response(
                        200, json={"id": tok["id"], "username": tok["name"]}
                    )
            return httpx.Response(401, json={"message": "401 Unauthorized"})

        if "/access_tokens" in path:
            if auth != self.bot_token:
                return httpx.Response(401, json={"message": "401 Unauthorized"})
            # POST /projects/:id/access_tokens
            if method == "POST" and path.rstrip("/").endswith("access_tokens"):
                self.create_calls += 1
                body = json.loads(request.content.decode() or "{}")
                tid = self._next_id
                self._next_id += 1
                token_value = f"glpat-job-{tid}-{uuid.uuid4().hex[:8]}"
                row = {
                    "id": tid,
                    "name": body.get("name", f"job-{tid}"),
                    "token": token_value,
                    "scopes": body.get("scopes", []),
                    "expires_at": body.get("expires_at"),
                    "access_level": body.get("access_level", 30),
                }
                self.tokens[tid] = row
                return httpx.Response(201, json=dict(row))
            # DELETE /projects/:id/access_tokens/:token_id
            if method == "DELETE":
                parts = path.rstrip("/").split("/")
                try:
                    token_id = int(parts[-1])
                except ValueError:
                    return httpx.Response(404)
                if token_id not in self.tokens:
                    return httpx.Response(404)
                self.revoked.add(token_id)
                return httpx.Response(204)

        return httpx.Response(404, json={"message": "Not Found"})


@pytest.mark.asyncio
async def test_gitlab_tokens_distinct_principals_two_jobs():
    """Two concurrent jobs → distinct tokens (CODE-05 / T-05-TOK)."""
    mock = _MockGitLab()
    transport = httpx.MockTransport(mock.handler)
    http = httpx.AsyncClient(transport=transport, base_url="http://gitlab.test")
    client = GitLabCeClient(
        base_url="http://gitlab.test", bot_token=mock.bot_token, client=http
    )

    expires = (datetime.now(UTC) + timedelta(days=1)).date().isoformat()
    a = await client.create_project_access_token(
        project_id=42,
        name="job-a",
        scopes=["write_repository", "api"],
        expires_at=expires,
    )
    b = await client.create_project_access_token(
        project_id=42,
        name="job-b",
        scopes=["write_repository", "api"],
        expires_at=expires,
    )
    assert a.token != b.token
    assert a.id != b.id
    assert mock.create_calls == 2
    await http.aclose()


@pytest.mark.asyncio
async def test_gitlab_tokens_bot_absent_from_job_env():
    """Bot/shared forge token absent from job env (CODE-05 / D-42)."""
    bot = "bot-pat-must-never-leak"
    mock = _MockGitLab(bot_token=bot)
    transport = httpx.MockTransport(mock.handler)
    http = httpx.AsyncClient(transport=transport, base_url="http://gitlab.test")
    client = GitLabCeClient(base_url="http://gitlab.test", bot_token=bot, client=http)
    vault = EphemeralTokenVault()

    expires = (datetime.now(UTC) + timedelta(days=1)).date().isoformat()
    minted = await client.create_project_access_token(
        project_id=7,
        name="job-env-check",
        scopes=["write_repository"],
        expires_at=expires,
    )
    ref = create_secret_reference_for_mint(
        job_id=uuid.uuid4(),
        mint=minted,
        project_id=7,
        vault=vault,
        scope="write_repository",
    )
    # Simulate ORM-less receipt (meta + vault) for inject
    env = build_job_inject_env(
        secret_ref_id=ref.id,
        vault=vault,
        bot_token=bot,
        extra={"UPRAVA_JOB_ID": "job-1", "GITLAB_BOT_TOKEN": bot},
    )
    cleaned = sanitize_job_env(env)

    assert cleaned.get("GITLAB_TOKEN") == minted.token
    assert cleaned.get("GITLAB_BOT_TOKEN") is None
    assert bot not in cleaned.values()
    for key in BOT_TOKEN_ENV_KEYS:
        assert key not in cleaned
        assert key.upper() not in {k.upper() for k in cleaned}
    await http.aclose()


@pytest.mark.asyncio
async def test_gitlab_tokens_fail_closed_missing_secret_ref():
    """Missing Secret ref → fail-closed (CODE-05 / D-20)."""
    vault = EphemeralTokenVault()
    with pytest.raises(MissingSecretReferenceError):
        resolve_ephemeral_token(secret_ref_id=uuid.uuid4(), vault=vault)

    with pytest.raises(MissingSecretReferenceError):
        build_job_inject_env(
            secret_ref_id=uuid.uuid4(),
            vault=vault,
            bot_token="bot-pat",
        )


@pytest.mark.asyncio
async def test_gitlab_tokens_revoke_then_probe_401():
    """Revoke → subsequent git/API ops with that token fail (401)."""
    mock = _MockGitLab()
    transport = httpx.MockTransport(mock.handler)
    http = httpx.AsyncClient(transport=transport, base_url="http://gitlab.test")
    client = GitLabCeClient(
        base_url="http://gitlab.test", bot_token=mock.bot_token, client=http
    )
    expires = (datetime.now(UTC) + timedelta(days=1)).date().isoformat()
    minted = await client.create_project_access_token(
        project_id=1,
        name="job-revoke",
        scopes=["api"],
        expires_at=expires,
    )
    ok = await client.probe_token(minted.token)
    assert ok is True

    await client.revoke_token(project_id=1, token_id=minted.id)
    with pytest.raises(GitLabCeError) as excinfo:
        await client.probe_token(minted.token)
    assert excinfo.value.status_code == 401
    await http.aclose()


@pytest.mark.asyncio
async def test_secret_reference_stores_receipt_not_plaintext():
    """DB SecretReference meta holds receipt/hash only — no PAT plaintext (D-19)."""
    vault = EphemeralTokenVault()
    from integrations.adapters.gitlab_ce import ProjectAccessToken

    mint = ProjectAccessToken(
        id=55,
        name="job-x",
        token="glpat-secret-plaintext",
        scopes=["api"],
        expires_at="2099-01-01",
        access_level=30,
    )
    job_id = uuid.uuid4()
    ref = create_secret_reference_for_mint(
        job_id=job_id,
        mint=mint,
        project_id=9,
        vault=vault,
        scope="api",
    )
    assert "glpat-secret-plaintext" not in json.dumps(ref.meta)
    assert ref.meta.get("token_id") == 55
    expected_hash = hashlib.sha256(mint.token.encode("utf-8")).hexdigest()
    assert ref.meta.get("token_hash") == expected_hash
    assert resolve_ephemeral_token(secret_ref_id=ref.id, vault=vault) == mint.token


def test_load_gitlab_bot_token_prefers_settings_not_job_env(monkeypatch: pytest.MonkeyPatch):
    """Bot token from Core settings/secrets — not from polluted process job keys."""
    monkeypatch.setenv("GITLAB_BOT_TOKEN", "from-env")
    monkeypatch.delenv("GITLAB_TOKEN", raising=False)

    class S:
        gitlab_bot_token = "from-settings"

    assert load_gitlab_bot_token(S()) == "from-settings"

    class Empty:
        gitlab_bot_token = ""

    assert load_gitlab_bot_token(Empty()) == "from-env"


class _MockGitLabMr(_MockGitLab):
    """Extend token mock with MR list/create + race simulation."""

    def __init__(self, bot_token: str = "bot-pat-core-only") -> None:
        super().__init__(bot_token=bot_token)
        self.mrs: list[dict[str, Any]] = []
        self.mr_create_calls = 0
        self.fail_first_create = False
        self._next_iid = 1
        self.last_create_auth: str | None = None

    def handler(self, request: httpx.Request) -> httpx.Response:
        auth = request.headers.get("PRIVATE-TOKEN", "")
        path = request.url.path
        method = request.method.upper()

        if "merge_requests" in path:
            if auth != self.bot_token:
                return httpx.Response(401, json={"message": "401 Unauthorized"})
            if method == "GET":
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
            if method == "POST":
                self.last_create_auth = auth
                self.mr_create_calls += 1
                if self.fail_first_create and self.mr_create_calls == 1:
                    # Simulate race: peer already created — surface error then findOpenMr wins
                    body = json.loads(request.content.decode() or "{}")
                    iid = self._next_iid
                    self._next_iid += 1
                    row = {
                        "iid": iid,
                        "title": body.get("title", ""),
                        "web_url": f"http://gitlab.test/p/-/merge_requests/{iid}",
                        "source_branch": body["source_branch"],
                        "target_branch": body["target_branch"],
                        "state": "opened",
                    }
                    self.mrs.append(row)
                    return httpx.Response(
                        409, json={"message": "Another open merge request already exists"}
                    )
                body = json.loads(request.content.decode() or "{}")
                iid = self._next_iid
                self._next_iid += 1
                row = {
                    "iid": iid,
                    "title": body.get("title", ""),
                    "web_url": f"http://gitlab.test/p/-/merge_requests/{iid}",
                    "source_branch": body["source_branch"],
                    "target_branch": body["target_branch"],
                    "state": "opened",
                }
                self.mrs.append(row)
                return httpx.Response(201, json=row)

        return super().handler(request)


@pytest.mark.asyncio
async def test_ensure_merge_request_idempotent_on_race():
    """ensure_merge_request creates once; race retry returns existing (D-21)."""
    mock = _MockGitLabMr()
    mock.fail_first_create = True
    transport = httpx.MockTransport(mock.handler)
    http = httpx.AsyncClient(transport=transport, base_url="http://gitlab.test")
    client = GitLabCeClient(
        base_url="http://gitlab.test", bot_token=mock.bot_token, client=http
    )

    mr = await client.ensure_merge_request(
        project_id=42,
        source_branch="job/abc",
        target_branch="main",
        title="job abc",
    )
    assert mr.iid == 1
    assert mr.source_branch == "job/abc"
    assert mock.mr_create_calls == 1
    assert len(mock.mrs) == 1

    # Second call finds existing — no extra create
    again = await client.ensure_merge_request(
        project_id=42,
        source_branch="job/abc",
        target_branch="main",
        title="job abc again",
    )
    assert again.iid == mr.iid
    assert mock.mr_create_calls == 1
    assert mock.last_create_auth == mock.bot_token
    await http.aclose()


@pytest.mark.asyncio
async def test_coding_execute_mr_true_uses_trusted_adapter(opa_mock_transport):
    """After stub SUCCEEDED + mr=true, Core adapter ensures MR — not job bot PAT."""
    import os

    from httpx import ASGITransport, AsyncClient
    from sqlalchemy import select

    from apps.api.deps import get_opa_client, get_policy_service
    from apps.api.main import create_app
    from apps.api.settings import Settings, get_settings
    from domain.tools.executors import coding as coding_mod
    from domain.tools.registry import reset_registry_for_tests
    from governance.policy_client import OpaClient
    from governance.policy_service import PolicyService
    from storage.db.models import Initiative, Job, Project
    from storage.db.session import get_session_factory
    from storage.repositories import commands
    from tests.conftest import gateway_execute
    from workers.client import WcClient

    mock = _MockGitLabMr(bot_token="core-bot-pat")
    transport = httpx.MockTransport(mock.handler)
    gl_http = httpx.AsyncClient(transport=transport, base_url="http://gitlab.test")
    gl_client = GitLabCeClient(
        base_url="http://gitlab.test", bot_token="core-bot-pat", client=gl_http
    )
    coding_mod.set_gitlab_client_override(gl_client)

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
        wc_base_url="http://wc.test",
        wc_service_token="test-wc-token",
        gitlab_base_url="http://gitlab.test",
        gitlab_bot_token="core-bot-pat",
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

    suffix = uuid.uuid4().hex[:8]
    factory = get_session_factory()
    headers = {"Authorization": "Bearer dev-owner-token"}
    try:
        async with factory() as session:
            init = Initiative(
                name=f"mr-ensure-{suffix}",
                initiative_type="OWNER_DIRECTED",
                status="active",
            )
            session.add(init)
            await session.flush()
            project = await commands.create_project(
                session, name=f"mr-proj-{suffix}", actor_id="owner"
            )
            proj = await session.get(Project, project.id)
            assert proj is not None
            proj.initiative_id = init.id
            await session.commit()
            task = await commands.create_task(
                session,
                project_id=proj.id,
                title=f"mr-task-{suffix}",
                assigned_agent_id=None,
                actor_id="owner",
            )
            task_id = task.id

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
                    "mr": True,
                    "gitlab_project_id": 42,
                    "source_branch": f"job/{suffix}",
                    "target_branch": "main",
                    "mr_title": f"MR {suffix}",
                },
                headers=headers,
            )
            assert resp.status_code == 200, resp.text
            body = resp.json()
            assert body["status"] == "ok", body
            assert body["result"]["status"] == "SUCCEEDED"
            job_id = body["result"]["job_id"]

        assert mock.mr_create_calls == 1
        assert mock.last_create_auth == "core-bot-pat"

        async with factory() as session:
            job = (
                await session.execute(select(Job).where(Job.id == uuid.UUID(job_id)))
            ).scalar_one()
            assert (job.meta or {}).get("mr_iid") == 1
            assert (job.meta or {}).get("mr_url")
    finally:
        coding_mod.set_gitlab_client_override(None)
        coding_mod.set_wc_client_override(None)
        await gl_http.aclose()
        await wc_http.aclose()
        await opa_http.aclose()
        app.dependency_overrides.clear()
        get_settings.cache_clear()
        reset_registry_for_tests()


@pytest.mark.asyncio
async def test_coding_execute_fail_closed_missing_bot_when_forge_required(
    opa_mock_transport,
):
    """gitlab_project_id without bot token → deny fail-closed (CODE-05)."""
    import os

    from httpx import ASGITransport, AsyncClient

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
    from tests.conftest import gateway_execute
    from workers.client import WcClient

    os.environ.setdefault("OWNER_API_TOKEN", "dev-owner-token")
    os.environ["DISABLE_WORKERS"] = "false"
    os.environ.pop("GITLAB_BOT_TOKEN", None)
    reset_registry_for_tests()
    get_settings.cache_clear()
    settings = Settings(
        disable_all_external_writes=False,
        disable_workers=False,
        enable_coding_workers=True,
        owner_api_token="dev-owner-token",
        opa_url="http://opa.test",
        wc_base_url="http://wc.test",
        wc_service_token="test-wc-token",
        gitlab_bot_token="",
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
        return httpx.Response(201, json={"id": str(uuid.uuid4()), "status": "RUNNING"})

    wc_http = httpx.AsyncClient(
        transport=httpx.MockTransport(wc_handler), base_url="http://wc.test"
    )
    coding_mod.set_wc_client_override(
        WcClient(base_url="http://wc.test", service_token="test-wc-token", http=wc_http)
    )

    suffix = uuid.uuid4().hex[:8]
    factory = get_session_factory()
    headers = {"Authorization": "Bearer dev-owner-token"}
    try:
        async with factory() as session:
            init = Initiative(
                name=f"fail-closed-{suffix}",
                initiative_type="OWNER_DIRECTED",
                status="active",
            )
            session.add(init)
            await session.flush()
            project = await commands.create_project(
                session, name=f"fc-proj-{suffix}", actor_id="owner"
            )
            proj = await session.get(Project, project.id)
            assert proj is not None
            proj.initiative_id = init.id
            await session.commit()
            task = await commands.create_task(
                session,
                project_id=proj.id,
                title=f"fc-task-{suffix}",
                assigned_agent_id=None,
                actor_id="owner",
            )
            task_id = task.id

        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test"
        ) as client:
            resp = await gateway_execute(
                client,
                "coding.execute",
                {
                    "task_id": str(task_id),
                    "adapter": "stub",
                    "gitlab_project_id": 99,
                },
                headers=headers,
            )
            assert resp.status_code == 200, resp.text
            body = resp.json()
            assert body["status"] == "deny"
            assert body["code"] == "forge.bot_token_missing"
    finally:
        coding_mod.set_wc_client_override(None)
        await wc_http.aclose()
        await opa_http.aclose()
        app.dependency_overrides.clear()
        get_settings.cache_clear()
        reset_registry_for_tests()
