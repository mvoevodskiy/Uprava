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
