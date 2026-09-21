"""Approvals M1 — retired REST → 410; approve/reject via Gateway (D-35 / PLT-03)."""

from __future__ import annotations

import os
from datetime import UTC, datetime, timedelta
from uuid import uuid4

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
os.environ["DISABLE_ALL_EXTERNAL_WRITES"] = "false"
os.environ["DISABLE_FINANCIAL_ACTIONS"] = "false"
os.environ["DISABLE_WORKERS"] = "false"
os.environ["DISABLE_SELF_MODIFICATION"] = "false"
os.environ["DISABLE_PRODUCTION_DEPLOY"] = "false"
os.environ["DISABLE_OUTBOUND_NETWORK"] = "false"

from apps.api.deps import get_opa_client, get_policy_service
from apps.api.main import create_app
from apps.api.settings import Settings, get_settings
from domain.approvals.service import create_action_request_with_approval
from domain.policies.seed import seed_approval_matrix
from governance.policy_client import OpaClient
from governance.policy_service import PolicyService
from storage.db.models import Approval
from storage.db.session import SessionLocal
from tests.conftest import gateway_execute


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

    async def _make(mode: str = "allow") -> tuple[AsyncClient, object, httpx.AsyncClient]:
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

        return (
            AsyncClient(transport=ASGITransport(app=app), base_url="http://test"),
            app,
            http,
        )

    return _make


async def _seed_pending_approval() -> tuple[str, int]:
    """Create Approval SoT directly (REST /actions/request is 410)."""
    async with SessionLocal() as session:
        await seed_approval_matrix(session)
        _ar, approval = await create_action_request_with_approval(
            session,
            action_type="spend_above_limit",
            actor_id="owner",
            actor_type="owner",
            resource={"task_id": str(uuid4())},
            constraints={},
            required_actor_type="owner",
            opa_decision={
                "allow": True,
                "approval_required": True,
                "constraints": {},
                "error": None,
            },
            task_id=None,
        )
        await session.commit()
        return str(approval.id), int(approval.version)


@pytest.mark.asyncio
async def test_retired_approvals_and_actions_gone(
    client_factory, auth_headers: dict[str, str]
):
    """D-35: /actions/request and /approvals/* JSON → 410."""
    client, app, http = await client_factory("allow")
    try:
        action = await client.post(
            "/actions/request",
            headers=auth_headers,
            json={
                "action_type": "spend_above_limit",
                "resource": {},
                "environment": "dev",
            },
        )
        assert action.status_code == 410, action.text

        listed = await client.get("/approvals", headers=auth_headers)
        assert listed.status_code == 410, listed.text

        aid = str(uuid4())
        detail = await client.get(f"/approvals/{aid}", headers=auth_headers)
        assert detail.status_code == 410, detail.text

        approve = await client.post(
            f"/approvals/{aid}/approve",
            headers=auth_headers,
            json={"version": 1},
        )
        assert approve.status_code == 410, approve.text
    finally:
        await client.aclose()
        await http.aclose()
        app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_gateway_approve_reject(
    client_factory, auth_headers: dict[str, str]
):
    """Approve/reject via Gateway tools after seeding Approval SoT."""
    client, app, http = await client_factory("allow")
    try:
        approval_id, version = await _seed_pending_approval()
        ok = await gateway_execute(
            client,
            "approval.approve",
            {"approval_id": approval_id, "version": version},
            headers=auth_headers,
        )
        assert ok.status_code == 200, ok.text
        assert ok.json()["status"] == "ok"
        assert ok.json()["result"]["status"] == "APPROVED"

        # Second approve with stale version → conflict
        conflict = await gateway_execute(
            client,
            "approval.approve",
            {"approval_id": approval_id, "version": version},
            headers=auth_headers,
        )
        assert conflict.status_code in (200, 409)
        if conflict.status_code == 200:
            assert conflict.json()["status"] == "conflict"

        # Fresh approval → reject
        reject_id, reject_ver = await _seed_pending_approval()
        rejected = await gateway_execute(
            client,
            "approval.reject",
            {
                "approval_id": reject_id,
                "version": reject_ver,
                "reason": "not now",
            },
            headers=auth_headers,
        )
        assert rejected.status_code == 200, rejected.text
        assert rejected.json()["status"] == "ok"
        assert rejected.json()["result"]["status"] == "REJECTED"
    finally:
        await client.aclose()
        await http.aclose()
        app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_gateway_approve_expired(
    client_factory, auth_headers: dict[str, str]
):
    """Expired Approval cannot be approved via Gateway."""
    client, app, http = await client_factory("allow")
    try:
        approval_id, version = await _seed_pending_approval()
        async with SessionLocal() as session:
            await session.execute(
                update(Approval)
                .where(Approval.id == approval_id)
                .values(expires_at=datetime.now(UTC) - timedelta(hours=1))
            )
            await session.commit()

        resp = await gateway_execute(
            client,
            "approval.approve",
            {"approval_id": approval_id, "version": version},
            headers=auth_headers,
        )
        # ApprovalExpiredError → Gateway conflict (HTTP 409)
        assert resp.status_code == 409, resp.text
        detail = resp.json().get("detail", resp.json())
        assert detail.get("status") == "conflict" or "expir" in str(detail).lower()
    finally:
        await client.aclose()
        await http.aclose()
        app.dependency_overrides.clear()
