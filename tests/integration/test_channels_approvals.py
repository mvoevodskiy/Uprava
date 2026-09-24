"""Messenger approval cards — notify + Approve/Reject → SoT (CHAT-01 / T-6-01).

Wave 0 stubs unskipped in plan 06-06.
"""

from __future__ import annotations

import json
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
from domain.approvals.service import (
    create_action_request_with_approval,
    resolve_reject,
)
from domain.channels.callbacks import mint_callback_token, verify_callback_token
from domain.channels.service import handle_update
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
from storage.db.models import Approval, ChannelPeer, OutboxEvent
from storage.db.session import get_session_factory

_TG_TOKEN = "test-tg-bot-token-secret"
_VK_TOKEN = "test-vk-bot-token-secret"
_HMAC = "test-channel-callback-hmac-key-06-06"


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


def _extract_tg_callbacks(send_body: dict[str, Any]) -> list[str]:
    markup = send_body.get("reply_markup")
    if isinstance(markup, str):
        markup = json.loads(markup)
    rows = (markup or {}).get("inline_keyboard") or []
    return [
        btn.get("callback_data")
        for row in rows
        for btn in row
        if btn.get("callback_data")
    ]


def _extract_vk_payloads(send_body: dict[str, Any]) -> list[str]:
    raw = send_body.get("keyboard")
    if not raw:
        return []
    kb = json.loads(raw) if isinstance(raw, str) else raw
    out: list[str] = []
    for row in kb.get("buttons") or []:
        for btn in row:
            action = btn.get("action") or {}
            payload = action.get("payload")
            if payload:
                out.append(payload if isinstance(payload, str) else json.dumps(payload))
    return out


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
        callbacks = _extract_tg_callbacks(body)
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


@pytest.mark.asyncio
async def test_channels_approvals_telegram_approve_reject_sot(opa_mock_transport):
    """Telegram Approve/Reject cards drive Approvals SoT (CHAT-01)."""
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

    try:
        # Approve path
        async with factory() as session:
            _ar, approval = await create_action_request_with_approval(
                session,
                action_type="coding.merge.execute",
                actor_id="owner",
                resource={"path": "approve"},
                transition_task=False,
                settings=settings,
                policy=policy,
            )
            await session.commit()
            aid = approval.id
            ver = approval.version

        callbacks = _extract_tg_callbacks(tg_mock.send_calls[-1])
        approve_cb = None
        async with factory() as session:
            for cb in callbacks:
                p = await verify_callback_token(
                    session, cb, hmac_key=_HMAC, consume=False
                )
                if p.action == "approve":
                    approve_cb = cb
                    break
        assert approve_cb

        async with factory() as session:
            result = await handle_update(
                session,
                NormalizedUpdate(
                    channel="telegram",
                    peer_id=peer_tg,
                    kind="callback",
                    callback_id="cq-approve-1",
                    callback_data=approve_cb,
                ),
                settings=settings,
                policy=policy,
            )
            await session.commit()
        assert result.status in {"approved", "ok", "callback_ok"}
        async with factory() as session:
            row = await session.get(Approval, aid)
            assert row is not None
            assert row.status == "APPROVED"

        # Reject path (fresh approval)
        tg_mock.send_calls.clear()
        async with factory() as session:
            _ar2, approval2 = await create_action_request_with_approval(
                session,
                action_type="coding.merge.execute",
                actor_id="owner",
                resource={"path": "reject"},
                transition_task=False,
                settings=settings,
                policy=policy,
            )
            await session.commit()
            aid2 = approval2.id

        callbacks2 = _extract_tg_callbacks(tg_mock.send_calls[-1])
        reject_cb = None
        async with factory() as session:
            for cb in callbacks2:
                p = await verify_callback_token(
                    session, cb, hmac_key=_HMAC, consume=False
                )
                if p.action == "reject":
                    reject_cb = cb
                    break
        assert reject_cb

        async with factory() as session:
            result2 = await handle_update(
                session,
                NormalizedUpdate(
                    channel="telegram",
                    peer_id=peer_tg,
                    kind="callback",
                    callback_id="cq-reject-1",
                    callback_data=reject_cb,
                ),
                settings=settings,
                policy=policy,
            )
            await session.commit()
        assert result2.status in {"rejected", "ok", "callback_ok"}
        async with factory() as session:
            row2 = await session.get(Approval, aid2)
            assert row2 is not None
            assert row2.status == "REJECTED"

        # Forged callback does not change Approval (regression with 06-05)
        async with factory() as session:
            _ar3, approval3 = await create_action_request_with_approval(
                session,
                action_type="coding.merge.execute",
                actor_id="owner",
                resource={"path": "forge"},
                transition_task=False,
                settings=settings,
                policy=policy,
            )
            await session.commit()
            aid3 = approval3.id
            before = approval3.status

        async with factory() as session:
            forged = await handle_update(
                session,
                NormalizedUpdate(
                    channel="telegram",
                    peer_id=peer_tg,
                    kind="callback",
                    callback_id="cq-forge",
                    callback_data="a:" + ("Z" * 24),
                ),
                settings=settings,
                policy=policy,
            )
            await session.commit()
        assert forged.status == "callback_denied"
        async with factory() as session:
            row3 = await session.get(Approval, aid3)
            assert row3 is not None
            assert row3.status == before == "PENDING"
        del ver
    finally:
        channels_mod.set_telegram_client_override(None)
        await tg_client.aclose()
        await opa_http.aclose()
        get_settings.cache_clear()


