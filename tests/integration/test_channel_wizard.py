"""Shop wizard via Gateway (CHAT-02 / T-6-05) — OWNER_DIRECTED + CLIENT_DELIVERY."""

from __future__ import annotations

import os
import uuid
from typing import Any
from unittest.mock import patch

import httpx
import pytest
from sqlalchemy import select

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

from apps.api.settings import Settings, get_settings
from domain.channels import wizard as wiz
from domain.channels.service import handle_update
from domain.initiatives.enums import ClientSource, InitiativeType
from domain.tools.executors import channels as channels_mod
from governance.policy_client import OpaClient
from governance.policy_service import PolicyService
from integrations.channels.fixtures import (
    MockTelegramTransport,
    MockVkTransport,
    make_telegram_client,
    make_vk_client,
)
from integrations.channels.types import NormalizedUpdate
from storage.db.models import ChannelPeer, Initiative
from storage.db.session import get_session_factory

_TG_TOKEN = "test-tg-bot-token-secret"
_VK_TOKEN = "test-vk-bot-token-secret"
_HMAC = "test-channel-callback-hmac-key-06-07"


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


def _policy(settings: Settings, opa_http: httpx.AsyncClient) -> PolicyService:
    return PolicyService(
        settings=settings,
        opa_client=OpaClient(settings=settings, http_client=opa_http),
    )


async def _drive_owner_directed(
    *,
    channel: str,
    peer_id: str,
    settings: Settings,
    policy: PolicyService,
    name: str,
) -> str:
    """Run OWNER_DIRECTED wizard to confirm; return initiative name used."""
    factory = get_session_factory()
    async with factory() as session:
        r0 = await handle_update(
            session,
            NormalizedUpdate(
                channel=channel, peer_id=peer_id, kind="message", text="/new"
            ),
            settings=settings,
            policy=policy,
        )
        await session.commit()
    assert r0.status == "wizard", r0.detail

    async with factory() as session:
        r1 = await handle_update(
            session,
            NormalizedUpdate(
                channel=channel,
                peer_id=peer_id,
                kind="callback",
                callback_id="cb-type",
                callback_data=f"{wiz.CALLBACK_PREFIX}type:{InitiativeType.OWNER_DIRECTED.value}",
            ),
            settings=settings,
            policy=policy,
        )
        await session.commit()
    assert r1.status == "wizard", r1.detail

    async with factory() as session:
        r2 = await handle_update(
            session,
            NormalizedUpdate(
                channel=channel, peer_id=peer_id, kind="message", text=name
            ),
            settings=settings,
            policy=policy,
        )
        await session.commit()
    assert r2.status == "wizard", r2.detail

    async with factory() as session:
        r3 = await handle_update(
            session,
            NormalizedUpdate(
                channel=channel,
                peer_id=peer_id,
                kind="callback",
                callback_id="cb-skip",
                callback_data=f"{wiz.CALLBACK_PREFIX}{wiz.INPUT_SKIP}",
            ),
            settings=settings,
            policy=policy,
        )
        await session.commit()
    assert r3.status == "wizard", r3.detail

    async with factory() as session:
        r4 = await handle_update(
            session,
            NormalizedUpdate(
                channel=channel,
                peer_id=peer_id,
                kind="callback",
                callback_id="cb-confirm",
                callback_data=f"{wiz.CALLBACK_PREFIX}{wiz.INPUT_CONFIRM}",
            ),
            settings=settings,
            policy=policy,
        )
        await session.commit()
    assert r4.status == "wizard_confirmed", r4.detail
    return name


async def _find_initiative_by_name(name: str) -> Initiative | None:
    factory = get_session_factory()
    async with factory() as session:
        result = await session.execute(
            select(Initiative).where(Initiative.name == name)
        )
        return result.scalar_one_or_none()


