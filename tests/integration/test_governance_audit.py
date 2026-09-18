"""Governance audit event types (D-03, D-13, policy lifecycle) + health OPA bypass (D-09)."""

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
from tests.conftest import OPA_DECISION_PATH, OPA_MATRIX_PATH, build_opa_mock_handler

GOVERNANCE_AUDIT_TYPES = (
    "opa.allow",
    "opa.deny",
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
    """D-03 / T-audit: audit events for opa allow, deny, and unavailable outcomes."""
    # allow
    client, app, http = await _build_client("allow")
    try:
        async with client:
            allow = await client.post(
                "/actions/request",
                headers=auth_headers,
                json={"action_type": "research_inside_task_budget", "resource": {}},
            )
            assert allow.status_code == 200, allow.text
            assert allow.json()["decision"] == "allow"

            deny = await client.post(
                "/actions/request",
                headers=auth_headers,
                json={"action_type": "unknown_tool_xyz", "resource": {}},
            )
            # deny mock mode would be needed — switch via second client below
            assert deny.status_code in (200, 403)
    finally:
        await http.aclose()
        app.dependency_overrides.clear()

    client, app, http = await _build_client("deny")
    try:
        async with client:
            denied = await client.post(
                "/actions/request",
                headers=auth_headers,
                json={"action_type": "research_inside_task_budget", "resource": {}},
            )
            assert denied.status_code == 403, denied.text
    finally:
        await http.aclose()
        app.dependency_overrides.clear()

    client, app, http = await _build_client("http_500")
    try:
        async with client:
            down = await client.post(
                "/actions/request",
                headers=auth_headers,
                json={"action_type": "research_inside_task_budget", "resource": {}},
            )
            assert down.status_code == 403, down.text
            detail = down.json()["detail"]
            assert detail["code"] == "opa_unavailable"

            audit = await client.get("/audit/events?limit=100", headers=auth_headers)
            types = {e["event_type"] for e in audit.json()}
            assert "opa.allow" in types
            assert "opa.deny" in types
            assert "opa.unavailable" in types
    finally:
        await http.aclose()
        app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_audit_records_approval_approved_and_rejected(auth_headers):
    """D-13 / T-audit: approval.approved and approval.rejected audit event types."""
    client, app, http = await _build_client("approval_required")
    try:
        async with client:
            # Approve path
            created = await client.post(
                "/actions/request",
                headers=auth_headers,
                json={"action_type": "close_project", "resource": {}},
            )
            assert created.status_code == 202, created.text
            aid = created.json()["approval_id"]
            ver = (await client.get(f"/approvals/{aid}", headers=auth_headers)).json()[
                "version"
            ]
            ok = await client.post(
                f"/approvals/{aid}/approve",
                headers=auth_headers,
                json={"version": ver},
            )
            assert ok.status_code == 200, ok.text

            # Reject path
            created2 = await client.post(
                "/actions/request",
                headers=auth_headers,
                json={"action_type": "spend_above_limit", "resource": {}},
            )
            assert created2.status_code == 202, created2.text
            aid2 = created2.json()["approval_id"]
            ver2 = (
                await client.get(f"/approvals/{aid2}", headers=auth_headers)
            ).json()["version"]
            rej = await client.post(
                f"/approvals/{aid2}/reject",
                headers=auth_headers,
                json={"version": ver2, "reason": "too expensive"},
            )
            assert rej.status_code == 200, rej.text

            audit = await client.get("/audit/events?limit=100", headers=auth_headers)
            types = {e["event_type"] for e in audit.json()}
            assert "approval.approved" in types
            assert "approval.rejected" in types
    finally:
        await http.aclose()
        app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_audit_records_policy_promoted_and_revoked(auth_headers):
    """Policy lifecycle: policy.promoted / policy.revoked appear in audit trail."""
    assert "policy.promoted" in GOVERNANCE_AUDIT_TYPES
    assert "policy.revoked" in GOVERNANCE_AUDIT_TYPES
    client, app, http = await _build_client("allow")
    try:
        async with client:
            promo = await client.post(
                "/policies/matrix/promote",
                headers=auth_headers,
                json={
                    "action_type": "research_inside_task_budget",
                    "scope": {"project_id": "p-1"},
                },
            )
            assert promo.status_code == 200, promo.text
            assert promo.json()["autonomous"] is True

            wildcard = await client.post(
                "/policies/matrix/promote",
                headers=auth_headers,
                json={"action_type": "research_inside_task_budget", "scope": {}},
            )
            assert wildcard.status_code == 422, wildcard.text

            rev = await client.post(
                "/policies/matrix/research_inside_task_budget/revoke",
                headers=auth_headers,
            )
            assert rev.status_code == 200, rev.text
            assert rev.json()["enabled"] is False

            audit = await client.get("/audit/events?limit=100", headers=auth_headers)
            types = {e["event_type"] for e in audit.json()}
            assert "policy.promoted" in types
            assert "policy.revoked" in types
    finally:
        await http.aclose()
        app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_promote_succeeds_when_opa_matrix_sync_fails(auth_headers):
    """DB SoT: promote returns 200 even if OPA Data API PUT fails (audit opa.sync_failed)."""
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
            promo = await client.post(
                "/policies/matrix/promote",
                headers=auth_headers,
                json={
                    "action_type": "spend_above_limit",
                    "scope": {"environment": "dev", "project": "prj1"},
                },
            )
            assert promo.status_code == 200, promo.text
            body = promo.json()
            assert body["autonomous"] is True
            assert body["scope"]["environment"] == "dev"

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
