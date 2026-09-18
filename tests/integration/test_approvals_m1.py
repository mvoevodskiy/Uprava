"""Approvals M1 create / resolve / expire / conflict (D-10–D-13, PLT-02).

Threat: T-02-02 — second resolve with stale version → 409.
Auth (T-02-03): Bearer required on all resolve paths.
"""

from __future__ import annotations

import os
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import update

os.environ.setdefault("OWNER_API_TOKEN", "dev-owner-token")
os.environ.setdefault(
    "DATABASE_URL", "postgresql+asyncpg://uprava:uprava@127.0.0.1:5434/uprava"
)
os.environ.setdefault(
    "DATABASE_URL_SYNC",
    "postgresql+psycopg://uprava:uprava@127.0.0.1:5434/uprava",
)
os.environ.setdefault("REDIS_URL", "redis://127.0.0.1:6381/0")
# Integration tests exercise PEP/OPA path — kill switches off so matrix decisions reach OPA mock.
os.environ["DISABLE_ALL_EXTERNAL_WRITES"] = "false"
os.environ["DISABLE_FINANCIAL_ACTIONS"] = "false"
os.environ["DISABLE_WORKERS"] = "false"
os.environ["DISABLE_SELF_MODIFICATION"] = "false"
os.environ["DISABLE_PRODUCTION_DEPLOY"] = "false"
os.environ["DISABLE_OUTBOUND_NETWORK"] = "false"

from apps.api.deps import get_opa_client, get_policy_service
from apps.api.main import create_app
from apps.api.settings import Settings, get_settings
from domain.policies.seed import seed_approval_matrix
from governance.policy_client import OpaClient
from governance.policy_service import PolicyService
from storage.db.models import Approval
from storage.db.session import SessionLocal
from tests.conftest import build_opa_mock_handler


def _settings() -> Settings:
    get_settings.cache_clear()
    return Settings(
        disable_all_external_writes=False,
        disable_financial_actions=False,
        disable_workers=False,
        disable_self_modification=False,
        disable_production_deploy=False,
        disable_outbound_network=False,
        owner_api_token="dev-owner-token",
        opa_url="http://opa.test",
    )


@pytest.fixture
def auth_headers() -> dict[str, str]:
    return {"Authorization": "Bearer dev-owner-token"}


@pytest.fixture
async def client_factory(opa_mock_transport):
    """Build ASGI client with injectable OPA mock mode."""

    async def _make(mode: str = "approval_required") -> AsyncClient:
        settings = _settings()
        get_settings.cache_clear()
        transport = opa_mock_transport(mode)
        http = httpx.AsyncClient(transport=transport, base_url="http://opa.test")
        svc = PolicyService(settings=settings, http_client=http)
        opa = OpaClient(settings=settings, http_client=http)

        app = create_app()
        app.dependency_overrides[get_settings] = lambda: settings
        app.dependency_overrides[get_policy_service] = lambda: svc
        app.dependency_overrides[get_opa_client] = lambda: opa

        async with SessionLocal() as session:
            await seed_approval_matrix(session)
            await session.commit()

        return AsyncClient(transport=ASGITransport(app=app), base_url="http://test"), app, http

    return _make


async def _running_task(client: AsyncClient, headers: dict[str, str]) -> str:
    project = await client.post("/projects", headers=headers, json={"name": "gov-m1"})
    assert project.status_code == 201, project.text
    project_id = project.json()["id"]
    task = await client.post(
        "/tasks",
        headers=headers,
        json={"project_id": project_id, "title": "needs approval"},
    )
    assert task.status_code == 201, task.text
    task_id = task.json()["id"]
    for target in ("READY", "LEASED", "RUNNING"):
        tr = await client.post(
            f"/tasks/{task_id}/transition",
            headers=headers,
            json={"target": target},
        )
        assert tr.status_code == 200, tr.text
    return task_id


