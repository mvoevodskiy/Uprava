"""Channel update handling — allowlist gate, bind/start, approval callbacks (D-17/D-18/CHAT-01)."""

from __future__ import annotations

import hashlib
import logging
import re
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from domain.channels.callbacks import (
    CallbackPayload,
    CallbackTokenError,
    verify_callback_token,
)
from domain.channels.notify import (
    conflict_reply_text,
)
from domain.channels import wizard as channel_wizard
from domain.tools.executors.channels import execute_telegram_send, execute_vk_send
from domain.tools.identity import GatewaySubject
from domain.tools.pipeline import GatewayContext, gateway_execute
from domain.tools.responses import GatewayResult
from governance.policy_service import PolicyService
from integrations.channels.telegram import TelegramAdapter
from integrations.channels.types import NormalizedUpdate
from integrations.channels.vk import VkAdapter
from observability.audit.writer import write_audit
from storage.db.models import ChannelDialogSession, ChannelPeer

logger = logging.getLogger(__name__)

_START_PAYLOAD_RE = re.compile(
    r"^/start(?:@[A-Za-z0-9_]+)?(?:\s+|$)(.*)$", re.IGNORECASE | re.DOTALL
)
_PENDING_BIND_STEP = "await_bind"
_PENDING_PEER = "_pending_bind_"
DEFAULT_BIND_TTL = timedelta(hours=1)

# Short toast for Telegram answerCallbackQuery (≤200 chars)
CONFLICT_MSG_SHORT = "Уже решено в другом канале"


class ChannelUpdateResult:
    """Structured handler outcome for webhooks / approvals."""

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


async def gateway_execute_side_effect(
    session: AsyncSession,
    *,
    tool_id: str,
    payload: dict[str, Any],
    settings: Any,
    policy: Any | None = None,
    idempotency_key: str | None = None,
) -> GatewayResult:
    """In-process Gateway mutate (Pattern 4) — Owner subject, no HTTP loopback.

    Patchable in tests (SPEC-9). Default: real gateway_execute.
    """
    subject = GatewaySubject(type="owner", id="owner")
    pol = policy if policy is not None else PolicyService(settings=settings)
    ctx = GatewayContext(
        session=session,
        subject=subject,
        policy=pol,
        settings=settings,
    )
    return await gateway_execute(
        ctx,
        tool_id=tool_id,
        payload=payload,
        idempotency_key=idempotency_key or str(uuid4()),
    )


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


class _SendCtx:
    __slots__ = ("session", "settings", "subject")

    def __init__(self, session: AsyncSession, settings: Any) -> None:
        self.session = session
        self.settings = settings
        self.subject = GatewaySubject(type="owner", id="owner")


async def _reply_peer(
    session: AsyncSession,
    *,
    channel: str,
    peer_id: str,
    text: str,
    settings: Any,
    reply_markup: dict[str, Any] | None = None,
) -> None:
    """Best-effort short reply via Gateway channel send (D-05 conflict / ack / wizard)."""
    ctx = _SendCtx(session, settings)
    markup = channel_wizard.to_channel_reply_markup(channel, reply_markup)
    payload: dict[str, Any] = {
        "peer_id": peer_id,
        "text": text,
        "idempotency_key": str(uuid4()),
    }
    if markup is not None:
        payload["reply_markup"] = markup
    try:
        if channel == "telegram" and not getattr(settings, "disable_telegram", True):
            await execute_telegram_send(ctx, payload)
        elif channel == "vk" and not getattr(settings, "disable_vk", True):
            await execute_vk_send(ctx, payload)
    except Exception:
        logger.exception("channel reply soft-fail channel=%s peer=%s", channel, peer_id)


async def _answer_callback_soft(
    *,
    channel: str,
    callback_id: str | None,
    text: str | None,
    settings: Any,
) -> None:
    if not callback_id:
        return
    try:
        from domain.tools.executors import channels as ch

        if channel == "telegram":
            adapter = TelegramAdapter.from_settings(
                settings, client=ch._telegram_client_override
            )
            await adapter.answer_callback(callback_id, text=text)
        elif channel == "vk":
            adapter = VkAdapter.from_settings(
                settings, client=ch._vk_client_override
            )
            await adapter.answer_callback(callback_id, text=text)
    except Exception:
        logger.exception(
            "answer_callback soft-fail channel=%s callback_id=%s", channel, callback_id
        )


