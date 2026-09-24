"""Gateway telegram.send / vk.send (CHAT-03 / T-6-03).

CI uses MockTransport. Optional live smoke: UPRAVA_MESSENGER_SMOKE=1 + @pytest.mark.lan (D-20).
"""

from __future__ import annotations

import json
import os
import uuid
from typing import Any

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
from governance.policy_client import OpaClient
from governance.policy_service import PolicyService
from integrations.channels.fixtures import (
    MockTelegramTransport,
    MockVkTransport,
    make_telegram_client,
    make_vk_client,
)
from storage.db.models import ChannelPeer
from storage.db.session import get_session_factory
from tests.conftest import agent_auth_headers, gateway_execute, issue_agent_token

_TG_TOKEN = "test-tg-bot-token-secret"
_VK_TOKEN = "test-vk-bot-token-secret"


def _settings(
    *,
    disable_telegram: bool = False,
    disable_vk: bool = False,
    disable_all_external_writes: bool = False,
) -> Settings:
    get_settings.cache_clear()
    return Settings(
        disable_all_external_writes=disable_all_external_writes,
        disable_financial_actions=False,
        disable_workers=False,
        disable_self_modification=False,
        disable_production_deploy=False,
        disable_outbound_network=False,
        disable_telegram=disable_telegram,
        disable_vk=disable_vk,
        telegram_bot_token=_TG_TOKEN,
        vk_bot_token=_VK_TOKEN,
        telegram_bot_username="uprava_test_bot",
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


async def _seed_peer(channel: str, peer_id: str) -> uuid.UUID:
    factory = get_session_factory()
    async with factory() as session:
        row = ChannelPeer(channel=channel, peer_id=peer_id)
        session.add(row)
        await session.commit()
        return row.id


def _assert_no_token_leak(body: dict[str, Any], *tokens: str) -> None:
    dumped = json.dumps(body, default=str)
    for token in tokens:
        assert token not in dumped


@pytest.mark.asyncio
async def test_gateway_channels_send_live_not_not_implemented(
    opa_mock_transport, auth_headers
):
    """telegram.send / vk.send leave NOT_IMPLEMENTED when enabled (CHAT-03)."""
    reset_registry_for_tests()
    assert "telegram.send" not in registry_mod._NOT_IMPLEMENTED_IDS
    assert "vk.send" not in registry_mod._NOT_IMPLEMENTED_IDS

    from domain.tools.executors import channels as channels_mod

    reg = get_registry()
    for tool_id in ("telegram.send", "vk.send"):
        reg.require(tool_id)
        assert tool_id in channels_mod.CHANNELS_EXECUTORS

    settings = _settings(disable_telegram=False, disable_vk=False)
    get_settings.cache_clear()
    app, opa_http = await _gateway_app(settings, opa_mock_transport)

    tg_mock = MockTelegramTransport(bot_token=_TG_TOKEN)
    vk_mock = MockVkTransport(bot_token=_VK_TOKEN)
    tg_client, _ = make_telegram_client(tg_mock)
    vk_client, _ = make_vk_client(vk_mock)
    channels_mod.set_telegram_client_override(tg_client)
    channels_mod.set_vk_client_override(vk_client)

    peer_tg = f"tg-{uuid.uuid4().hex[:8]}"
    peer_vk = str(10_000_000 + (uuid.uuid4().int % 1_000_000))
    await _seed_peer("telegram", peer_tg)
    await _seed_peer("vk", peer_vk)

    try:
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test"
        ) as client:
            tg_resp = await gateway_execute(
                client,
                "telegram.send",
                {"peer_id": peer_tg, "text": "hello tg"},
                headers=auth_headers,
            )
            assert tg_resp.status_code == 200, tg_resp.text
            tg_body = tg_resp.json()
            assert tg_body["status"] == "ok"
            assert tg_body["result"].get("external_message_id")
            _assert_no_token_leak(tg_body, _TG_TOKEN, _VK_TOKEN)
            assert len(tg_mock.send_calls) == 1

            vk_resp = await gateway_execute(
                client,
                "vk.send",
                {"peer_id": peer_vk, "text": "hello vk"},
                headers=auth_headers,
            )
            assert vk_resp.status_code == 200, vk_resp.text
            vk_body = vk_resp.json()
            assert vk_body["status"] == "ok"
            assert vk_body["result"].get("external_message_id")
            _assert_no_token_leak(vk_body, _TG_TOKEN, _VK_TOKEN)
            assert len(vk_mock.send_calls) == 1

            # Agent without telegram.send capability → deny (Pitfall 5 / CHAT-03)
            agent_id, plaintext = await issue_agent_token()
            agent_headers = agent_auth_headers(plaintext)
            # Rebind OPA capability mode for agent check
            await opa_http.aclose()
            app.dependency_overrides.clear()
            app2, opa_http2 = await _gateway_app(
                settings, opa_mock_transport, opa_mode="capability"
            )
            async with AsyncClient(
                transport=ASGITransport(app=app2), base_url="http://test"
            ) as client2:
                denied = await gateway_execute(
                    client2,
                    "telegram.send",
                    {"peer_id": peer_tg, "text": "agent should not send"},
                    headers=agent_headers,
                )
                assert denied.status_code == 200, denied.text
                assert denied.json()["status"] == "deny"

                # Owner still allowed under capability mock
                owner_ok = await gateway_execute(
                    client2,
                    "telegram.send",
                    {"peer_id": peer_tg, "text": "owner ok"},
                    headers=auth_headers,
                )
                assert owner_ok.status_code == 200, owner_ok.text
                assert owner_ok.json()["status"] == "ok"
            await opa_http2.aclose()
            app2.dependency_overrides.clear()
            del agent_id
    finally:
        channels_mod.set_telegram_client_override(None)
        channels_mod.set_vk_client_override(None)
        await tg_client.aclose()
        await vk_client.aclose()
        if not opa_http.is_closed:
            await opa_http.aclose()
        app.dependency_overrides.clear()
        reset_registry_for_tests()