@pytest.mark.asyncio
async def test_create_pending_approval_with_expires_at(client_factory, auth_headers):
    """D-11 / D-12: approval_required → 202 PENDING + expires_at; Task WAITING_APPROVAL."""
    client, app, http = await client_factory("approval_required")
    try:
        async with client:
            task_id = await _running_task(client, auth_headers)
            resp = await client.post(
                "/actions/request",
                headers=auth_headers,
                json={
                    "action_type": "spend_above_limit",
                    "resource": {"amount": 5000},
                    "task_id": task_id,
                    "environment": "dev",
                },
            )
            assert resp.status_code == 202, resp.text
            body = resp.json()
            assert body["decision"] == "approval_required"
            assert body["approval_id"] is not None

            detail = await client.get(
                f"/approvals/{body['approval_id']}", headers=auth_headers
            )
            assert detail.status_code == 200, detail.text
            appr = detail.json()
            assert appr["status"] == "PENDING"
            assert appr["expires_at"]
            assert appr["version"] == 1
            assert appr["action_type"] == "spend_above_limit"
            assert appr["resource"]["amount"] == 5000

            task = await client.get(f"/tasks/{task_id}", headers=auth_headers)
            assert task.json()["status"] == "WAITING_APPROVAL"
    finally:
        await http.aclose()
        app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_approve_with_version_moves_task_to_running(client_factory, auth_headers):
    """D-13: approve with matching version → APPROVED; Task → RUNNING."""
    client, app, http = await client_factory("approval_required")
    try:
        async with client:
            task_id = await _running_task(client, auth_headers)
            created = await client.post(
                "/actions/request",
                headers=auth_headers,
                json={
                    "action_type": "close_project",
                    "resource": {"project": "alpha"},
                    "task_id": task_id,
                },
            )
            assert created.status_code == 202, created.text
            approval_id = created.json()["approval_id"]
            detail = await client.get(f"/approvals/{approval_id}", headers=auth_headers)
            version = detail.json()["version"]

            approved = await client.post(
                f"/approvals/{approval_id}/approve",
                headers=auth_headers,
                json={"version": version},
            )
            assert approved.status_code == 200, approved.text
            assert approved.json()["status"] == "APPROVED"

            task = await client.get(f"/tasks/{task_id}", headers=auth_headers)
            assert task.json()["status"] == "RUNNING"
    finally:
        await http.aclose()
        app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_reject_moves_task_to_failed_with_reason(client_factory, auth_headers):
    """D-13: reject → Task FAILED + reason in audit."""
    client, app, http = await client_factory("approval_required")
    try:
        async with client:
            task_id = await _running_task(client, auth_headers)
            created = await client.post(
                "/actions/request",
                headers=auth_headers,
                json={
                    "action_type": "reallocate_capital",
                    "resource": {},
                    "task_id": task_id,
                },
            )
            assert created.status_code == 202, created.text
            approval_id = created.json()["approval_id"]
            version = (
                await client.get(f"/approvals/{approval_id}", headers=auth_headers)
            ).json()["version"]

            rejected = await client.post(
                f"/approvals/{approval_id}/reject",
                headers=auth_headers,
                json={"version": version, "reason": "budget freeze"},
            )
            assert rejected.status_code == 200, rejected.text
            assert rejected.json()["status"] == "REJECTED"

            task = await client.get(f"/tasks/{task_id}", headers=auth_headers)
            assert task.json()["status"] == "FAILED"

            audit = await client.get("/audit/events?limit=50", headers=auth_headers)
            assert audit.status_code == 200
            types = {e["event_type"] for e in audit.json()}
            assert "approval.rejected" in types
            rejected_events = [
                e for e in audit.json() if e["event_type"] == "approval.rejected"
            ]
            assert any(
                (e.get("payload") or {}).get("reason") == "budget freeze"
                for e in rejected_events
            )
    finally:
        await http.aclose()
        app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_second_resolve_returns_409(client_factory, auth_headers):
    """D-13 / T-02-02: optimistic version conflict on second resolve → HTTP 409."""
    client, app, http = await client_factory("approval_required")
    try:
        async with client:
            task_id = await _running_task(client, auth_headers)
            created = await client.post(
                "/actions/request",
                headers=auth_headers,
                json={
                    "action_type": "launch_new_commercial_project",
                    "resource": {},
                    "task_id": task_id,
                },
            )
            assert created.status_code == 202, created.text
            approval_id = created.json()["approval_id"]
            version = (
                await client.get(f"/approvals/{approval_id}", headers=auth_headers)
            ).json()["version"]

            first = await client.post(
                f"/approvals/{approval_id}/approve",
                headers=auth_headers,
                json={"version": version},
            )
            assert first.status_code == 200, first.text

            second = await client.post(
                f"/approvals/{approval_id}/approve",
                headers=auth_headers,
                json={"version": version},
            )
            assert second.status_code == 409, second.text
    finally:
        await http.aclose()
        app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_past_expires_at_becomes_expired(client_factory, auth_headers):
    """D-11: past expires_at → EXPIRED; cannot approve."""
    client, app, http = await client_factory("approval_required")
    try:
        async with client:
            created = await client.post(
                "/actions/request",
                headers=auth_headers,
                json={
                    "action_type": "standard_contract",
                    "resource": {"vendor": "acme"},
                },
            )
            assert created.status_code == 202, created.text
            approval_id = created.json()["approval_id"]

            async with SessionLocal() as session:
                await session.execute(
                    update(Approval)
                    .where(Approval.id == approval_id)
                    .values(expires_at=datetime.now(UTC) - timedelta(hours=1))
                )
                await session.commit()

            detail = await client.get(f"/approvals/{approval_id}", headers=auth_headers)
            assert detail.status_code == 200
            assert detail.json()["status"] == "EXPIRED"

            bad = await client.post(
                f"/approvals/{approval_id}/approve",
                headers=auth_headers,
                json={"version": detail.json()["version"]},
            )
            assert bad.status_code == 409, bad.text
    finally:
        await http.aclose()
        app.dependency_overrides.clear()