async def _handle_approval_callback(
    session: AsyncSession,
    update: NormalizedUpdate,
    *,
    settings: Any,
    policy: Any | None,
    payload_obj: CallbackPayload,
) -> ChannelUpdateResult:
    """Gateway approval.approve|reject + D-05 conflict UX (CHAT-01)."""
    channel = update.channel
    peer_id = update.peer_id or ""
    action = payload_obj.action
    tool_id = "approval.approve" if action == "approve" else "approval.reject"
    gw_payload: dict[str, Any] = {
        "approval_id": str(payload_obj.approval_id),
        "version": int(payload_obj.version),
    }
    if tool_id == "approval.reject":
        gw_payload["reason"] = "rejected via messenger"

    result = await gateway_execute_side_effect(
        session,
        tool_id=tool_id,
        payload=gw_payload,
        settings=settings,
        policy=policy,
    )

    if result.status == "conflict":
        msg = conflict_reply_text(payload_obj.approval_id)
        await _reply_peer(
            session, channel=channel, peer_id=peer_id, text=msg, settings=settings
        )
        await _answer_callback_soft(
            channel=channel,
            callback_id=update.callback_id,
            text=CONFLICT_MSG_SHORT,
            settings=settings,
        )
        await write_audit(
            session,
            event_type="channel.callback.conflict",
            actor_type="owner",
            actor_id=peer_id or "messenger",
            resource_type="approval",
            resource_id=str(payload_obj.approval_id),
            payload={
                "channel": channel,
                "action": action,
                "code": result.code,
                "message": result.message,
            },
        )
        return ChannelUpdateResult(
            status="conflict",
            detail=result.message or "conflict",
            callback=payload_obj,
            peer_id=peer_id,
        )

    if result.status != "ok":
        await _answer_callback_soft(
            channel=channel,
            callback_id=update.callback_id,
            text=result.message or "error",
            settings=settings,
        )
        await write_audit(
            session,
            event_type="channel.callback.denied",
            actor_type="system",
            actor_id=peer_id or "webhook",
            resource_type="approval",
            resource_id=str(payload_obj.approval_id),
            payload={
                "channel": channel,
                "action": action,
                "status": result.status,
                "code": result.code,
            },
        )
        return ChannelUpdateResult(
            status="callback_denied",
            detail=result.code or result.status,
            callback=payload_obj,
            peer_id=peer_id,
        )

    decision = "approved" if action == "approve" else "rejected"
    # Resolve alert send lives in resolve_approve/reject (SPEC-11); avoid double enqueue.

    ack = "Одобрено" if action == "approve" else "Отклонено"
    await _answer_callback_soft(
        channel=channel,
        callback_id=update.callback_id,
        text=ack,
        settings=settings,
    )
    return ChannelUpdateResult(
        status=decision,
        detail="ok",
        callback=payload_obj,
        peer_id=peer_id,
    )