@pytest.mark.asyncio
async def test_gateway_channels_allowlist_enforced(
    opa_mock_transport, auth_headers
):
    """Peer allowlist blocks non-allowed destinations (CHAT-03 / D-07)."""
    reset_registry_for_tests()
    settings = _settings(disable_telegram=False, disable_vk=False)
    get_settings.cache_clear()
    app, opa_http = await _gateway_app(settings, opa_mock_transport)

    from domain.tools.executors import channels as channels_mod

    tg_mock = MockTelegramTransport(bot_token=_TG_TOKEN)
    tg_client, _ = make_telegram_client(tg_mock)
    channels_mod.set_telegram_client_override(tg_client)

    allowed = f"allowed-{uuid.uuid4().hex[:8]}"
    await _seed_peer("telegram", allowed)
    stranger = f"stranger-{uuid.uuid4().hex[:8]}"

    try:
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test"
        ) as client:
            denied = await gateway_execute(
                client,
                "telegram.send",
                {"chat_id": stranger, "text": "blocked"},
                headers=auth_headers,
            )
            assert denied.status_code == 200, denied.text
            body = denied.json()
            assert body["status"] == "deny"
            assert body.get("code") in {"peer_not_allowlisted", "validation", "denied"}
            assert len(tg_mock.send_calls) == 0

            ok_resp = await gateway_execute(
                client,
                "telegram.send",
                {"peer_id": allowed, "text": "ok"},
                headers=auth_headers,
            )
            assert ok_resp.status_code == 200, ok_resp.text
            assert ok_resp.json()["status"] == "ok"
            assert len(tg_mock.send_calls) == 1
    finally:
        channels_mod.set_telegram_client_override(None)
        await tg_client.aclose()
        await opa_http.aclose()
        app.dependency_overrides.clear()
        reset_registry_for_tests()


