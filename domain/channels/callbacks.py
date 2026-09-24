"""Opaque mapped approval callback tokens within Telegram 64-byte limit (D-04 / Pitfall 1).

Button data carries a short opaque id (`a:{urlsafe}`); Postgres row holds
approval_id/version/action/exp + HMAC mint integrity. Never put full HMAC blob
or raw approval UUID alone in callback_data.
"""

from __future__ import annotations

import hashlib
import hmac
import secrets
from dataclasses import dataclass
from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from storage.db.models import ChannelCallbackToken

# token_urlsafe(18) → 24 chars; "a:" + 24 = 26 UTF-8 bytes ≪ 64
_OPAQUE_NBYTES = 18
_PREFIX = "a:"


class CallbackTokenError(Exception):
    """Callback mint/verify failure with machine-readable deny code."""

    def __init__(self, code: str, message: str = "") -> None:
        self.code = code
        super().__init__(message or code)


@dataclass(frozen=True, slots=True)
class CallbackPayload:
    """Verified callback mapping — Approval transitions wired in 06-06."""

    approval_id: UUID
    version: int
    action: str
    exp: datetime
    token_row_id: UUID


def hash_callback_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def _hmac_digest(
    *,
    hmac_key: str,
    token_hash: str,
    approval_id: UUID,
    version: int,
    action: str,
    exp: datetime,
) -> str:
    if not hmac_key:
        raise CallbackTokenError("invalid", "channel_callback_hmac_key missing")
    exp_iso = exp.astimezone(UTC).isoformat()
    msg = f"{token_hash}|{approval_id}|{version}|{action}|{exp_iso}".encode("utf-8")
    return hmac.new(hmac_key.encode("utf-8"), msg, hashlib.sha256).hexdigest()


def _parse_callback_data(callback_data: str) -> str:
    if not isinstance(callback_data, str) or not callback_data.startswith(_PREFIX):
        raise CallbackTokenError("invalid", "malformed callback_data")
    raw = callback_data[len(_PREFIX) :]
    if not raw or len(raw) > 48:
        raise CallbackTokenError("invalid", "malformed opaque token")
    return raw


async def mint_callback_token(
    session: AsyncSession,
    *,
    approval_id: UUID,
    version: int,
    action: str,
    exp: datetime,
    hmac_key: str,
) -> str:
    """Mint opaque callback_data (≤64 UTF-8 bytes) and persist mapping row."""
    if action not in {"approve", "reject"}:
        raise CallbackTokenError("invalid", "action must be approve or reject")
    if exp.tzinfo is None:
        exp = exp.replace(tzinfo=UTC)
    else:
        exp = exp.astimezone(UTC)

    raw = secrets.token_urlsafe(_OPAQUE_NBYTES)
    callback_data = f"{_PREFIX}{raw}"
    if len(callback_data.encode("utf-8")) > 64:
        raise CallbackTokenError("invalid", "callback_data exceeds 64 bytes")

    token_hash = hash_callback_token(raw)
    digest = _hmac_digest(
        hmac_key=hmac_key,
        token_hash=token_hash,
        approval_id=approval_id,
        version=version,
        action=action,
        exp=exp,
    )
    row = ChannelCallbackToken(
        token_hash=token_hash,
        approval_id=approval_id,
        version=version,
        action=action,
        exp=exp,
        hmac_digest=digest,
    )
    session.add(row)
    await session.flush()
    return callback_data


async def verify_callback_token(
    session: AsyncSession,
    callback_data: str,
    *,
    hmac_key: str,
    consume: bool = True,
    now: datetime | None = None,
) -> CallbackPayload:
    """Lookup opaque token, verify HMAC + exp, optionally one-time consume."""
    raw = _parse_callback_data(callback_data)
    token_hash = hash_callback_token(raw)
    result = await session.execute(
        select(ChannelCallbackToken).where(ChannelCallbackToken.token_hash == token_hash)
    )
    row = result.scalar_one_or_none()
    if row is None:
        raise CallbackTokenError("not_found", "unknown callback token")

    expected = _hmac_digest(
        hmac_key=hmac_key,
        token_hash=row.token_hash,
        approval_id=row.approval_id,
        version=row.version,
        action=row.action,
        exp=row.exp,
    )
    if not hmac.compare_digest(expected, row.hmac_digest):
        raise CallbackTokenError("forged", "callback HMAC mismatch")

    clock = now if now is not None else datetime.now(UTC)
    if clock.tzinfo is None:
        clock = clock.replace(tzinfo=UTC)
    else:
        clock = clock.astimezone(UTC)
    exp = row.exp if row.exp.tzinfo is not None else row.exp.replace(tzinfo=UTC)
    if clock >= exp.astimezone(UTC):
        raise CallbackTokenError("expired", "callback token expired")

    if row.consumed_at is not None:
        raise CallbackTokenError("consumed", "callback token already used")

    if consume:
        row.consumed_at = clock
        await session.flush()

    return CallbackPayload(
        approval_id=row.approval_id,
        version=row.version,
        action=row.action,
        exp=exp.astimezone(UTC),
        token_row_id=row.id,
    )