async def _handle_wizard(
    session: AsyncSession,
    update: NormalizedUpdate,
    *,
    settings: Any,
    policy: Any | None,
    user_input: str,
    restart: bool = False,
) -> ChannelUpdateResult:
    """Advance shop wizard; confirm → Gateway initiative.create (CHAT-02)."""
    channel = update.channel
    peer_id = update.peer_id or ""
    now = datetime.now(UTC)

    if restart:
        await channel_wizard.clear_wizard_session(
            session, channel=channel, peer_id=peer_id
        )
        transition = channel_wizard.start_wizard()
        await channel_wizard.save_wizard_session(
            session,
            channel=channel,
            peer_id=peer_id,
            step=transition.step,
            draft=transition.draft,
        )
        await _reply_peer(
            session,
            channel=channel,
            peer_id=peer_id,
            text=transition.prompt,
            settings=settings,
            reply_markup=transition.reply_markup,
        )
        await _answer_callback_soft(
            channel=channel,
            callback_id=update.callback_id,
            text=None,
            settings=settings,
        )
        return ChannelUpdateResult(
            status="wizard", detail=transition.step, peer_id=peer_id
        )

    row = await channel_wizard.load_wizard_session(
        session, channel=channel, peer_id=peer_id
    )
    if row is None:
        # No active session — ignore non-command message
        return ChannelUpdateResult(
            status="ignored", detail="no_wizard_session", peer_id=peer_id
        )

    transition = channel_wizard.apply_input(
        row.step,
        dict(row.draft or {}),
        user_input,
        expires_at=row.expires_at,
        now=now,
    )

    if transition.status == "expired":
        await channel_wizard.clear_wizard_session(
            session, channel=channel, peer_id=peer_id
        )
        await _reply_peer(
            session,
            channel=channel,
            peer_id=peer_id,
            text=transition.prompt,
            settings=settings,
        )
        await _answer_callback_soft(
            channel=channel,
            callback_id=update.callback_id,
            text="Сессия истекла",
            settings=settings,
        )
        return ChannelUpdateResult(
            status="wizard_expired", detail="session_expired", peer_id=peer_id
        )

    if transition.status == "cancelled":
        await channel_wizard.clear_wizard_session(
            session, channel=channel, peer_id=peer_id
        )
        await _reply_peer(
            session,
            channel=channel,
            peer_id=peer_id,
            text=transition.prompt,
            settings=settings,
        )
        await _answer_callback_soft(
            channel=channel,
            callback_id=update.callback_id,
            text="Отменено",
            settings=settings,
        )
        return ChannelUpdateResult(
            status="wizard_cancelled", detail="cancelled", peer_id=peer_id
        )

    if transition.status == "error":
        # Keep session on current step; refresh draft if unchanged
        await channel_wizard.save_wizard_session(
            session,
            channel=channel,
            peer_id=peer_id,
            step=transition.step,
            draft=transition.draft,
            expires_at=row.expires_at,
        )
        await _reply_peer(
            session,
            channel=channel,
            peer_id=peer_id,
            text=transition.prompt or (transition.error or "Ошибка"),
            settings=settings,
            reply_markup=transition.reply_markup,
        )
        await _answer_callback_soft(
            channel=channel,
            callback_id=update.callback_id,
            text=(transition.error or "Ошибка")[:200],
            settings=settings,
        )
        return ChannelUpdateResult(
            status="wizard_error",
            detail=transition.error or "error",
            peer_id=peer_id,
        )

    if transition.status == "confirmed":
        payload = transition.create_payload or {}
        result = await gateway_execute_side_effect(
            session,
            tool_id="initiative.create",
            payload=payload,
            settings=settings,
            policy=policy,
            idempotency_key=str(uuid4()),
        )
        await channel_wizard.clear_wizard_session(
            session, channel=channel, peer_id=peer_id
        )
        if result.status != "ok":
            msg = result.message or result.code or "не удалось создать"
            await _reply_peer(
                session,
                channel=channel,
                peer_id=peer_id,
                text=f"Ошибка Gateway: {msg}",
                settings=settings,
            )
            await _answer_callback_soft(
                channel=channel,
                callback_id=update.callback_id,
                text="Ошибка",
                settings=settings,
            )
            await write_audit(
                session,
                event_type="channel.wizard.create_denied",
                actor_type="owner",
                actor_id=peer_id,
                resource_type="initiative",
                resource_id=peer_id,
                payload={
                    "channel": channel,
                    "status": result.status,
                    "code": result.code,
                    "payload": payload,
                },
            )
            return ChannelUpdateResult(
                status="wizard_create_denied",
                detail=result.code or result.status,
                peer_id=peer_id,
            )

        init_id = None
        if isinstance(result.result, dict):
            init_id = result.result.get("id")
        ack = channel_wizard.PROMPT_DONE
        if init_id:
            ack = f"{ack}\nid: {init_id}"
        await _reply_peer(
            session,
            channel=channel,
            peer_id=peer_id,
            text=ack,
            settings=settings,
        )
        await _answer_callback_soft(
            channel=channel,
            callback_id=update.callback_id,
            text="Создано",
            settings=settings,
        )
        await write_audit(
            session,
            event_type="channel.wizard.confirmed",
            actor_type="owner",
            actor_id=peer_id,
            resource_type="initiative",
            resource_id=str(init_id) if init_id else peer_id,
            payload={
                "channel": channel,
                "initiative_type": payload.get("initiative_type"),
                "client_source": payload.get("client_source"),
            },
        )
        return ChannelUpdateResult(
            status="wizard_confirmed",
            detail=str(init_id or "ok"),
            peer_id=peer_id,
        )

    # status == ok — advance step
    await channel_wizard.save_wizard_session(
        session,
        channel=channel,
        peer_id=peer_id,
        step=transition.step,
        draft=transition.draft,
        expires_at=row.expires_at,
    )
    await _reply_peer(
        session,
        channel=channel,
        peer_id=peer_id,
        text=transition.prompt,
        settings=settings,
        reply_markup=transition.reply_markup,
    )
    await _answer_callback_soft(
        channel=channel,
        callback_id=update.callback_id,
        text=None,
        settings=settings,
    )
    return ChannelUpdateResult(
        status="wizard", detail=transition.step, peer_id=peer_id
    )


async def handle_update(
    session: AsyncSession,
    update: NormalizedUpdate,
    *,
    settings: Any,
    policy: Any | None = None,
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
                # Best-effort ack in messenger so Owner sees bind succeeded
                await _reply_peer(
                    session,
                    channel=channel,
                    peer_id=peer_id,
                    text="Канал привязан к Управе. Можно получать approvals и /new.",
                    settings=settings,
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
        data = update.callback_data or update.text or ""
        wiz_input = channel_wizard.parse_wizard_callback(data)
        if wiz_input is not None:
            return await _handle_wizard(
                session,
                update,
                settings=settings,
                policy=policy,
                user_input=wiz_input,
            )
        hmac_key = str(getattr(settings, "channel_callback_hmac_key", "") or "")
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
        return await _handle_approval_callback(
            session,
            update,
            settings=settings,
            policy=policy,
            payload_obj=payload_obj,
        )

    # message / start (allowlisted) — shop wizard entry / steps (CHAT-02)
    cmd = channel_wizard.is_wizard_command(update.text)
    if cmd == "new":
        return await _handle_wizard(
            session,
            update,
            settings=settings,
            policy=policy,
            user_input="",
            restart=True,
        )
    if cmd == "cancel":
        return await _handle_wizard(
            session,
            update,
            settings=settings,
            policy=policy,
            user_input=channel_wizard.INPUT_CANCEL,
        )

    existing = await channel_wizard.load_wizard_session(
        session, channel=channel, peer_id=peer_id
    )
    if existing is not None:
        return await _handle_wizard(
            session,
            update,
            settings=settings,
            policy=policy,
            user_input=update.text or "",
        )

    return ChannelUpdateResult(status="ignored", detail=update.kind, peer_id=peer_id)
