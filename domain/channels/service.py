"""Channel update handling — allowlist gate, bind/start, callback scaffolding (D-17/D-18)."""

from __future__ import annotations

import hashlib
import logging
import re
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from domain.channels.callbacks import (
    CallbackPayload,
    CallbackTokenError,
    verify_callback_token,
)
from integrations.channels.types import NormalizedUpdate
from observability.audit.writer import write_audit
from storage.db.models import ChannelDialogSession, ChannelPeer

logger = logging.getLogger(__name__)

_START_PAYLOAD_RE = re.compile(
    r"^/start(?:@[A-Za-z0-9_]+)?(?:\s+|$)(.*)$", re.IGNORECASE | re.DOTALL
)
_PENDING_BIND_STEP = "await_bind"
_PENDING_PEER = "_pending_bind_"
DEFAULT_BIND_TTL = timedelta(hours=1)


class ChannelUpdateResult:
    """Structured handler outcome for webhooks / 06-06 approvals."""

    def __init__(
        self,
        *,
        status: str,
        detail: str = "",
        callback: CallbackPayload | None = None,
        peer_id: str | None = None,
        bound: bool = False,
    ) -> None:
        self.status = status
        self.detail = detail
        self.callback = callback
        self.peer_id = peer_id
        self.bound = bound


@dataclass(frozen=True, slots=True)
class BindRegistration:
    channel: str
    token_hash: str
    expires_at: datetime


def hash_bind_token(bind_token: str) -> str:
    return hashlib.sha256(bind_token.encode("utf-8")).hexdigest()


def extract_start_payload(text: str | None) -> str | None:
    """Return bind payload from `/start <token>` (Telegram deep-link / VK parity)."""
    if not text or not isinstance(text, str):
        return None
    stripped = text.strip()
    m = _START_PAYLOAD_RE.match(stripped)
    if not m:
        return None
    payload = (m.group(1) or "").strip()
    return payload or None


async def gateway_execute_side_effect(*_args: Any, **_kwargs: Any) -> None:
    """Hook for Gateway mutate paths (approvals/wizard). Patchable in tests (SPEC-9).

    Bind upsert is DB-local and does not use this hook. Approval transitions (06-06)
    and wizard confirm will call through here.
    """
    return None


def _channel_disabled(settings: Any, channel: str) -> bool:
    if channel == "telegram":
        return bool(getattr(settings, "disable_telegram", True))
    if channel == "vk":
        return bool(getattr(settings, "disable_vk", True))
    return True


async def is_allowlisted(
    session: AsyncSession, *, channel: str, peer_id: str
) -> bool:
    if not peer_id:
        return False
    result = await session.execute(
        select(ChannelPeer).where(
            ChannelPeer.channel == channel,
            ChannelPeer.peer_id == peer_id,
            ChannelPeer.revoked_at.is_(None),
        )
    )
    return result.scalar_one_or_none() is not None


async def register_pending_bind(
    session: AsyncSession,
    *,
    channel: str,
    bind_token: str,
    expires_at: datetime | None = None,
) -> BindRegistration:
    """Persist pending Owner bind token (hash only) for /start completion."""
    if channel not in {"telegram", "vk"}:
        raise ValueError("channel must be telegram or vk")
    if not bind_token:
        raise ValueError("bind_token required")
    exp = expires_at or (datetime.now(UTC) + DEFAULT_BIND_TTL)
    if exp.tzinfo is None:
        exp = exp.replace(tzinfo=UTC)
    token_hash = hash_bind_token(bind_token)
    row = ChannelDialogSession(
        channel=channel,
        peer_id=_PENDING_PEER,
        step=_PENDING_BIND_STEP,
        draft={"token_hash": token_hash},
        expires_at=exp,
    )
    session.add(row)
    await session.flush()
    return BindRegistration(channel=channel, token_hash=token_hash, expires_at=exp)


async def _consume_pending_bind(
    session: AsyncSession, *, channel: str, bind_token: str, now: datetime
) -> bool:
    token_hash = hash_bind_token(bind_token)
    result = await session.execute(
        select(ChannelDialogSession).where(
            ChannelDialogSession.channel == channel,
            ChannelDialogSession.peer_id == _PENDING_PEER,
            ChannelDialogSession.step == _PENDING_BIND_STEP,
        )
    )
    rows = list(result.scalars().all())
    matched: ChannelDialogSession | None = None
    for row in rows:
        draft = row.draft or {}
        if draft.get("token_hash") == token_hash:
            matched = row
            break
    if matched is None:
        return False
    exp = matched.expires_at
    if exp.tzinfo is None:
        exp = exp.replace(tzinfo=UTC)
    if now >= exp.astimezone(UTC):
        await session.delete(matched)
        await session.flush()
        return False
    await session.delete(matched)
    await session.flush()
    return True


