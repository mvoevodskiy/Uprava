"""Governance audit event types under Gateway (D-03, D-13, D-35) + health OPA bypass (D-09)."""

from __future__ import annotations

import os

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
from storage.db.session import SessionLocal
from tests.conftest import (
    OPA_DECISION_PATH,
    OPA_MATRIX_PATH,
    build_opa_mock_handler,
    gateway_execute,
)

GOVERNANCE_AUDIT_TYPES = (
    "gateway.execute.post",
    "opa.unavailable",
    "approval.approved",
    "approval.rejected",
    "policy.promoted",
    "policy.revoked",
)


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


async def _build_client(mode: str, call_counter: dict | None = None):
    settings = _settings()
    base_handler = build_opa_mock_handler(mode)

    def handler(request: httpx.Request) -> httpx.Response:
        if call_counter is not None:
            call_counter["n"] = call_counter.get("n", 0) + 1
            call_counter.setdefault("paths", []).append(request.url.path)
        return base_handler(request)

    transport = httpx.MockTransport(handler)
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

    client = AsyncClient(transport=ASGITransport(app=app), base_url="http://test")
    return client, app, http


@pytest.mark.asyncio
async def test_audit_records_opa_allow_deny_unavailable(auth_headers):
    """D-03: Gateway allow/deny/unavailable leave auditable trail (410 world)."""
    client, app, http = await _build_client("allow")
    try:
        async with client:
            allow = await gateway_execute(
                client,
                "research_inside_task_budget",
                {"resource": {}},
                headers=auth_headers,
            )
            assert allow.status_code == 200, allow.text
            assert allow.json()["status"] == "ok"
    finally:
        await http.aclose()
        app.dependency_overrides.clear()

    client, app, http = await _build_client("deny")
    try:
        async with client:
            denied = await gateway_execute(
                client,
                "research_inside_task_budget",
                {"resource": {}},
                headers=auth_headers,
            )
            assert denied.status_code == 200, denied.text
            assert denied.json()["status"] == "deny"
    finally:
        await http.aclose()
        app.dependency_overrides.clear()

    client, app, http = await _build_client("http_500")
    try:
        async with client:
            down = await gateway_execute(
                client,
                "research_inside_task_budget",
                {"resource": {}},
                headers=auth_headers,
            )
            assert down.status_code == 200, down.text
            body = down.json()
            assert body["status"] == "deny"
            assert body.get("code") == "opa_unavailable"

            audit = await client.get("/audit/events?limit=100", headers=auth_headers)
            types = {e["event_type"] for e in audit.json()}
            assert "gateway.execute.post" in types
            assert "opa.unavailable" in types
    finally:
        await http.aclose()
        app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_audit_records_approval_approved_and_rejected(auth_headers):
    """D-13 / D-35: approval.approved / rejected via Gateway tools."""
    from uuid import uuid4

    from domain.approvals.service import create_action_request_with_approval

    client, app, http = await _build_client("allow")
    try:
        async with client:
            async with SessionLocal() as session:
                await seed_approval_matrix(session)
                _ar, approval = await create_action_request_with_approval(
                    session,
                    action_type="close_project",
                    actor_id="owner",
                    actor_type="owner",
                    resource={},
                    required_actor_type="owner",
                    opa_decision={
                        "allow": True,
                        "approval_required": True,
                        "constraints": {},
                        "error": None,
                    },
                )
                await session.commit()
                aid = str(approval.id)
                ver = int(approval.version)

            ok = await gateway_execute(
                client,
                "approval.approve",
                {"approval_id": aid, "version": ver},
                headers=auth_headers,
            )
            assert ok.status_code == 200, ok.text
            assert ok.json()["status"] == "ok"

            async with SessionLocal() as session:
                _ar2, approval2 = await create_action_request_with_approval(
                    session,
                    action_type="spend_above_limit",
                    actor_id="owner",
                    actor_type="owner",
                    resource={"task_id": str(uuid4())},
                    required_actor_type="owner",
                    opa_decision={
                        "allow": True,
                        "approval_required": True,
                        "constraints": {},
                        "error": None,
                    },
                )
                await session.commit()
                aid2 = str(approval2.id)
                ver2 = int(approval2.version)

            rej = await gateway_execute(
                client,
                "approval.reject",
                {
                    "approval_id": aid2,
                    "version": ver2,
                    "reason": "too expensive",
                },
                headers=auth_headers,
            )
            assert rej.status_code == 200, rej.text
            assert rej.json()["status"] == "ok"

            audit = await client.get("/audit/events?limit=100", headers=auth_headers)
            types = {e["event_type"] for e in audit.json()}
            assert "approval.approved" in types
            assert "approval.rejected" in types
    finally:
        await http.aclose()
        app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_audit_records_policy_promoted_and_revoked(auth_headers):
    """Policy lifecycle via Gateway: policy.promoted / policy.revoked."""
    assert "policy.promoted" in GOVERNANCE_AUDIT_TYPES
    assert "policy.revoked" in GOVERNANCE_AUDIT_TYPES
    client, app, http = await _build_client("allow")
    try:
        async with client:
            promo = await gateway_execute(
                client,
                "policy.always_allow",
                {
                    "action_type": "research_inside_task_budget",
                    "scope": {"project_id": "p-1"},
                },
                headers=auth_headers,
            )
            assert promo.status_code == 200, promo.text
            assert promo.json()["status"] == "ok"
            assert promo.json()["result"]["autonomous"] is True

            wildcard = await gateway_execute(
                client,
                "policy.always_allow",
                {
                    "action_type": "research_inside_task_budget",
                    "scope": {},
                },
                headers=auth_headers,
            )
            assert wildcard.status_code == 200, wildcard.text
            assert wildcard.json()["status"] in {"deny", "conflict"}

            rev = await gateway_execute(
                client,
                "policy.revoke",
                {"action_type": "research_inside_task_budget"},
                headers=auth_headers,
            )
            assert rev.status_code == 200, rev.text
            assert rev.json()["status"] == "ok"
            assert rev.json()["result"]["enabled"] is False

            audit = await client.get("/audit/events?limit=100", headers=auth_headers)
            types = {e["event_type"] for e in audit.json()}
            assert "policy.promoted" in types
            assert "policy.revoked" in types
    finally:
        await http.aclose()
        app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_promote_succeeds_when_opa_matrix_sync_fails(auth_headers):
    """DB SoT: policy.always_allow ok even if OPA Data API PUT fails."""
    settings = _settings()

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == OPA_MATRIX_PATH and request.method == "PUT":
            return httpx.Response(503, json={"message": "opa down"})
        if request.url.path == OPA_DECISION_PATH and request.method == "POST":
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

    transport = httpx.MockTransport(handler)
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

    client = AsyncClient(transport=ASGITransport(app=app), base_url="http://test")
    try:
        async with client:
            promo = await gateway_execute(
                client,
                "policy.always_allow",
                {
                    "action_type": "spend_above_limit",
                    "scope": {"environment": "dev", "project": "prj1"},
                },
                headers=auth_headers,
            )
            assert promo.status_code == 200, promo.text
            body = promo.json()
            assert body["status"] == "ok"
            assert body["result"]["autonomous"] is True
            assert body["result"]["scope"]["environment"] == "dev"

            audit = await client.get("/audit/events?limit=100", headers=auth_headers)
            types = {e["event_type"] for e in audit.json()}
            assert "policy.promoted" in types
            assert "opa.sync_failed" in types
    finally:
        await http.aclose()
        app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_health_live_does_not_call_opa(auth_headers):
    """D-09: GET /health/live never hits OPA Decision API."""
    counter: dict = {"n": 0, "paths": []}
    client, app, http = await _build_client("allow", call_counter=counter)
    try:
        async with client:
            live = await client.get("/health/live")
            assert live.status_code == 200
            assert counter["n"] == 0
            assert OPA_DECISION_PATH not in counter["paths"]
    finally:
        await http.aclose()
        app.dependency_overrides.clear()