@pytest.mark.asyncio
async def test_channel_wizard_owner_directed_gateway(opa_mock_transport):
    """OWNER_DIRECTED wizard completes via Gateway initiative.create on TG+VK (CHAT-02)."""
    settings = _settings()
    get_settings.cache_clear()
    peer_tg = f"tg-{uuid.uuid4().hex[:8]}"
    peer_vk = str(10_000_000 + (uuid.uuid4().int % 1_000_000))
    await _seed_peer("telegram", peer_tg)
    await _seed_peer("vk", peer_vk)

    tg_mock = MockTelegramTransport(bot_token=_TG_TOKEN)
    tg_client, _ = make_telegram_client(tg_mock)
    channels_mod.set_telegram_client_override(tg_client)
    vk_mock = MockVkTransport(bot_token=_VK_TOKEN)
    vk_client, _ = make_vk_client(vk_mock)
    channels_mod.set_vk_client_override(vk_client)

    opa_http = httpx.AsyncClient(
        transport=opa_mock_transport("allow"), base_url="http://opa.test"
    )
    policy = _policy(settings, opa_http)

    try:
        name_tg = f"wiz-od-tg-{uuid.uuid4().hex[:8]}"
        await _drive_owner_directed(
            channel="telegram",
            peer_id=peer_tg,
            settings=settings,
            policy=policy,
            name=name_tg,
        )
        row_tg = await _find_initiative_by_name(name_tg)
        assert row_tg is not None
        assert row_tg.initiative_type == InitiativeType.OWNER_DIRECTED.value
        assert len(tg_mock.send_calls) >= 1

        name_vk = f"wiz-od-vk-{uuid.uuid4().hex[:8]}"
        await _drive_owner_directed(
            channel="vk",
            peer_id=peer_vk,
            settings=settings,
            policy=policy,
            name=name_vk,
        )
        row_vk = await _find_initiative_by_name(name_vk)
        assert row_vk is not None
        assert row_vk.initiative_type == InitiativeType.OWNER_DIRECTED.value
        assert len(vk_mock.send_calls) >= 1
    finally:
        channels_mod.set_telegram_client_override(None)
        channels_mod.set_vk_client_override(None)
        await tg_client.aclose()
        await vk_client.aclose()
        await opa_http.aclose()
        get_settings.cache_clear()


@pytest.mark.asyncio
async def test_channel_wizard_client_delivery_gateway(opa_mock_transport):
    """CLIENT_DELIVERY × three sources completes via Gateway (CHAT-02)."""
    settings = _settings()
    get_settings.cache_clear()
    peer_tg = f"tg-{uuid.uuid4().hex[:8]}"
    await _seed_peer("telegram", peer_tg)

    tg_mock = MockTelegramTransport(bot_token=_TG_TOKEN)
    tg_client, _ = make_telegram_client(tg_mock)
    channels_mod.set_telegram_client_override(tg_client)

    opa_http = httpx.AsyncClient(
        transport=opa_mock_transport("allow"), base_url="http://opa.test"
    )
    policy = _policy(settings, opa_http)
    factory = get_session_factory()
    sources = [
        ClientSource.OWNER_PROVIDED.value,
        ClientSource.TRUSTED_REFERRAL.value,
        ClientSource.INBOUND.value,
    ]

    try:
        for src in sources:
            name = f"wiz-cd-{src}-{uuid.uuid4().hex[:8]}"
            async with factory() as session:
                await handle_update(
                    session,
                    NormalizedUpdate(
                        channel="telegram",
                        peer_id=peer_tg,
                        kind="message",
                        text="/new",
                    ),
                    settings=settings,
                    policy=policy,
                )
                await session.commit()
            async with factory() as session:
                await handle_update(
                    session,
                    NormalizedUpdate(
                        channel="telegram",
                        peer_id=peer_tg,
                        kind="callback",
                        callback_id="cb-cd-type",
                        callback_data=(
                            f"{wiz.CALLBACK_PREFIX}type:"
                            f"{InitiativeType.CLIENT_DELIVERY.value}"
                        ),
                    ),
                    settings=settings,
                    policy=policy,
                )
                await session.commit()
            async with factory() as session:
                await handle_update(
                    session,
                    NormalizedUpdate(
                        channel="telegram",
                        peer_id=peer_tg,
                        kind="callback",
                        callback_id="cb-cd-src",
                        callback_data=f"{wiz.CALLBACK_PREFIX}src:{src}",
                    ),
                    settings=settings,
                    policy=policy,
                )
                await session.commit()
            async with factory() as session:
                await handle_update(
                    session,
                    NormalizedUpdate(
                        channel="telegram",
                        peer_id=peer_tg,
                        kind="message",
                        text=name,
                    ),
                    settings=settings,
                    policy=policy,
                )
                await session.commit()
            async with factory() as session:
                await handle_update(
                    session,
                    NormalizedUpdate(
                        channel="telegram",
                        peer_id=peer_tg,
                        kind="callback",
                        callback_id="cb-cd-skip",
                        callback_data=f"{wiz.CALLBACK_PREFIX}{wiz.INPUT_SKIP}",
                    ),
                    settings=settings,
                    policy=policy,
                )
                await session.commit()
            async with factory() as session:
                result = await handle_update(
                    session,
                    NormalizedUpdate(
                        channel="telegram",
                        peer_id=peer_tg,
                        kind="callback",
                        callback_id="cb-cd-ok",
                        callback_data=f"{wiz.CALLBACK_PREFIX}{wiz.INPUT_CONFIRM}",
                    ),
                    settings=settings,
                    policy=policy,
                )
                await session.commit()
            assert result.status == "wizard_confirmed", result.detail
            row = await _find_initiative_by_name(name)
            assert row is not None
            assert row.initiative_type == InitiativeType.CLIENT_DELIVERY.value
            assert row.client_source == src
    finally:
        channels_mod.set_telegram_client_override(None)
        await tg_client.aclose()
        await opa_http.aclose()
        get_settings.cache_clear()


