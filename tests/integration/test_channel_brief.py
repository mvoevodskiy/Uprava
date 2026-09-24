"""Approval alerts + daily brief (SPEC-11 / D-11..D-13).

Plan 06-08: settings.brief.* + resolve alerts + idempotent brief tick.
"""

from __future__ import annotations

import os
import uuid
from datetime import date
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
from domain.approvals.service import (
    create_action_request_with_approval,
    resolve_approve,
    resolve_reject,
)
from domain.tools.executors import channels as channels_mod
from domain.tools.registry import reset_registry_for_tests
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
from tests.conftest import gateway_execute

_TG_TOKEN = "test-tg-bot-token-secret-brief"
_VK_TOKEN = "test-vk-bot-token-secret-brief"
_HMAC = "test-channel-callback-hmac-key-06-08"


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
        telegram_bot_token=_TG_TOKEN,
        vk_bot_token=_VK_TOKEN,
        channel_callback_hmac_key=_HMAC,
        owner_api_token="dev-owner-token",
        opa_url="http://opa.test",
    )
    base.update(overrides)
    return Settings(**base)


async def _seed_peer(channel: str, peer_id: str) -> None:
    factory = get_session_factory()
    async with factory() as session:
        session.add(ChannelPeer(channel=channel, peer_id=peer_id))
        await session.commit()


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


def _all_alert_texts(tg: MockTelegramTransport, vk: MockVkTransport) -> str:
    bits: list[str] = []
    for call in tg.send_calls:
        bits.append(str(call.get("text") or ""))
    for call in vk.send_calls:
        bits.append(str(call.get("message") or call.get("text") or ""))
    return "\n".join(bits)


@pytest.mark.asyncio
async def test_channel_brief_idempotent_slot():
    """brief.daily:{day}:{slot} tick is idempotent (SPEC-11 / D-12)."""
    from domain.channels.brief import run_brief_slot

    reset_registry_for_tests()
    settings = _settings()
    tg_peer = f"tg-tick-{uuid.uuid4().hex[:8]}"
    vk_peer = str(20_000_000 + (uuid.uuid4().int % 1_000_000))
    await _seed_peer("telegram", tg_peer)
    await _seed_peer("vk", vk_peer)

    tg_mock = MockTelegramTransport(bot_token=_TG_TOKEN)
    vk_mock = MockVkTransport(bot_token=_VK_TOKEN)
    tg_client, _ = make_telegram_client(tg_mock)
    vk_client, _ = make_vk_client(vk_mock)
    channels_mod.set_telegram_client_override(tg_client)
    channels_mod.set_vk_client_override(vk_client)

    day = date(2099, 6, 15 + (uuid.uuid4().int % 10))
    slot_index = uuid.uuid4().int % 4
    factory = get_session_factory()
    try:
        async with factory() as session:
            r1 = await run_brief_slot(
                session, day=day, slot_index=slot_index, settings=settings
            )
            await session.commit()
        assert r1.get("replay") is not True
        assert r1.get("sent") is True
        tg_after_first = len(tg_mock.send_calls)
        vk_after_first = len(vk_mock.send_calls)
        assert tg_after_first >= 1
        assert vk_after_first >= 1
        body = _all_alert_texts(tg_mock, vk_mock)
        assert "Pending approvals" in body or "Daily brief" in body

        async with factory() as session:
            r2 = await run_brief_slot(
                session, day=day, slot_index=slot_index, settings=settings
            )
            await session.commit()
        assert r2.get("replay") is True
        assert len(tg_mock.send_calls) == tg_after_first
        assert len(vk_mock.send_calls) == vk_after_first
    finally:
        channels_mod.set_telegram_client_override(None)
        channels_mod.set_vk_client_override(None)
        await tg_client.aclose()
        await vk_client.aclose()
        get_settings.cache_clear()
        reset_registry_for_tests()


@pytest.mark.asyncio
async def test_channel_brief_get_defaults(opa_mock_transport):
    """settings.brief.get returns default two slots Europe/Moscow (D-11)."""
    reset_registry_for_tests()
    from domain.channels.brief import default_brief_schedule, save_brief_schedule

    settings = _settings()
    factory = get_session_factory()
    async with factory() as session:
        await save_brief_schedule(session, default_brief_schedule())
        await session.commit()

    app, opa_http = await _gateway_app(settings, opa_mock_transport)
    try:
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            resp = await gateway_execute(
                client,
                "settings.brief.get",
                {},
                headers={"Authorization": "Bearer dev-owner-token"},
            )
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body.get("status") == "ok"
        result = body.get("result") or {}
        assert result.get("timezone") == "Europe/Moscow"
        assert result.get("slots") == ["09:00", "18:00"]
    finally:
        await opa_http.aclose()
        get_settings.cache_clear()
        reset_registry_for_tests()


