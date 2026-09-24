"""Messenger vs Web Approve race (SPEC-4 / T-6-07 / §46)."""

from __future__ import annotations

import os
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import pytest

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
    ConflictError,
    create_action_request_with_approval,
    resolve_reject,
)
from domain.channels.callbacks import mint_callback_token
from domain.channels.notify import CONFLICT_MSG_RU
from domain.channels.service import handle_update
from domain.tools.executors import channels as channels_mod
from governance.policy_client import OpaClient
from governance.policy_service import PolicyService
from integrations.channels.fixtures import MockTelegramTransport, make_telegram_client
from integrations.channels.types import NormalizedUpdate
from storage.db.models import Approval, ChannelPeer
from storage.db.session import get_session_factory

_TG_TOKEN = "test-tg-bot-token-secret"
_HMAC = "test-channel-callback-hmac-key-06-06-race"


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
        disable_vk=True,
        telegram_bot_token=_TG_TOKEN,
        channel_callback_hmac_key=_HMAC,
        owner_api_token="dev-owner-token",
        opa_url="http://opa.test",
    )
    base.update(overrides)
    return Settings(**base)


@pytest.mark.asyncio
async def test_channels_race_one_winner_on_conflict(opa_mock_transport):
    """Messenger Approve + Web Reject race → one winner (SPEC-4 / §46)."""
    settings = _settings()
    get_settings.cache_clear()
    peer_tg = f"tg-race-{uuid.uuid4().hex[:8]}"

    factory = get_session_factory()
    async with factory() as session:
        session.add(ChannelPeer(channel="telegram", peer_id=peer_tg))
        await session.commit()

    tg_mock = MockTelegramTransport(bot_token=_TG_TOKEN)
    tg_client, _ = make_telegram_client(tg_mock)
    channels_mod.set_telegram_client_override(tg_client)

    opa_http = httpx.AsyncClient(
        transport=opa_mock_transport("allow"), base_url="http://opa.test"
    )
    policy = PolicyService(
        settings=settings,
        opa_client=OpaClient(settings=settings, http_client=opa_http),
    )

    try:
        async with factory() as session:
            _ar, approval = await create_action_request_with_approval(
                session,
                action_type="coding.merge.execute",
                actor_id="owner",
                resource={"race": True},
                transition_task=False,
                settings=settings,
                policy=policy,
            )
            await session.commit()
            aid = approval.id
            ver = approval.version
            exp = approval.expires_at

        # Mint messenger Approve token at the shared version (before either resolve)
        async with factory() as session:
            approve_cb = await mint_callback_token(
                session,
                approval_id=aid,
                version=ver,
                action="approve",
                exp=exp if exp.tzinfo else exp.replace(tzinfo=UTC),
                hmac_key=_HMAC,
            )
            await session.commit()

        # Web Reject wins first (same version)
        async with factory() as session:
            await resolve_reject(
                session,
                approval_id=aid,
                version=ver,
                actor_id="owner",
                reason="web reject wins race",
            )

        tg_mock.send_calls.clear()
        tg_mock.answer_calls.clear()

        # Messenger Approve loses → conflict + D-05 messaging
        async with factory() as session:
            result = await handle_update(
                session,
                NormalizedUpdate(
                    channel="telegram",
                    peer_id=peer_tg,
                    kind="callback",
                    callback_id="cq-race-lose",
                    callback_data=approve_cb,
                ),
                settings=settings,
                policy=policy,
            )
            await session.commit()

        assert result.status == "conflict"
        async with factory() as session:
            row = await session.get(Approval, aid)
            assert row is not None
            assert row.status == "REJECTED"

        # Loser reply contains short RU “already decided” + deep-link
        assert len(tg_mock.send_calls) >= 1
        text = tg_mock.send_calls[-1].get("text") or ""
        assert CONFLICT_MSG_RU in text or "уже решено" in text.lower()
        assert f"approvals.html?id={aid}" in text or "approvals.html?id=" in text

        # Reverse order sanity: messenger cannot flip after decide
        async with factory() as session:
            with pytest.raises(ConflictError):
                await resolve_reject(
                    session,
                    approval_id=aid,
                    version=ver,
                    actor_id="owner",
                    reason="second web reject",
                )
    finally:
        channels_mod.set_telegram_client_override(None)
        await tg_client.aclose()
        await opa_http.aclose()
        get_settings.cache_clear()
