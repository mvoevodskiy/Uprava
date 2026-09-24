"""Approval card notify — mint opaque buttons + Gateway telegram/vk send (D-03 / CHAT-01)."""

from __future__ import annotations

import logging
from datetime import UTC, datetime
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from domain.channels.callbacks import mint_callback_token
from domain.tools.executors.channels import execute_telegram_send, execute_vk_send
from domain.tools.identity import GatewaySubject
from storage.db.models import Approval, ChannelPeer

logger = logging.getLogger(__name__)

DEEP_LINK_PREFIX = "/ui/approvals.html?id="
CONFLICT_MSG_RU = "Уже решено в другом канале"


def approval_deep_link(approval_id: UUID | str) -> str:
    return f"{DEEP_LINK_PREFIX}{approval_id}"


def conflict_reply_text(approval_id: UUID | str) -> str:
    """D-05 short RU conflict + deep-link (no retry-spam)."""
    return f"{CONFLICT_MSG_RU}. {approval_deep_link(approval_id)}"


def build_approval_card_text(*, action_type: str, approval_id: UUID | str) -> str:
    """Brief card — action type + deep-link (D-13 style; no field dump)."""
    return f"Approval: {action_type}\n{approval_deep_link(approval_id)}"


class _SendCtx:
    """Minimal Gateway executor context for Core-trusted channel sends."""

    __slots__ = ("session", "settings", "subject")

    def __init__(self, session: AsyncSession, settings: Any) -> None:
        self.session = session
        self.settings = settings
        self.subject = GatewaySubject(type="owner", id="owner")


async def list_active_peers(session: AsyncSession, *, channel: str) -> list[str]:
    result = await session.execute(
        select(ChannelPeer.peer_id).where(
            ChannelPeer.channel == channel,
            ChannelPeer.revoked_at.is_(None),
        )
    )
    return [str(p) for p in result.scalars().all()]


def _telegram_reply_markup(*, approve_cb: str, reject_cb: str) -> dict[str, Any]:
    return {
        "inline_keyboard": [
            [
                {"text": "Approve", "callback_data": approve_cb},
                {"text": "Reject", "callback_data": reject_cb},
            ]
        ]
    }


def _vk_reply_markup(*, approve_cb: str, reject_cb: str) -> dict[str, Any]:
    return {
        "inline": True,
        "buttons": [
            [
                {
                    "action": {
                        "type": "callback",
                        "label": "Approve",
                        "payload": approve_cb,
                    }
                },
                {
                    "action": {
                        "type": "callback",
                        "label": "Reject",
                        "payload": reject_cb,
                    }
                },
            ]
        ],
    }