@pytest.mark.asyncio
async def test_channel_brief_update_round_trip(opa_mock_transport):
    """settings.brief.update persists timezone+slots; invalid rejected (D-11)."""
    reset_registry_for_tests()
    settings = _settings()
    app, opa_http = await _gateway_app(settings, opa_mock_transport)
    headers = {"Authorization": "Bearer dev-owner-token"}
    try:
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            bad = await gateway_execute(
                client,
                "settings.brief.update",
                {"timezone": "Europe/Moscow", "slots": []},
                headers=headers,
            )
            assert bad.status_code == 200, bad.text
            assert bad.json().get("status") != "ok"

            ok_resp = await gateway_execute(
                client,
                "settings.brief.update",
                {
                    "timezone": "Europe/Moscow",
                    "slots": ["10:00", "14:30", "20:00"],
                },
                headers=headers,
            )
            assert ok_resp.status_code == 200, ok_resp.text
            ok_body = ok_resp.json()
            assert ok_body.get("status") == "ok"
            result = ok_body.get("result") or {}
            assert result.get("timezone") == "Europe/Moscow"
            assert result.get("slots") == ["10:00", "14:30", "20:00"]

            get_resp = await gateway_execute(
                client,
                "settings.brief.get",
                {},
                headers=headers,
            )
            assert get_resp.status_code == 200
            got = get_resp.json().get("result") or {}
            assert got.get("slots") == ["10:00", "14:30", "20:00"]
    finally:
        await opa_http.aclose()
        get_settings.cache_clear()
        reset_registry_for_tests()


@pytest.mark.asyncio
async def test_channel_brief_alert_on_approve_deny():
    """Owner alert fires on approval approve/deny with deep-link (SPEC-11 / D-13)."""
    reset_registry_for_tests()
    settings = _settings()
    tg_peer = f"tg-brief-{uuid.uuid4().hex[:8]}"
    vk_peer = str(10_000_000 + (uuid.uuid4().int % 1_000_000))
    await _seed_peer("telegram", tg_peer)
    await _seed_peer("vk", vk_peer)

    tg_mock = MockTelegramTransport(bot_token=_TG_TOKEN)
    vk_mock = MockVkTransport(bot_token=_VK_TOKEN)
    tg_client, _ = make_telegram_client(tg_mock)
    vk_client, _ = make_vk_client(vk_mock)
    channels_mod.set_telegram_client_override(tg_client)
    channels_mod.set_vk_client_override(vk_client)

    factory = get_session_factory()
    try:
        async with factory() as session:
            _ar, approval = await create_action_request_with_approval(
                session,
                action_type="coding.merge.execute",
                actor_id="owner",
                resource={"repo": "brief-alert"},
                transition_task=False,
                settings=settings,
            )
            await session.commit()
            approval_id = approval.id
            version = int(approval.version)

        tg_mock.send_calls.clear()
        vk_mock.send_calls.clear()

        async with factory() as session:
            await resolve_approve(
                session,
                approval_id=approval_id,
                version=version,
                actor_id="owner",
                settings=settings,
            )

        deep = f"/ui/approvals.html?id={approval_id}"
        all_text = _all_alert_texts(tg_mock, vk_mock)
        assert deep in all_text, f"approve deep-link missing: {all_text!r}"
        assert len(tg_mock.send_calls) >= 1
        assert len(vk_mock.send_calls) >= 1
        assert "approv" in all_text.lower()

        async with factory() as session:
            _ar2, approval2 = await create_action_request_with_approval(
                session,
                action_type="coding.merge.execute",
                actor_id="owner",
                resource={"repo": "brief-alert-deny"},
                transition_task=False,
                settings=settings,
            )
            await session.commit()
            aid2 = approval2.id
            ver2 = int(approval2.version)

        tg_mock.send_calls.clear()
        vk_mock.send_calls.clear()

        async with factory() as session:
            await resolve_reject(
                session,
                approval_id=aid2,
                version=ver2,
                actor_id="owner",
                reason="brief alert deny test",
                settings=settings,
            )

        deep2 = f"/ui/approvals.html?id={aid2}"
        deny_text = _all_alert_texts(tg_mock, vk_mock)
        assert deep2 in deny_text, f"deny deep-link missing: {deny_text!r}"
        assert len(tg_mock.send_calls) >= 1
        assert len(vk_mock.send_calls) >= 1
    finally:
        channels_mod.set_telegram_client_override(None)
        channels_mod.set_vk_client_override(None)
        await tg_client.aclose()
        await vk_client.aclose()
        get_settings.cache_clear()
        reset_registry_for_tests()
