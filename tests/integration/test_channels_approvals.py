"""Messenger approval cards — notify + Approve/Reject → SoT (CHAT-01 / T-6-01).

Wave 0 stubs unskipped in plan 06-06.
"""

from __future__ import annotations

import os
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any
from unittest.mock import AsyncMock, patch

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
from domain.approvals.service import create_action_request_with_approval
from domain.channels.callbacks import verify_callback_token
from domain.tools.executors import channels as channels_mod
from governance.policy_client import OpaClient
from governance.policy_service import PolicyService
from integrations.channels.fixtures import (
    MockTelegramTransport,
    MockVkTransport,
    make_telegram_client,
    make_vk_client,
)
from storage.db.models import Approval, ChannelPeer, OutboxEvent
from storage.db.session import get_session_factory

_TG_TOKEN = "test-tg-bot-token-secret"
_VK_TOKEN = "test-vk-bot-token-secret"
_HMAC = "test-channel-callback-hmac-key-06-06"
_SKIP_APPROVE = pytest.mark.skip(reason="M5 Wave 0 stub — unskip in later plan")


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


@pytest.mark.asyncio
async def test_channels_approvals_notify_card_on_pending_create(opa_mock_transport):
    """Creating PENDING Approval enqueues notify and sends TG card with buttons."""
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

    try:
        factory = get_session_factory()
        async with factory() as session:
            _ar, approval = await create_action_request_with_approval(
                session,
                action_type="coding.merge.execute",
                actor_id="owner",
                resource={"repo": "demo"},
                transition_task=False,
                settings=settings,
                policy=policy,
            )
            await session.commit()
            aid = approval.id

        assert len(tg_mock.send_calls) >= 1
        body = tg_mock.send_calls[0]
        assert "reply_markup" in body or body.get("reply_markup") is not None
        markup = body["reply_markup"]
        if isinstance(markup, str):
            import json

            markup = json.loads(markup)
        rows = markup.get("inline_keyboard") or []
        assert rows, "expected inline_keyboard with Approve/Reject"
        callbacks = [
            btn.get("callback_data")
            for row in rows
            for btn in row
            if btn.get("callback_data")
        ]
        assert len(callbacks) >= 2

        async with factory() as session:
            outbox = (
                await session.execute(
                    select(OutboxEvent).where(
                        OutboxEvent.event_type == "channel.approval.notify"
                    )
                )
            ).scalars().all()
            assert any(
                (e.payload or {}).get("approval_id") == str(aid) for e in outbox
            )
            # callback_data must verify via callbacks module
            payload = await verify_callback_token(
                session, callbacks[0], hmac_key=_HMAC, consume=False
            )
            assert payload.approval_id == aid
            assert payload.action in {"approve", "reject"}
            row = await session.get(Approval, aid)
            assert row is not None
            assert row.status == "PENDING"
            assert "approvals.html?id=" in (body.get("text") or "")
    finally:
        channels_mod.set_telegram_client_override(None)
        await tg_client.aclose()
        await opa_http.aclose()
        get_settings.cache_clear()


@pytest.mark.asyncio
async def test_channels_approvals_notify_soft_fail_keeps_approval(opa_mock_transport):
    """Soft-fail notify must not roll back Approval create."""
    settings = _settings()
    get_settings.cache_clear()
    peer_tg = f"tg-{uuid.uuid4().hex[:8]}"
    await _seed_peer("telegram", peer_tg)

    opa_http = httpx.AsyncClient(
        transport=opa_mock_transport("allow"), base_url="http://opa.test"
    )
    policy = _policy(settings, opa_http)

    with patch(
        "domain.channels.notify.notify_approval_created",
        new=AsyncMock(side_effect=RuntimeError("mock send boom")),
    ):
        factory = get_session_factory()
        async with factory() as session:
            _ar, approval = await create_action_request_with_approval(
                session,
                action_type="coding.merge.execute",
                actor_id="owner",
                resource={"soft": "fail"},
                transition_task=False,
                settings=settings,
                policy=policy,
            )
            await session.commit()
            aid = approval.id

    factory = get_session_factory()
    async with factory() as session:
        row = await session.get(Approval, aid)
        assert row is not None
        assert row.status == "PENDING"
        outbox = (
            await session.execute(
                select(OutboxEvent).where(
                    OutboxEvent.event_type == "channel.approval.notify"
                )
            )
        ).scalars().all()
        assert any((e.payload or {}).get("approval_id") == str(aid) for e in outbox)

    await opa_http.aclose()
    get_settings.cache_clear()


@_SKIP_APPROVE
@pytest.mark.asyncio
async def test_channels_approvals_telegram_approve_reject_sot():
    """Telegram Approve/Reject cards drive Approvals SoT (CHAT-01)."""
    assert False, "unskip in plan 06-06 task 2"


@_SKIP_APPROVE
@pytest.mark.asyncio
async def test_channels_approvals_vk_approve_reject_parity():
    """VK Approve/Reject parity with Telegram cards (CHAT-01 / backlog 999.1)."""
    assert False, "unskip in plan 06-06 task 2"