@pytest.mark.asyncio
async def test_gateway_channels_kill_disable_telegram(
    opa_mock_transport, auth_headers
):
    """disable_telegram kill flag denies send and skips HTTP (CHAT-03 / D-18)."""
    reset_registry_for_tests()
    settings = _settings(disable_telegram=True, disable_vk=False)
    get_settings.cache_clear()
    app, opa_http = await _gateway_app(settings, opa_mock_transport)

    from domain.tools.executors import channels as channels_mod
    from governance.permissions import capabilities as caps_mod

    # Pitfall 5: Agent default caps must not include messenger send
    assert "telegram.send" not in caps_mod._AGENT_GATEWAY_CAPABILITIES
    assert "vk.send" not in caps_mod._AGENT_GATEWAY_CAPABILITIES

    tg_mock = MockTelegramTransport(bot_token=_TG_TOKEN)
    tg_client, _ = make_telegram_client(tg_mock)
    channels_mod.set_telegram_client_override(tg_client)

    peer = f"kill-tg-{uuid.uuid4().hex[:8]}"
    await _seed_peer("telegram", peer)

    try:
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test"
        ) as client:
            resp = await gateway_execute(
                client,
                "telegram.send",
                {"peer_id": peer, "text": "should be killed"},
                headers=auth_headers,
            )
            assert resp.status_code == 200, resp.text
            body = resp.json()
            assert body["status"] == "deny"
            assert body.get("code") == "hard_kill"
            assert len(tg_mock.send_calls) == 0
    finally:
        channels_mod.set_telegram_client_override(None)
        await tg_client.aclose()
        await opa_http.aclose()
        app.dependency_overrides.clear()
        reset_registry_for_tests()


@pytest.mark.asyncio
async def test_gateway_channels_kill_disable_vk(
    opa_mock_transport, auth_headers
):
    """disable_vk kill flag denies vk.send and skips HTTP (CHAT-03 / D-18)."""
    reset_registry_for_tests()
    settings = _settings(disable_telegram=False, disable_vk=True)
    get_settings.cache_clear()
    app, opa_http = await _gateway_app(settings, opa_mock_transport)

    from domain.tools.executors import channels as channels_mod

    vk_mock = MockVkTransport(bot_token=_VK_TOKEN)
    vk_client, _ = make_vk_client(vk_mock)
    channels_mod.set_vk_client_override(vk_client)

    peer = str(20_000_000 + (uuid.uuid4().int % 1_000_000))
    await _seed_peer("vk", peer)

    try:
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test"
        ) as client:
            resp = await gateway_execute(
                client,
                "vk.send",
                {"peer_id": peer, "text": "should be killed"},
                headers=auth_headers,
            )
            assert resp.status_code == 200, resp.text
            body = resp.json()
            assert body["status"] == "deny"
            assert body.get("code") == "hard_kill"
            assert len(vk_mock.send_calls) == 0
    finally:
        channels_mod.set_vk_client_override(None)
        await vk_client.aclose()
        await opa_http.aclose()
        app.dependency_overrides.clear()
        reset_registry_for_tests()


@pytest.mark.asyncio
async def test_gateway_channels_kill_disable_all_external_writes(
    opa_mock_transport, auth_headers
):
    """disable_all_external_writes denies both messenger sends (D-18)."""
    reset_registry_for_tests()
    settings = _settings(
        disable_telegram=False,
        disable_vk=False,
        disable_all_external_writes=True,
    )
    get_settings.cache_clear()
    app, opa_http = await _gateway_app(settings, opa_mock_transport)

    from domain.tools.executors import channels as channels_mod

    tg_mock = MockTelegramTransport(bot_token=_TG_TOKEN)
    vk_mock = MockVkTransport(bot_token=_VK_TOKEN)
    tg_client, _ = make_telegram_client(tg_mock)
    vk_client, _ = make_vk_client(vk_mock)
    channels_mod.set_telegram_client_override(tg_client)
    channels_mod.set_vk_client_override(vk_client)

    peer_tg = f"ext-{uuid.uuid4().hex[:8]}"
    peer_vk = str(30_000_000 + (uuid.uuid4().int % 1_000_000))
    await _seed_peer("telegram", peer_tg)
    await _seed_peer("vk", peer_vk)

    try:
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test"
        ) as client:
            for tool_id, peer in (
                ("telegram.send", peer_tg),
                ("vk.send", peer_vk),
            ):
                resp = await gateway_execute(
                    client,
                    tool_id,
                    {"peer_id": peer, "text": "blocked"},
                    headers=auth_headers,
                )
                assert resp.status_code == 200, resp.text
                body = resp.json()
                assert body["status"] == "deny"
                assert body.get("code") == "hard_kill"
            assert len(tg_mock.send_calls) == 0
            assert len(vk_mock.send_calls) == 0
    finally:
        channels_mod.set_telegram_client_override(None)
        channels_mod.set_vk_client_override(None)
        await tg_client.aclose()
        await vk_client.aclose()
        await opa_http.aclose()
        app.dependency_overrides.clear()
        reset_registry_for_tests()


