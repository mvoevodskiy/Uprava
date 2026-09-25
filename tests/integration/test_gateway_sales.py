"""Gateway sales outbound (SPEC-09 / SPEC-10 / SPEC-11 / SPEC-12).

§16 adapters via Gateway only; outbound kill must block commercial sends.
CI: httpx.MockTransport. Live TG+VK UAT remains Phase 6 messenger smoke (SPEC-10).
"""

from __future__ import annotations

import json
import os
import uuid
from dataclasses import dataclass, field
from typing import Any
from urllib.parse import urlparse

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
from domain.tools import registry as registry_mod
from domain.tools.registry import get_registry, reset_registry_for_tests
from governance.permissions import capabilities as caps_mod
from governance.policy_client import OpaClient
from governance.policy_service import PolicyService
from tests.conftest import gateway_execute, make_avito_client

_AVITO_TOKEN = "test-avito-access-token-secret"
_WEB_KEY = "test-web-publish-key-secret"
_MARKET_KEY = "test-marketplace-key-secret"
_SOCIAL_KEY = "test-social-key-secret"
_WEB_URL = "https://publish.test/v1/publish"
_MARKET_URL = "https://marketplace.test/v1"
_SOCIAL_URL = "https://social.test/v1"


@dataclass
class MockGenericSendTransport:
    """Records POST JSON sends for web/marketplace/social CI mocks."""

    allowed_hosts: set[str] = field(default_factory=set)
    send_calls: list[dict[str, Any]] = field(default_factory=list)
    next_id: int = 3000

    def handler(self, request: httpx.Request) -> httpx.Response:
        host = request.url.host or ""
        if self.allowed_hosts and host not in self.allowed_hosts:
            return httpx.Response(404, json={"error": f"host {host}"})
        try:
            body = json.loads(request.content.decode("utf-8") or "{}")
        except (json.JSONDecodeError, UnicodeDecodeError):
            body = {}
        self.send_calls.append(
            {"method": request.method, "path": request.url.path, "body": body}
        )
        mid = self.next_id
        self.next_id += 1
        return httpx.Response(200, json={"ok": True, "id": str(mid)})


def _make_generic_client(
    mock: MockGenericSendTransport,
    *,
    base_url: str,
) -> httpx.AsyncClient:
    return httpx.AsyncClient(
        transport=httpx.MockTransport(mock.handler),
        base_url=base_url,
    )


def _settings(
    *,
    disable_outbound_network: bool = False,
    disable_all_external_writes: bool = False,
) -> Settings:
    get_settings.cache_clear()
    return Settings(
        disable_all_external_writes=disable_all_external_writes,
        disable_financial_actions=False,
        disable_workers=False,
        disable_self_modification=False,
        disable_production_deploy=False,
        disable_outbound_network=disable_outbound_network,
        disable_telegram=True,
        disable_vk=True,
        disable_payments=True,
        avito_access_token=_AVITO_TOKEN,
        avito_user_id="u-test",
        web_publish_url=_WEB_URL,
        web_publish_api_key=_WEB_KEY,
        marketplace_api_url=_MARKET_URL,
        marketplace_api_key=_MARKET_KEY,
        social_api_url=_SOCIAL_URL,
        social_api_key=_SOCIAL_KEY,
        social_network="generic",
        owner_api_token="dev-owner-token",
        opa_url="http://opa.test",
    )


@pytest.fixture
def auth_headers() -> dict[str, str]:
    return {"Authorization": "Bearer dev-owner-token"}


async def _gateway_app(settings: Settings, opa_mock_transport, opa_mode: str = "allow"):
    opa_http = httpx.AsyncClient(
        transport=opa_mock_transport(opa_mode), base_url="http://opa.test"
    )
    svc = PolicyService(settings=settings, http_client=opa_http)
    opa = OpaClient(settings=settings, http_client=opa_http)
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_policy_service] = lambda: svc
    app.dependency_overrides[get_opa_client] = lambda: opa
    return app, opa_http


def _assert_no_secret_leak(body: dict[str, Any], *secrets: str) -> None:
    dumped = json.dumps(body, default=str)
    for secret in secrets:
        assert secret not in dumped