async def notify_approval_created(
    session: AsyncSession,
    *,
    approval: Approval,
    action_type: str,
    settings: Any | None = None,
    policy: Any | None = None,
) -> None:
    """Mint approve/reject opaque tokens and send cards to all active peers.

    ``policy`` is accepted for API symmetry with create hook / future Gateway
    pipeline use; card send goes through CHANNELS_EXECUTORS (CHAT-03) without
    re-entering the full OPA pipeline (avoids nested commit / R2 recursion).
    """
    del policy  # reserved; send uses trusted Core executor path
    if settings is None:
        from apps.api.settings import get_settings

        settings = get_settings()

    hmac_key = str(getattr(settings, "channel_callback_hmac_key", "") or "")
    if not hmac_key:
        logger.info("channel.approval.notify skip send: hmac key missing")
        return

    exp = approval.expires_at
    if exp is None:
        exp = datetime.now(UTC)
    elif exp.tzinfo is None:
        exp = exp.replace(tzinfo=UTC)

    approve_cb = await mint_callback_token(
        session,
        approval_id=approval.id,
        version=int(approval.version),
        action="approve",
        exp=exp,
        hmac_key=hmac_key,
    )
    reject_cb = await mint_callback_token(
        session,
        approval_id=approval.id,
        version=int(approval.version),
        action="reject",
        exp=exp,
        hmac_key=hmac_key,
    )

    text = build_approval_card_text(action_type=action_type, approval_id=approval.id)
    ctx = _SendCtx(session, settings)
    tg_markup = _telegram_reply_markup(approve_cb=approve_cb, reject_cb=reject_cb)
    vk_markup = _vk_reply_markup(approve_cb=approve_cb, reject_cb=reject_cb)

    if not getattr(settings, "disable_telegram", True):
        for peer_id in await list_active_peers(session, channel="telegram"):
            result = await execute_telegram_send(
                ctx,
                {
                    "peer_id": peer_id,
                    "text": text,
                    "reply_markup": tg_markup,
                    "idempotency_key": str(uuid4()),
                },
            )
            if result.status != "ok":
                logger.warning(
                    "telegram.send notify deny peer=%s code=%s msg=%s",
                    peer_id,
                    result.code,
                    result.message,
                )

    if not getattr(settings, "disable_vk", True):
        for peer_id in await list_active_peers(session, channel="vk"):
            result = await execute_vk_send(
                ctx,
                {
                    "peer_id": peer_id,
                    "text": text,
                    "reply_markup": vk_markup,
                    "idempotency_key": str(uuid4()),
                },
            )
            if result.status != "ok":
                logger.warning(
                    "vk.send notify deny peer=%s code=%s msg=%s",
                    peer_id,
                    result.code,
                    result.message,
                )


def build_approval_alert_text(*, decision: str, approval_id: UUID | str) -> str:
    """D-13 one-line alert + deep-link (no field dump)."""
    label = str(decision).strip().lower() or "resolved"
    return f"Approval {label}. {approval_deep_link(approval_id)}"


async def enqueue_approval_alert(
    session: AsyncSession,
    *,
    approval_id: UUID | str,
    decision: str,
    actor_id: str | None = None,
) -> None:
    """Enqueue channel.approval.alert outbox event."""
    from storage.outbox.service import enqueue_outbox

    await enqueue_outbox(
        session,
        event_type="channel.approval.alert",
        payload={
            "approval_id": str(approval_id),
            "decision": decision,
            "deep_link": approval_deep_link(approval_id),
        },
        actor_type="owner",
        actor_id=actor_id,
    )


async def notify_approval_resolved(
    session: AsyncSession,
    *,
    approval_id: UUID | str,
    decision: str,
    settings: Any | None = None,
    actor_id: str | None = None,
) -> None:
    """Send one-line resolve alert to allowlisted peers (SPEC-11 / D-13).

    Soft-fail caller responsibility — never raise into Approval commit path.
    """
    if settings is None:
        from apps.api.settings import get_settings

        settings = get_settings()

    await enqueue_approval_alert(
        session,
        approval_id=approval_id,
        decision=decision,
        actor_id=actor_id,
    )

    text = build_approval_alert_text(decision=decision, approval_id=approval_id)
    ctx = _SendCtx(session, settings)
    idem_base = f"channel.approval.alert:{approval_id}:{decision}"

    if not getattr(settings, "disable_telegram", True):
        for peer_id in await list_active_peers(session, channel="telegram"):
            result = await execute_telegram_send(
                ctx,
                {
                    "peer_id": peer_id,
                    "text": text,
                    "idempotency_key": f"{idem_base}:telegram:{peer_id}",
                },
            )
            if result.status != "ok":
                logger.warning(
                    "telegram.send alert deny peer=%s code=%s msg=%s",
                    peer_id,
                    result.code,
                    result.message,
                )

    if not getattr(settings, "disable_vk", True):
        for peer_id in await list_active_peers(session, channel="vk"):
            result = await execute_vk_send(
                ctx,
                {
                    "peer_id": peer_id,
                    "text": text,
                    "idempotency_key": f"{idem_base}:vk:{peer_id}",
                },
            )
            if result.status != "ok":
                logger.warning(
                    "vk.send alert deny peer=%s code=%s msg=%s",
                    peer_id,
                    result.code,
                    result.message,
                )
