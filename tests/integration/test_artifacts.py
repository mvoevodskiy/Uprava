"""Core local-volume artifacts (D-14 / OWNER-PREP §8 lock 1).

Roundtrip: presign → PUT → GET. Auth deny + path traversal rejected.
"""

from __future__ import annotations

import hashlib
import uuid
from pathlib import Path

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select

from apps.api.main import create_app
from apps.api.routes.workers_callbacks import hash_job_token, mint_job_token
from apps.api.settings import get_settings
from storage.db.models import Job, Project, Task
from storage.db.session import get_session_factory


@pytest.fixture
def artifacts_root(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    root = tmp_path / "artifacts"
    root.mkdir()
    monkeypatch.setenv("ARTIFACTS_ROOT", str(root))
    monkeypatch.setenv("OWNER_API_TOKEN", "dev-owner-token")
    get_settings.cache_clear()
    return root


@pytest.fixture
async def api_client(artifacts_root: Path):
    app = create_app()
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        yield ac


async def _seed_job_with_token() -> tuple[str, str]:
    """Create Project/Task/Job with callback_token_hash; return (job_id, plaintext_token)."""
    factory = get_session_factory()
    token = mint_job_token()
    async with factory() as session:
        project = Project(name=f"art-proj-{uuid.uuid4().hex[:8]}")
        session.add(project)
        await session.flush()
        task = Task(project_id=project.id, title="artifact test", status="CREATED")
        session.add(task)
        await session.flush()
        job = Job(
            task_id=task.id,
            status="RUNNING",
            profile="coding_default",
            adapter="stub",
            meta={"callback_token_hash": hash_job_token(token)},
        )
        session.add(job)
        await session.commit()
        return str(job.id), token


@pytest.mark.asyncio
async def test_artifacts_presign_put_get_roundtrip(api_client: AsyncClient, artifacts_root: Path):
    job_id, token = await _seed_job_with_token()
    headers = {"Authorization": f"Bearer {token}"}
    key = "reports/result.json"
    payload = b'{"ok": true, "n": 42}'

    presign = await api_client.post(
        "/v1/artifacts/presign",
        headers=headers,
        json={"job_id": job_id, "key": key},
    )
    assert presign.status_code == 200, presign.text
    body = presign.json()
    assert "upload_url" in body
    assert body.get("artifact_id")
    upload_url = body["upload_url"]

    put = await api_client.put(
        upload_url,
        headers={**headers, "Content-Type": "application/octet-stream"},
        content=payload,
    )
    assert put.status_code in {200, 201}, put.text

    artifact_id = body["artifact_id"]
    got = await api_client.get(f"/v1/artifacts/{artifact_id}", headers=headers)
    assert got.status_code == 200
    assert got.content == payload

    # Blob on disk under ARTIFACTS_ROOT/{job_id}/...
    stored = list(artifacts_root.rglob("result.json"))
    assert stored, f"expected blob under {artifacts_root}"


@pytest.mark.asyncio
async def test_artifacts_unauthorized_denied(api_client: AsyncClient):
    r = await api_client.post(
        "/v1/artifacts/presign",
        json={"job_id": str(uuid.uuid4()), "key": "x.bin"},
    )
    assert r.status_code in {401, 403}


@pytest.mark.asyncio
async def test_artifacts_path_traversal_rejected(api_client: AsyncClient):
    job_id, token = await _seed_job_with_token()
    headers = {"Authorization": f"Bearer {token}"}
    r = await api_client.post(
        "/v1/artifacts/presign",
        headers=headers,
        json={"job_id": job_id, "key": "../etc/passwd"},
    )
    assert r.status_code == 400


@pytest.mark.asyncio
async def test_stub_collect_artifacts_uses_core_upload(api_client: AsyncClient, artifacts_root: Path):
    """Stub collect_artifacts uploads via Core /artifacts/presign (D-14)."""
    from workers.adapters.stub import StubCodingRuntime, _FIXTURE_BLOB

    job_id, token = await _seed_job_with_token()
    runtime = StubCodingRuntime(
        core_base_url="http://test",
        job_token=token,
        http=api_client,
    )
    refs = await runtime.collect_artifacts(job_id)
    assert len(refs) == 1
    assert refs[0].key == "stub-result.json"
    assert refs[0].artifact_id
    got = await api_client.get(
        f"/v1/artifacts/{refs[0].artifact_id}",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert got.status_code == 200
    assert got.content == _FIXTURE_BLOB