@pytest.mark.asyncio
async def test_gateway_sales_outbound_send_not_not_implemented(
    opa_mock_transport, auth_headers
):
    """Commercial outbound send tools leave NOT_IMPLEMENTED when enabled (SPEC-10)."""
    reset_registry_for_tests()
    sales_tools = ("avito.send", "web.publish", "marketplace.send", "social.send")
    for tool_id in sales_tools:
        assert tool_id not in registry_mod._NOT_IMPLEMENTED_IDS

    from domain.tools.executors import channels as channels_mod

    # SPEC-12: Agent default caps must not include commercial outbound tools
    for tool_id in sales_tools:
        assert tool_id not in caps_mod._AGENT_GATEWAY_CAPABILITIES
        assert tool_id in channels_mod.CHANNELS_EXECUTORS
        get_registry().require(tool_id)

    settings = _settings(disable_outbound_network=False)
    get_settings.cache_clear()
    app, opa_http = await _gateway_app(settings, opa_mock_transport)

    avito_client, avito_mock = make_avito_client()
    web_host = urlparse(_WEB_URL).hostname or "publish.test"
    market_host = urlparse(_MARKET_URL).hostname or "marketplace.test"
    social_host = urlparse(_SOCIAL_URL).hostname or "social.test"
    web_mock = MockGenericSendTransport(allowed_hosts={web_host})
    market_mock = MockGenericSendTransport(allowed_hosts={market_host})
    social_mock = MockGenericSendTransport(allowed_hosts={social_host})
    web_client = _make_generic_client(web_mock, base_url=f"https://{web_host}")
    market_client = _make_generic_client(market_mock, base_url=f"https://{market_host}")
    social_client = _make_generic_client(
        social_mock, base_url=f"https://{social_host}"
    )

    channels_mod.set_avito_client_override(avito_client)
    channels_mod.set_web_client_override(web_client)
    channels_mod.set_marketplace_client_override(market_client)
    channels_mod.set_social_client_override(social_client)

    try:
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test"
        ) as client:
            cases = [
                ("avito.send", {"peer_id": "chat-1", "text": "hello avito"}, avito_mock),
                (
                    "web.publish",
                    {"peer_id": "page-home", "text": "hello web"},
                    web_mock,
                ),
                (
                    "marketplace.send",
                    {"peer_id": "listing-9", "text": "hello market"},
                    market_mock,
                ),
                (
                    "social.send",
                    {"peer_id": "acct-1", "text": "hello social"},
                    social_mock,
                ),
            ]
            for tool_id, payload, mock in cases:
                resp = await gateway_execute(
                    client, tool_id, payload, headers=auth_headers
                )
                assert resp.status_code == 200, resp.text
                body = resp.json()
                assert body["status"] == "ok", body
                assert body["result"].get("external_message_id")
                assert len(mock.send_calls) >= 1
                _assert_no_secret_leak(
                    body, _AVITO_TOKEN, _WEB_KEY, _MARKET_KEY, _SOCIAL_KEY
                )
    finally:
        channels_mod.set_avito_client_override(None)
        channels_mod.set_web_client_override(None)
        channels_mod.set_marketplace_client_override(None)
        channels_mod.set_social_client_override(None)
        await avito_client.aclose()
        await web_client.aclose()
        await market_client.aclose()
        await social_client.aclose()
        await opa_http.aclose()
        app.dependency_overrides.clear()
        reset_registry_for_tests()


@pytest.mark.asyncio
async def test_gateway_sales_outbound_kill_disable_outbound_network(
    opa_mock_transport, auth_headers
):
    """disable_outbound_network denies commercial outbound (SPEC-11)."""
    reset_registry_for_tests()
    settings = _settings(disable_outbound_network=True)
    get_settings.cache_clear()
    app, opa_http = await _gateway_app(settings, opa_mock_transport)

    from domain.tools.executors import channels as channels_mod

    avito_client, avito_mock = make_avito_client()
    channels_mod.set_avito_client_override(avito_client)

    try:
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test"
        ) as client:
            for tool_id in (
                "avito.send",
                "web.publish",
                "marketplace.send",
                "social.send",
            ):
                resp = await gateway_execute(
                    client,
                    tool_id,
                    {"peer_id": "x", "text": "should be blocked"},
                    headers=auth_headers,
                )
                assert resp.status_code == 200, resp.text
                body = resp.json()
                assert body["status"] == "deny", body
                # Core hard_kill or executor outbound.disabled — both fail-closed
                assert body.get("code") in {
                    "hard_kill",
                    "outbound.disabled",
                }, body
            assert len(avito_mock.send_calls) == 0
    finally:
        channels_mod.set_avito_client_override(None)
        await avito_client.aclose()
        await opa_http.aclose()
        app.dependency_overrides.clear()
        reset_registry_for_tests()