@pytest.mark.lan
@pytest.mark.skipif(
    os.environ.get("UPRAVA_MESSENGER_SMOKE", "").strip() != "1",
    reason=(
        "Messenger smoke opt-in only (set UPRAVA_MESSENGER_SMOKE=1); "
        "CI uses MockTransport (D-20)"
    ),
)
@pytest.mark.asyncio
async def test_gateway_channels_messenger_smoke_lan():
    """Optional live TG/VK getMe / groups.getById when UPRAVA_MESSENGER_SMOKE=1 + lan.

    Requires TELEGRAM_BOT_TOKEN and VK_BOT_TOKEN from SOPS/env (never hardcode).
    Optional send: UPRAVA_MESSENGER_SMOKE_PEER_TG / UPRAVA_MESSENGER_SMOKE_PEER_VK.
    """
    from integrations.channels.telegram import TelegramAdapter
    from integrations.channels.types import SendRequest
    from integrations.channels.vk import VkAdapter

    tg_token = (os.environ.get("TELEGRAM_BOT_TOKEN") or "").strip()
    vk_token = (os.environ.get("VK_BOT_TOKEN") or "").strip()
    assert tg_token, "TELEGRAM_BOT_TOKEN required when UPRAVA_MESSENGER_SMOKE=1"
    assert vk_token, "VK_BOT_TOKEN required when UPRAVA_MESSENGER_SMOKE=1"

    tg = TelegramAdapter(bot_token=tg_token)
    tg_me = await tg._request("getMe")
    assert tg_me.is_success, f"Telegram getMe HTTP {tg_me.status_code}"
    tg_data = tg_me.json()
    assert tg_data.get("ok") is True, tg_data
    assert (tg_data.get("result") or {}).get("is_bot") is True
    assert tg_token not in json.dumps(tg_data)

    vk = VkAdapter(bot_token=vk_token)
    vk_resp = await vk._request("groups.getById", data={})
    assert vk_resp.is_success, f"VK groups.getById HTTP {vk_resp.status_code}"
    vk_data = vk_resp.json()
    assert "error" not in vk_data, vk_data.get("error")
    assert vk_data.get("response") is not None
    assert vk_token not in json.dumps(vk_data)

    peer_tg = (os.environ.get("UPRAVA_MESSENGER_SMOKE_PEER_TG") or "").strip()
    if peer_tg:
        receipt = await tg.send(
            SendRequest(peer_id=peer_tg, text="uprava messenger smoke ok"),
            idempotency_key=f"smoke-tg-{uuid.uuid4().hex}",
        )
        assert receipt.external_message_id
        assert tg_token not in json.dumps(receipt.raw)

    peer_vk = (os.environ.get("UPRAVA_MESSENGER_SMOKE_PEER_VK") or "").strip()
    if peer_vk:
        receipt = await vk.send(
            SendRequest(peer_id=peer_vk, text="uprava messenger smoke ok"),
            idempotency_key=f"smoke-vk-{uuid.uuid4().hex}",
        )
        assert receipt.external_message_id
        assert vk_token not in json.dumps(receipt.raw)