@pytest.mark.asyncio
async def test_channels_approvals_vk_approve_reject_parity(opa_mock_transport):
    """VK Approve/Reject parity with Telegram cards (CHAT-01 / backlog 999.1)."""
    settings = _settings()
    get_settings.cache_clear()
    peer_vk = str(10_000_000 + (uuid.uuid4().int % 1_000_000))
    await _seed_peer("vk", peer_vk)

    vk_mock = MockVkTransport(bot_token=_VK_TOKEN)
    vk_client, _ = make_vk_client(vk_mock)
    channels_mod.set_vk_client_override(vk_client)

    opa_http = httpx.AsyncClient(
        transport=opa_mock_transport("allow"), base_url="http://opa.test"
    )
    policy = _policy(settings, opa_http)
    factory = get_session_factory()

    try:
        async with factory() as session:
            _ar, approval = await create_action_request_with_approval(
                session,
                action_type="coding.merge.execute",
                actor_id="owner",
                resource={"vk": "approve"},
                transition_task=False,
                settings=settings,
                policy=policy,
            )
            await session.commit()
            aid = approval.id

        assert len(vk_mock.send_calls) >= 1
        payloads = _extract_vk_payloads(vk_mock.send_calls[-1])
        assert len(payloads) >= 2
        assert "approvals.html?id=" in (vk_mock.send_calls[-1].get("message") or "")

        approve_cb = None
        async with factory() as session:
            for cb in payloads:
                p = await verify_callback_token(
                    session, cb, hmac_key=_HMAC, consume=False
                )
                if p.action == "approve":
                    approve_cb = cb
                    break
        assert approve_cb

        async with factory() as session:
            result = await handle_update(
                session,
                NormalizedUpdate(
                    channel="vk",
                    peer_id=peer_vk,
                    kind="callback",
                    callback_id="vk-ev-1",
                    callback_data=approve_cb,
                ),
                settings=settings,
                policy=policy,
            )
            await session.commit()
        assert result.status in {"approved", "ok", "callback_ok"}
        async with factory() as session:
            row = await session.get(Approval, aid)
            assert row is not None
            assert row.status == "APPROVED"

        # Reject parity
        vk_mock.send_calls.clear()
        async with factory() as session:
            _ar2, approval2 = await create_action_request_with_approval(
                session,
                action_type="coding.merge.execute",
                actor_id="owner",
                resource={"vk": "reject"},
                transition_task=False,
                settings=settings,
                policy=policy,
            )
            await session.commit()
            aid2 = approval2.id

        payloads2 = _extract_vk_payloads(vk_mock.send_calls[-1])
        reject_cb = None
        async with factory() as session:
            for cb in payloads2:
                p = await verify_callback_token(
                    session, cb, hmac_key=_HMAC, consume=False
                )
                if p.action == "reject":
                    reject_cb = cb
                    break
        assert reject_cb

        async with factory() as session:
            result2 = await handle_update(
                session,
                NormalizedUpdate(
                    channel="vk",
                    peer_id=peer_vk,
                    kind="callback",
                    callback_id="vk-ev-2",
                    callback_data=reject_cb,
                ),
                settings=settings,
                policy=policy,
            )
            await session.commit()
        assert result2.status in {"rejected", "ok", "callback_ok"}
        async with factory() as session:
            row2 = await session.get(Approval, aid2)
            assert row2 is not None
            assert row2.status == "REJECTED"
    finally:
        channels_mod.set_vk_client_override(None)
        await vk_client.aclose()
        await opa_http.aclose()
        get_settings.cache_clear()