async def upsert_channel_peer(
    session: AsyncSession, *, channel: str, peer_id: str
) -> ChannelPeer:
    result = await session.execute(
        select(ChannelPeer).where(
            ChannelPeer.channel == channel,
            ChannelPeer.peer_id == peer_id,
        )
    )
    row = result.scalar_one_or_none()
    if row is None:
        row = ChannelPeer(channel=channel, peer_id=peer_id)
        session.add(row)
    else:
        row.revoked_at = None
    await session.flush()
    return row


async def handle_update(
    session: AsyncSession,
    update: NormalizedUpdate,
    *,
    settings: Any,
) -> ChannelUpdateResult:
    """Allowlist-gated dispatch. Kill flags: accept, no side effects (D-18)."""
    channel = update.channel
    peer_id = update.peer_id or ""

    if _channel_disabled(settings, channel):
        await write_audit(
            session,
            event_type="channel.webhook.killed",
            actor_type="system",
            actor_id="webhook",
            resource_type="channel",
            resource_id=channel,
            payload={
                "channel": channel,
                "peer_id": peer_id,
                "kind": update.kind,
                "reason": f"disable_{channel}",
            },
        )
        return ChannelUpdateResult(status="killed", detail="channel disabled", peer_id=peer_id)

    now = datetime.now(UTC)

    # Owner bind via /start <token> — allowed before peer is on allowlist (D-17)
    if update.kind == "start":
        payload = extract_start_payload(update.text)
        if payload and peer_id:
            ok = await _consume_pending_bind(
                session, channel=channel, bind_token=payload, now=now
            )
            if ok:
                await upsert_channel_peer(session, channel=channel, peer_id=peer_id)
                await write_audit(
                    session,
                    event_type="channel.allowlist.bound",
                    actor_type="owner",
                    actor_id=peer_id,
                    resource_type="channel_peer",
                    resource_id=peer_id,
                    payload={"channel": channel, "peer_id": peer_id},
                )
                return ChannelUpdateResult(
                    status="bound", detail="peer allowlisted", peer_id=peer_id, bound=True
                )
            await write_audit(
                session,
                event_type="channel.allowlist.bind_denied",
                actor_type="system",
                actor_id="webhook",
                resource_type="channel",
                resource_id=channel,
                payload={
                    "channel": channel,
                    "peer_id": peer_id,
                    "reason": "unknown_or_expired_bind_token",
                },
            )
            return ChannelUpdateResult(
                status="bind_denied", detail="invalid bind token", peer_id=peer_id
            )
        # /start without payload — fall through to allowlist gate (no auto-bind)

    allowed = await is_allowlisted(session, channel=channel, peer_id=peer_id)
    if not allowed:
        await write_audit(
            session,
            event_type="channel.allowlist.denied",
            actor_type="system",
            actor_id="webhook",
            resource_type="channel",
            resource_id=channel,
            payload={
                "channel": channel,
                "peer_id": peer_id,
                "kind": update.kind,
            },
        )
        return ChannelUpdateResult(
            status="denied", detail="peer not allowlisted", peer_id=peer_id
        )

    if update.kind == "callback":
        hmac_key = str(getattr(settings, "channel_callback_hmac_key", "") or "")
        data = update.callback_data or update.text or ""
        try:
            payload_obj = await verify_callback_token(
                session, data, hmac_key=hmac_key, consume=True
            )
        except CallbackTokenError as exc:
            await write_audit(
                session,
                event_type="channel.callback.denied",
                actor_type="system",
                actor_id=peer_id or "webhook",
                resource_type="channel_callback",
                resource_id=peer_id or channel,
                payload={
                    "channel": channel,
                    "peer_id": peer_id,
                    "code": exc.code,
                },
            )
            return ChannelUpdateResult(
                status="callback_denied", detail=exc.code, peer_id=peer_id
            )
        # Scaffolding only — Approval transitions in 06-06
        return ChannelUpdateResult(
            status="callback_ok",
            detail="verified",
            callback=payload_obj,
            peer_id=peer_id,
        )

    # message / other / start (allowlisted, no bind payload) — wizard in 06-07
    return ChannelUpdateResult(status="ignored", detail=update.kind, peer_id=peer_id)
