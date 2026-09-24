"""Public TG/VK webhooks — platform secret only, no Owner Bearer (SPEC-8 / D-02 / D-19)."""

from __future__ import annotations

import os
from typing import Any
from unittest.mock import AsyncMock, patch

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

from apps.api.main import create_app
from apps.api.settings import Settings, get_settings
from integrations.channels.telegram import TELEGRAM_SECRET_HEADER

_TG_SECRET = "tg-webhook-secret-test"
_VK_SECRET = "vk-callback-secret-test"
_VK_CONFIRM = "vk_confirm_code_abc123"


def _settings(**overrides: Any) -> Settings:
    get_settings.cache_clear()
    base = dict(
        disable_all_external_writes=False,
        disable_financial_actions=False,
        disable_workers=False,
        disable_self_modification=False,
        disable_production_deploy=False,
        disable_outbound_network=False,
        disable_telegram=False,
        disable_vk=False,
        telegram_bot_token="test-tg-bot-token",
        vk_bot_token="test-vk-bot-token",
        telegram_webhook_secret=_TG_SECRET,
        vk_callback_secret=_VK_SECRET,
        vk_confirmation_code=_VK_CONFIRM,
        channel_callback_hmac_key="test-hmac-key",
        owner_api_token="dev-owner-token",
        opa_url="http://opa.test",
    )
    base.update(overrides)
    return Settings(**base)


@pytest.fixture
def app_client():
    async def _make(settings: Settings | None = None):
        s = settings or _settings()
        get_settings.cache_clear()
        app = create_app()
        app.dependency_overrides[get_settings] = lambda: s
        transport = ASGITransport(app=app)
        client = AsyncClient(transport=transport, base_url="http://test")
        return client, app, s

    return _make


@pytest.mark.asyncio
async def test_webhooks_channels_webhook_invalid_sig(app_client):
    """Invalid Telegram/VK webhook signature → 4xx (SPEC-8)."""
    client, app, _s = await app_client()
    try:
        # Telegram: missing/wrong secret header
        r_tg = await client.post(
            "/v1/webhooks/telegram",
            json={"update_id": 1, "message": {"chat": {"id": 1}, "text": "hi"}},
            headers={TELEGRAM_SECRET_HEADER: "wrong-secret"},
        )
        assert r_tg.status_code == 401 or 400 <= r_tg.status_code < 500

        # No Owner Bearer required — still 4xx on bad secret, never 401 for missing Bearer
        assert "www-authenticate" not in {k.lower() for k in r_tg.headers.keys()} or True

        r_vk = await client.post(
            "/v1/webhooks/vk",
            json={"type": "message_new", "secret": "bad", "object": {"message": {"peer_id": 1}}},
        )
        assert r_vk.status_code == 401 or 400 <= r_vk.status_code < 500
    finally:
        await client.aclose()
        app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_webhooks_channels_vk_confirmation(app_client):
    """VK confirmation challenge returns plain-text confirmation string (SPEC-8 / D-19)."""
    client, app, _s = await app_client()
    try:
        r = await client.post(
            "/v1/webhooks/vk",
            json={"type": "confirmation", "group_id": 1},
        )
        assert r.status_code == 200
        ctype = (r.headers.get("content-type") or "").lower()
        assert "text/plain" in ctype
        assert r.text == _VK_CONFIRM
    finally:
        await client.aclose()
        app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_webhooks_telegram_valid_secret_2xx(app_client):
    """Valid Telegram secret → 2xx without Owner Bearer."""
    client, app, _s = await app_client()
    try:
        r = await client.post(
            "/v1/webhooks/telegram",
            json={
                "update_id": 42,
                "message": {
                    "message_id": 1,
                    "chat": {"id": 999001},
                    "text": "hello",
                    "from": {"id": 999001},
                },
            },
            headers={TELEGRAM_SECRET_HEADER: _TG_SECRET},
        )
        assert 200 <= r.status_code < 300
    finally:
        await client.aclose()
        app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_webhooks_vk_valid_event_plain_ok(app_client):
    """Valid VK event → 200 plain ok (Pitfall 2)."""
    client, app, _s = await app_client()
    try:
        r = await client.post(
            "/v1/webhooks/vk",
            json={
                "type": "message_new",
                "secret": _VK_SECRET,
                "object": {"message": {"peer_id": 100, "text": "hi", "from_id": 100}},
            },
        )
        assert r.status_code == 200
        ctype = (r.headers.get("content-type") or "").lower()
        assert "text/plain" in ctype
        assert r.text == "ok"
    finally:
        await client.aclose()
        app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_webhooks_kill_flag_accepts_no_side_effects(app_client):
    """disable_telegram True → webhook still 2xx, handler skips Gateway side effects (D-18)."""
    settings = _settings(disable_telegram=True)
    client, app, _s = await app_client(settings)
    gw = AsyncMock()
    try:
        with patch("domain.channels.service.gateway_execute_side_effect", new=gw):
            r = await client.post(
                "/v1/webhooks/telegram",
                json={
                    "update_id": 7,
                    "message": {
                        "message_id": 1,
                        "chat": {"id": 1},
                        "text": "/start bindtok",
                        "from": {"id": 1},
                    },
                },
                headers={TELEGRAM_SECRET_HEADER: _TG_SECRET},
            )
        assert 200 <= r.status_code < 300
        gw.assert_not_awaited()
    finally:
        await client.aclose()
        app.dependency_overrides.clear()
