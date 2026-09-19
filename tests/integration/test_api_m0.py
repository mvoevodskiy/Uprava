from __future__ import annotations

import os

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select, text

# Ensure settings load before app import
os.environ.setdefault("OWNER_API_TOKEN", "dev-owner-token")
os.environ.setdefault(
    "DATABASE_URL", "postgresql+asyncpg://uprava:uprava@127.0.0.1:5434/uprava"
)
os.environ.setdefault(
    "DATABASE_URL_SYNC",
    "postgresql+psycopg://uprava:uprava@127.0.0.1:5434/uprava",
)
os.environ.setdefault("REDIS_URL", "redis://127.0.0.1:6381/0")

from apps.api.main import create_app
from apps.api.settings import get_settings
from storage.db.models import AuditEvent, OutboxEvent
from storage.db.session import SessionLocal
from storage.outbox.dispatcher import OutboxDispatcher


@pytest.fixture
def auth_headers() -> dict[str, str]:
    return {"Authorization": "Bearer dev-owner-token"}


@pytest.fixture
async def client():
    get_settings.cache_clear()
    app = create_app()
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        yield ac


@pytest.mark.asyncio
async def test_health_and_version(client: AsyncClient):
    live = await client.get("/health/live")
    assert live.status_code == 200
    ready = await client.get("/health/ready")
    assert ready.status_code == 200
    ver = await client.get("/version")
    assert ver.status_code == 200
    body = ver.json()
    assert body["service"] == "uprava"
    assert "schema_version" in body


@pytest.mark.asyncio
async def test_unauthorized(client: AsyncClient):
    resp = await client.post("/projects", json={"name": "x"})
    assert resp.status_code == 401


@pytest.mark.asyncio
async def test_project_task_run_outbox_audit(client: AsyncClient, auth_headers: dict[str, str]):
    project = await client.post("/projects", headers=auth_headers, json={"name": "Alpha"})
    assert project.status_code == 201
    project_id = project.json()["id"]

    agent = await client.post(
        "/agents",
        headers=auth_headers,
        json={"name": f"ceo-m0-{project_id}", "role": "ceo"},
    )
    assert agent.status_code == 201
    agent_id = agent.json()["id"]

    task = await client.post(
        "/tasks",
        headers=auth_headers,
        json={"project_id": project_id, "title": "First task", "assigned_agent_id": agent_id},
    )
    assert task.status_code == 201
    task_id = task.json()["id"]
    assert task.json()["status"] == "CREATED"

    bad = await client.post(
        f"/tasks/{task_id}/transition",
        headers=auth_headers,
        json={"target": "RUNNING"},
    )
    assert bad.status_code == 409

    for target in ("READY", "LEASED", "RUNNING", "SUCCEEDED"):
        tr = await client.post(
            f"/tasks/{task_id}/transition",
            headers=auth_headers,
            json={"target": target},
        )
        assert tr.status_code == 200, tr.text
        assert tr.json()["status"] == target

    run = await client.post(
        f"/tasks/{task_id}/runs",
        headers=auth_headers,
        json={},
    )
    assert run.status_code == 201
    run_id = run.json()["id"]

    for target in ("READY", "LEASED", "RUNNING", "SUCCEEDED"):
        rtr = await client.post(
            f"/task-runs/{run_id}/transition",
            headers=auth_headers,
            json={"target": target},
        )
        assert rtr.status_code == 200, rtr.text

    pending = await client.get("/ops/outbox/pending", headers=auth_headers)
    assert pending.status_code == 200
    assert pending.json()["pending"] >= 1

    # Dispatch is batched (limit=100); shared compose DB may hold backlog from prior runs.
    published_total = 0
    for _ in range(50):
        dispatched = await client.post("/ops/outbox/dispatch", headers=auth_headers)
        assert dispatched.status_code == 200
        batch = dispatched.json()["published"]
        published_total += batch
        if batch == 0:
            break
    assert published_total >= 1

    pending2 = await client.get("/ops/outbox/pending", headers=auth_headers)
    assert pending2.json()["pending"] == 0

    audit = await client.get("/audit/events", headers=auth_headers)
    assert audit.status_code == 200
    types = {e["event_type"] for e in audit.json()}
    assert "project.created" in types
    assert "task.transitioned" in types

    # Restart recovery smoke: new session still sees committed state
    async with SessionLocal() as session:
        await session.execute(text("SELECT 1"))
        outbox = await session.execute(
            select(OutboxEvent).where(OutboxEvent.published_at.is_not(None))
        )
        assert len(list(outbox.scalars().all())) >= 1
        audits = await session.execute(select(AuditEvent).limit(1))
        assert audits.scalar_one_or_none() is not None


@pytest.mark.asyncio
async def test_dispatcher_direct():
    settings = get_settings()
    dispatcher = OutboxDispatcher(settings)
    await dispatcher.connect()
    try:
        async with SessionLocal() as session:
            # no unpublished required — should return 0 cleanly
            n = await dispatcher.dispatch_once(session)
            assert n >= 0
    finally:
        await dispatcher.close()
