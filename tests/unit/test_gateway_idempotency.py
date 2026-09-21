"""Gateway idempotency concurrent in_progress (D-29)."""

from __future__ import annotations

import os
import uuid

import pytest
from sqlalchemy import delete

os.environ.setdefault("OWNER_API_TOKEN", "dev-owner-token")
os.environ.setdefault(
    "DATABASE_URL", "postgresql+asyncpg://uprava:uprava@127.0.0.1:5434/uprava"
)
os.environ.setdefault(
    "DATABASE_URL_SYNC",
    "postgresql+psycopg://uprava:uprava@127.0.0.1:5434/uprava",
)

from domain.tools.identity import GatewaySubject
from domain.tools.idempotency import (
    IdempotencyInProgressError,
    begin,
    complete,
    purge_expired_idempotency,
)
from storage.db.models import GatewayIdempotency
from storage.db.session import get_session_factory


@pytest.mark.asyncio
async def test_idempotency_concurrent_in_progress():
    """D-29: concurrent same key → in_progress error, no double execute."""
    factory = get_session_factory()
    key = f"ut-idem-{uuid.uuid4()}"
    subject = GatewaySubject(type="owner", id="owner")
    req_hash = "abc123"

    async with factory() as session:
        await session.execute(
            delete(GatewayIdempotency).where(GatewayIdempotency.idempotency_key == key)
        )
        await session.commit()

    async with factory() as session:
        slot = await begin(
            session, key=key, request_hash=req_hash, subject=subject
        )
        assert slot.replay is False
        await session.commit()

    async with factory() as session:
        with pytest.raises(IdempotencyInProgressError):
            await begin(session, key=key, request_hash=req_hash, subject=subject)
        await session.rollback()

    async with factory() as session:
        await complete(
            session,
            key=key,
            result={"status": "ok", "tool_id": "gateway.echo_write", "result": {"n": 1}},
        )
        await session.commit()

    async with factory() as session:
        replay = await begin(
            session, key=key, request_hash=req_hash, subject=subject
        )
        assert replay.replay is True
        assert replay.result is not None
        assert replay.result["status"] == "ok"
        await session.commit()

    async with factory() as session:
        await session.execute(
            delete(GatewayIdempotency).where(GatewayIdempotency.idempotency_key == key)
        )
        await session.commit()


@pytest.mark.asyncio
async def test_purge_expired_idempotency_callable():
    """D-28: retention cleanup is callable and returns int deleted count."""
    factory = get_session_factory()
    async with factory() as session:
        # Extremely long retention → nothing recent deleted; still callable.
        deleted = await purge_expired_idempotency(session, retention_days=36500)
        await session.commit()
    assert isinstance(deleted, int)
    assert deleted >= 0
