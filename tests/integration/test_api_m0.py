"""M0 API integration — health/ops stay direct; former CRUD expects 410 (PLT-03)."""

from __future__ import annotations

import os

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text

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
async def test_unauthorized_ops(client: AsyncClient):
    resp = await client.get("/audit/events")
    assert resp.status_code == 401


@pytest.mark.asyncio
async def test_retired_m0_crud_gone(client: AsyncClient, auth_headers: dict[str, str]):
    """Former Owner CRUD JSON is 410 — domain mutations go through Gateway."""
    project = await client.post(
        "/projects", headers=auth_headers, json={"name": "Alpha"}
    )
    assert project.status_code == 410, project.text

    agent = await client.post(
        "/agents",
        headers=auth_headers,
        json={"name": "ceo-m0", "role": "ceo"},
    )
    assert agent.status_code == 410, agent.text

    task = await client.post(
        "/tasks",
        headers=auth_headers,
        json={"project_id": "00000000-0000-0000-0000-000000000001", "title": "x"},
    )
    assert task.status_code == 410, task.text


@pytest.mark.asyncio
async def test_ops_audit_still_direct(
    client: AsyncClient, auth_headers: dict[str, str]
):
    """RESEARCH Q1: /audit/events and /ops/* remain Owner Bearer ops allowlist."""
    pending = await client.get("/ops/outbox/pending", headers=auth_headers)
    assert pending.status_code == 200
    assert "pending" in pending.json()

    dispatched = await client.post("/ops/outbox/dispatch", headers=auth_headers)
    assert dispatched.status_code == 200
    assert "published" in dispatched.json()

    audit = await client.get("/audit/events", headers=auth_headers)
    assert audit.status_code == 200
    assert isinstance(audit.json(), list)


@pytest.mark.asyncio
async def test_dispatcher_direct():
    settings = get_settings()
    dispatcher = OutboxDispatcher(settings)
    await dispatcher.connect()
    try:
        async with SessionLocal() as session:
            await session.execute(text("SELECT 1"))
            n = await dispatcher.dispatch_once(session)
            assert n >= 0
    finally:
        await dispatcher.close()
