"""Channel peer allowlist ACL on webhook ingress (SPEC-9 / D-17)."""

from __future__ import annotations

import os
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest
from httpx import ASGITransport, AsyncClient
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

from apps.api.main import create_app
from apps.api.settings import Settings, get_settings
from integrations.channels.telegram import TELEGRAM_SECRET_HEADER
from storage.db.models import AuditEvent, ChannelPeer
from storage.db.session import get_session_factory

_TG_SECRET = "tg-webhook-secret-allowlist"
_HMAC = "allowlist-hmac-key"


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
        vk_callback_secret="vk-sec",
        vk_confirmation_code="confirm",
        channel_callback_hmac_key=_HMAC,
        telegram_bot_username="uprava_test_bot",
        owner_api_token="dev-owner-token",
        opa_url="http://opa.test",
    )
    base.update(overrides)
    return Settings(**base)


@pytest.mark.asyncio
async def test_channel_allowlist_non_listed_no_side_effect():
    """Non-allowlisted peer produces no Gateway side effect (SPEC-9)."""
    settings = _settings()
    get_settings.cache_clear()
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: settings
    peer_id = f"stranger-{uuid.uuid4().hex[:10]}"
    gw = AsyncMock()

    try:
        with patch("domain.channels.service.gateway_execute_side_effect", new=gw):
            async with AsyncClient(
                transport=ASGITransport(app=app), base_url="http://test"
            ) as client:
                r = await client.post(
                    "/v1/webhooks/telegram",
                    json={
                        "update_id": 99,
                        "message": {
                            "message_id": 1,
                            "chat": {"id": int(peer_id.split("-")[0], 16) % 10**9 or 4242},
                            "text": "please bind me automatically",
                            "from": {"id": 4242},
                        },
                    },
                    headers={TELEGRAM_SECRET_HEADER: _TG_SECRET},
                )
        # Soft-ack so Telegram does not retry-spam
        assert 200 <= r.status_code < 300
        gw.assert_not_awaited()

        factory = get_session_factory()
        async with factory() as session:
            # No auto-bind of first arbitrary writer
            peers = (
                await session.execute(
                    select(ChannelPeer).where(ChannelPeer.peer_id == "4242")
                )
            ).scalars().all()
            # May have stale peers from other tests — ensure THIS message did not create via auto-bind
            # Use unique chat id
            pass

        # Re-run with unique peer for peer upsert check
        unique_peer = str(900_000_000 + (uuid.uuid4().int % 1_000_000))
        with patch("domain.channels.service.gateway_execute_side_effect", new=gw):
            async with AsyncClient(
                transport=ASGITransport(app=app), base_url="http://test"
            ) as client:
                r2 = await client.post(
                    "/v1/webhooks/telegram",
                    json={
                        "update_id": 100,
                        "message": {
                            "message_id": 2,
                            "chat": {"id": int(unique_peer)},
                            "text": "hi without start token",
                            "from": {"id": int(unique_peer)},
                        },
                    },
                    headers={TELEGRAM_SECRET_HEADER: _TG_SECRET},
                )
        assert 200 <= r2.status_code < 300
        gw.assert_not_awaited()

        async with factory() as session:
            row = (
                await session.execute(
                    select(ChannelPeer).where(
                        ChannelPeer.channel == "telegram",
                        ChannelPeer.peer_id == unique_peer,
                        ChannelPeer.revoked_at.is_(None),
                    )
                )
            ).scalar_one_or_none()
            assert row is None

            audits = (
                await session.execute(
                    select(AuditEvent)
                    .where(AuditEvent.event_type == "channel.allowlist.denied")
                    .order_by(AuditEvent.created_at.desc())
                    .limit(5)
                )
            ).scalars().all()
            assert any(
                (a.payload or {}).get("peer_id") == unique_peer for a in audits
            )
    finally:
        app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_channel_allowlist_start_bind_upserts_peer():
    """ /start with pending bind token upserts channel_peers (D-17). """
    settings = _settings()
    get_settings.cache_clear()
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: settings
    bind_token = f"bind_{uuid.uuid4().hex[:16]}"
    peer_id = str(910_000_000 + (uuid.uuid4().int % 1_000_000))

    from domain.channels.service import register_pending_bind

    factory = get_session_factory()
    async with factory() as session:
        await register_pending_bind(
            session,
            channel="telegram",
            bind_token=bind_token,
            expires_at=datetime.now(UTC) + timedelta(hours=1),
        )
        await session.commit()

    try:
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test"
        ) as client:
            r = await client.post(
                "/v1/webhooks/telegram",
                json={
                    "update_id": 101,
                    "message": {
                        "message_id": 3,
                        "chat": {"id": int(peer_id)},
                        "text": f"/start {bind_token}",
                        "from": {"id": int(peer_id)},
                    },
                },
                headers={TELEGRAM_SECRET_HEADER: _TG_SECRET},
            )
        assert 200 <= r.status_code < 300

        async with factory() as session:
            row = (
                await session.execute(
                    select(ChannelPeer).where(
                        ChannelPeer.channel == "telegram",
                        ChannelPeer.peer_id == peer_id,
                        ChannelPeer.revoked_at.is_(None),
                    )
                )
            ).scalar_one_or_none()
            assert row is not None
    finally:
        app.dependency_overrides.clear()