@pytest.mark.asyncio
async def test_channel_wizard_autonomous_reject_gateway(opa_mock_transport):
    """autonomous_pipeline via messenger is rejected before Gateway write (CHAT-02)."""
    settings = _settings()
    get_settings.cache_clear()
    peer_tg = f"tg-{uuid.uuid4().hex[:8]}"
    await _seed_peer("telegram", peer_tg)

    tg_mock = MockTelegramTransport(bot_token=_TG_TOKEN)
    tg_client, _ = make_telegram_client(tg_mock)
    channels_mod.set_telegram_client_override(tg_client)

    opa_http = httpx.AsyncClient(
        transport=opa_mock_transport("allow"), base_url="http://opa.test"
    )
    policy = _policy(settings, opa_http)
    factory = get_session_factory()
    gw_calls: list[str] = []

    async def _tracking_gw(session, **kwargs):
        from domain.channels.service import gateway_execute_side_effect as real

        tool_id = kwargs.get("tool_id") or ""
        gw_calls.append(tool_id)
        return await real(session, **kwargs)

    try:
        async with factory() as session:
            await handle_update(
                session,
                NormalizedUpdate(
                    channel="telegram", peer_id=peer_tg, kind="message", text="/new"
                ),
                settings=settings,
                policy=policy,
            )
            await session.commit()
        async with factory() as session:
            await handle_update(
                session,
                NormalizedUpdate(
                    channel="telegram",
                    peer_id=peer_tg,
                    kind="callback",
                    callback_id="cb-auto-type",
                    callback_data=(
                        f"{wiz.CALLBACK_PREFIX}type:"
                        f"{InitiativeType.CLIENT_DELIVERY.value}"
                    ),
                ),
                settings=settings,
                policy=policy,
            )
            await session.commit()

        with patch(
            "domain.channels.service.gateway_execute_side_effect",
            new=_tracking_gw,
        ):
            async with factory() as session:
                result = await handle_update(
                    session,
                    NormalizedUpdate(
                        channel="telegram",
                        peer_id=peer_tg,
                        kind="callback",
                        callback_id="cb-auto-src",
                        callback_data=(
                            f"{wiz.CALLBACK_PREFIX}src:"
                            f"{ClientSource.AUTONOMOUS_PIPELINE.value}"
                        ),
                    ),
                    settings=settings,
                    policy=policy,
                )
                await session.commit()

        assert result.status == "wizard_error", result.detail
        assert "initiative.create" not in gw_calls

        async with factory() as session:
            rows = (
                await session.execute(
                    select(Initiative).where(
                        Initiative.client_source
                        == ClientSource.AUTONOMOUS_PIPELINE.value
                    )
                )
            ).scalars().all()
            # No new autonomous_pipeline initiative from this peer flow
            assert not any(
                (r.name or "").startswith("wiz-") for r in rows
            )
    finally:
        channels_mod.set_telegram_client_override(None)
        await tg_client.aclose()
        await opa_http.aclose()
        get_settings.cache_clear()
