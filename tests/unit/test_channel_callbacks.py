"""Opaque channel callback tokens — mint/verify within Telegram 64-byte limit (SPEC-3 / D-04)."""

from __future__ import annotations

import os
import uuid
from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock, patch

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

from domain.approvals.service import create_action_request_with_approval
from domain.channels.callbacks import (
    CallbackTokenError,
    mint_callback_token,
    verify_callback_token,
)
from storage.db.models import Approval
from storage.db.session import get_session_factory

_HMAC_KEY = "test-channel-callback-hmac-key-not-for-prod"


async def _seed_approval(session) -> Approval:
    _ar, approval = await create_action_request_with_approval(
        session,
        action_type="telegram.send",
        actor_id="owner",
        resource={"test": "channel_callback"},
        transition_task=False,
    )
    return approval


@pytest.mark.asyncio
async def test_channel_callback_mint_within_64_bytes():
    """Minted callback_data fits Telegram InlineKeyboardButton limit (Pitfall 1)."""
    factory = get_session_factory()
    async with factory() as session:
        approval = await _seed_approval(session)
        exp = datetime.now(UTC) + timedelta(hours=1)
        callback_data = await mint_callback_token(
            session,
            approval_id=approval.id,
            version=approval.version,
            action="approve",
            exp=exp,
            hmac_key=_HMAC_KEY,
        )
        await session.commit()

    assert isinstance(callback_data, str)
    assert len(callback_data.encode("utf-8")) <= 64
    assert callback_data.startswith("a:")


@pytest.mark.asyncio
async def test_channel_callback_verify_fresh_ok():
    """Fresh token verifies to expected approval_id/version/action."""
    factory = get_session_factory()
    async with factory() as session:
        approval = await _seed_approval(session)
        exp = datetime.now(UTC) + timedelta(hours=1)
        callback_data = await mint_callback_token(
            session,
            approval_id=approval.id,
            version=approval.version,
            action="reject",
            exp=exp,
            hmac_key=_HMAC_KEY,
        )
        await session.commit()
        aid = approval.id
        ver = approval.version

    async with factory() as session:
        payload = await verify_callback_token(
            session, callback_data, hmac_key=_HMAC_KEY, consume=True
        )
        await session.commit()

    assert payload.approval_id == aid
    assert payload.version == ver
    assert payload.action == "reject"


@pytest.mark.asyncio
async def test_channel_callback_forge_denied():
    """Forged opaque callback token is denied (SPEC-3)."""
    factory = get_session_factory()
    approval_touched = AsyncMock()

    async with factory() as session:
        approval = await _seed_approval(session)
        await session.commit()
        aid = approval.id

    forged = "a:" + ("X" * 24)
    with patch(
        "domain.approvals.service.resolve_approve", new=approval_touched
    ), patch(
        "domain.approvals.service.resolve_reject", new=approval_touched
    ):
        async with factory() as session:
            with pytest.raises(CallbackTokenError) as exc_info:
                await verify_callback_token(
                    session, forged, hmac_key=_HMAC_KEY, consume=True
                )
            assert exc_info.value.code in {"not_found", "forged", "invalid"}
            await session.rollback()

    approval_touched.assert_not_awaited()
    async with factory() as session:
        row = await session.get(Approval, aid)
        assert row is not None
        assert row.status == "PENDING"


@pytest.mark.asyncio
async def test_channel_callback_tamper_denied():
    """Tampered opaque callback token is denied (SPEC-3)."""
    factory = get_session_factory()
    async with factory() as session:
        approval = await _seed_approval(session)
        exp = datetime.now(UTC) + timedelta(hours=1)
        callback_data = await mint_callback_token(
            session,
            approval_id=approval.id,
            version=approval.version,
            action="approve",
            exp=exp,
            hmac_key=_HMAC_KEY,
        )
        await session.commit()
        aid = approval.id

    # Flip last character of opaque token (keep a: prefix)
    assert callback_data.startswith("a:") and len(callback_data) > 3
    raw = callback_data[2:]
    flipped = raw[:-1] + ("A" if raw[-1] != "A" else "B")
    tampered = "a:" + flipped

    async with factory() as session:
        with pytest.raises(CallbackTokenError) as exc_info:
            await verify_callback_token(
                session, tampered, hmac_key=_HMAC_KEY, consume=True
            )
        assert exc_info.value.code in {"not_found", "forged", "tampered", "invalid"}
        await session.rollback()

    async with factory() as session:
        row = await session.get(Approval, aid)
        assert row is not None
        assert row.status == "PENDING"


@pytest.mark.asyncio
async def test_channel_callback_expired_denied():
    """Expired token fails without consuming Approval."""
    factory = get_session_factory()
    async with factory() as session:
        approval = await _seed_approval(session)
        exp = datetime.now(UTC) - timedelta(minutes=1)
        callback_data = await mint_callback_token(
            session,
            approval_id=approval.id,
            version=approval.version,
            action="approve",
            exp=exp,
            hmac_key=_HMAC_KEY,
        )
        await session.commit()
        aid = approval.id

    async with factory() as session:
        with pytest.raises(CallbackTokenError) as exc_info:
            await verify_callback_token(
                session, callback_data, hmac_key=_HMAC_KEY, consume=True
            )
        assert exc_info.value.code == "expired"
        await session.rollback()

    async with factory() as session:
        row = await session.get(Approval, aid)
        assert row is not None
        assert row.status == "PENDING"


@pytest.mark.asyncio
async def test_channel_callback_replay_denied():
    """Replayed opaque callback token is denied (SPEC-3)."""
    factory = get_session_factory()
    async with factory() as session:
        approval = await _seed_approval(session)
        exp = datetime.now(UTC) + timedelta(hours=1)
        callback_data = await mint_callback_token(
            session,
            approval_id=approval.id,
            version=approval.version,
            action="approve",
            exp=exp,
            hmac_key=_HMAC_KEY,
        )
        await session.commit()
        aid = approval.id

    async with factory() as session:
        await verify_callback_token(
            session, callback_data, hmac_key=_HMAC_KEY, consume=True
        )
        await session.commit()

    async with factory() as session:
        with pytest.raises(CallbackTokenError) as exc_info:
            await verify_callback_token(
                session, callback_data, hmac_key=_HMAC_KEY, consume=True
            )
        assert exc_info.value.code == "consumed"
        await session.rollback()

    async with factory() as session:
        row = await session.get(Approval, aid)
        assert row is not None
        assert row.status == "PENDING"


@pytest.mark.asyncio
async def test_channel_callback_wrong_hmac_key_denied():
    """Token minted under one key fails verify under another (tamper/forge class)."""
    factory = get_session_factory()
    async with factory() as session:
        approval = await _seed_approval(session)
        exp = datetime.now(UTC) + timedelta(hours=1)
        callback_data = await mint_callback_token(
            session,
            approval_id=approval.id,
            version=approval.version,
            action="approve",
            exp=exp,
            hmac_key=_HMAC_KEY,
        )
        await session.commit()

    async with factory() as session:
        with pytest.raises(CallbackTokenError) as exc_info:
            await verify_callback_token(
                session,
                callback_data,
                hmac_key="different-hmac-key-material",
                consume=True,
            )
        assert exc_info.value.code in {"forged", "tampered", "invalid"}
        await session.rollback()
