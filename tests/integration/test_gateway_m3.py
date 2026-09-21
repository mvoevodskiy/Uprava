"""Gateway M3 integration tests (PLT-03, COST-01).

Full matrix unskipped across 04-03..04-10. Plan 04-03: missing key + stub execute.
"""

from __future__ import annotations

import os
import uuid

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
from governance.policy_client import OpaClient
from governance.policy_service import PolicyService
from tests.conftest import build_opa_mock_handler

_SKIP = pytest.mark.skip(reason="M3 Wave 0 stub — unskip in later plan")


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
async def gateway_client(opa_mock_transport):
    """ASGI client with OPA allow mock for Gateway smoke."""
    settings = _settings()
    get_settings.cache_clear()
    transport = opa_mock_transport("allow")
    http = httpx.AsyncClient(transport=transport, base_url="http://opa.test")
    svc = PolicyService(settings=settings, http_client=http)
    opa = OpaClient(settings=settings, http_client=http)

    app = create_app()
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_policy_service] = lambda: svc
    app.dependency_overrides[get_opa_client] = lambda: opa

    client = AsyncClient(transport=ASGITransport(app=app), base_url="http://test")
    try:
        yield client, app, http
    finally:
        await client.aclose()
        await http.aclose()
        app.dependency_overrides.clear()


@_SKIP
@pytest.mark.asyncio
async def test_gateway_allow_deny():
    """PLT-03: domain mutate via Gateway+OPA allow changes SoT; deny → no SoT change."""
    assert False, "unskip in plan 04-10"


@_SKIP
@pytest.mark.asyncio
async def test_gone_410():
    """POST /initiatives and POST /actions/request → 410; same use-case via Gateway succeeds when allow."""
    assert False, "unskip in plan 04-10"


@_SKIP
@pytest.mark.asyncio
async def test_agent_deny():
    """Agent cannot Owner-only tools (credential issue / policy revoke); Owner allow."""
    assert False, "unskip in plan 04-05"


@pytest.mark.asyncio
async def test_idempotency(gateway_client, auth_headers):
    """04-03 smoke: missing key → 400; stub write execute + replay same key."""
    client, _app, _http = gateway_client

    missing = await client.post(
        "/v1/gateway/execute",
        headers=auth_headers,
        json={"tool_id": "gateway.echo", "payload": {"x": 1}},
    )
    assert missing.status_code == 400, missing.text

    key = str(uuid.uuid4())
    first = await client.post(
        "/v1/gateway/execute",
        headers=auth_headers,
        json={
            "tool_id": "gateway.echo_write",
            "payload": {"hello": "world"},
            "idempotency_key": key,
        },
    )
    assert first.status_code == 200, first.text
    body = first.json()
    assert body["status"] == "ok"
    assert body["result"]["echo"]["hello"] == "world"

    replay = await client.post(
        "/v1/gateway/execute",
        headers=auth_headers,
        json={
            "tool_id": "gateway.echo_write",
            "payload": {"hello": "world"},
            "idempotency_key": key,
        },
    )
    assert replay.status_code == 200, replay.text
    assert replay.json()["status"] == "ok"
    assert replay.json()["result"]["echo"]["hello"] == "world"


@_SKIP
@pytest.mark.asyncio
async def test_section22():
    """§22 tool via Gateway; approval_required returns D-04 shape with no side effect."""
    assert False, "unskip in plan 04-09"


@_SKIP
@pytest.mark.asyncio
async def test_cost_live():
    """COST-01: N priced completions → N kind=model attributions."""
    assert False, "unskip in plan 04-06"


@_SKIP
@pytest.mark.asyncio
async def test_cost_skip():
    """COST-01: no price → completion OK + skip signal; writer fail ≠ model fail."""
    assert False, "unskip in plan 04-06"


@_SKIP
@pytest.mark.asyncio
async def test_external_read():
    """allow → result; deny → no outbound; simulated break → UNKNOWN (not silent SUCCESS)."""
    assert False, "unskip in plan 04-07"
