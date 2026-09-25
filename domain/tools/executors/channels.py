"""Gateway executors for telegram.send / vk.send / §16 sales / channel.* .

Tokens stay on Core (Settings / from_settings); Agent never receives them.
Peer allowlist enforced against core.channel_peers for TG/VK (D-07).
Commercial §16 sends: disable_outbound_network fail-closed (SPEC-11).
"""

from __future__ import annotations

import secrets
from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

from sqlalchemy import select

from domain.tools.executors._errors import map_exc, require_uuid, validation_error
from domain.tools.responses import GatewayResult, deny, ok
from integrations.channels.avito import AvitoAdapter, AvitoAdapterError
from integrations.channels.marketplace import MarketplaceAdapter, MarketplaceAdapterError
from integrations.channels.social import SocialAdapter, SocialAdapterError
from integrations.channels.telegram import TelegramAdapter, TelegramAdapterError
from integrations.channels.types import SendRequest
from integrations.channels.vk import VkAdapter, VkAdapterError
from integrations.channels.web import WebAdapter, WebAdapterError
from storage.db.models import ChannelPeer

_telegram_client_override: Any | None = None
_vk_client_override: Any | None = None
_avito_client_override: Any | None = None
_web_client_override: Any | None = None
_marketplace_client_override: Any | None = None
_social_client_override: Any | None = None


def set_telegram_client_override(client: Any | None) -> None:
    """Tests only — inject MockTransport-backed httpx.AsyncClient."""
    global _telegram_client_override
    _telegram_client_override = client


def set_vk_client_override(client: Any | None) -> None:
    """Tests only — inject MockTransport-backed httpx.AsyncClient."""
    global _vk_client_override
    _vk_client_override = client


def set_avito_client_override(client: Any | None) -> None:
    """Tests only — inject MockTransport-backed httpx.AsyncClient."""
    global _avito_client_override
    _avito_client_override = client


def set_web_client_override(client: Any | None) -> None:
    """Tests only — inject MockTransport-backed httpx.AsyncClient."""
    global _web_client_override
    _web_client_override = client


def set_marketplace_client_override(client: Any | None) -> None:
    """Tests only — inject MockTransport-backed httpx.AsyncClient."""
    global _marketplace_client_override
    _marketplace_client_override = client


def set_social_client_override(client: Any | None) -> None:
    """Tests only — inject MockTransport-backed httpx.AsyncClient."""
    global _social_client_override
    _social_client_override = client


def _telegram_adapter(settings: Any) -> TelegramAdapter:
    return TelegramAdapter.from_settings(
        settings, client=_telegram_client_override
    )


def _vk_adapter(settings: Any) -> VkAdapter:
    return VkAdapter.from_settings(settings, client=_vk_client_override)


def _avito_adapter(settings: Any) -> AvitoAdapter:
    return AvitoAdapter.from_settings(settings, client=_avito_client_override)


def _web_adapter(settings: Any) -> WebAdapter:
    return WebAdapter.from_settings(settings, client=_web_client_override)


def _marketplace_adapter(settings: Any) -> MarketplaceAdapter:
    return MarketplaceAdapter.from_settings(
        settings, client=_marketplace_client_override
    )


def _social_adapter(settings: Any) -> SocialAdapter:
    return SocialAdapter.from_settings(settings, client=_social_client_override)


def _telegram_disabled(ctx: Any, tool_id: str) -> GatewayResult | None:
    settings = ctx.settings
    if getattr(settings, "disable_telegram", True):
        return deny(
            tool_id,
            code="telegram.disabled",
            message="telegram disabled by kill switch",
        )
    if getattr(settings, "disable_all_external_writes", True):
        return deny(
            tool_id,
            code="external_writes.disabled",
            message="external writes disabled by kill switch",
        )
    return None


def _vk_disabled(ctx: Any, tool_id: str) -> GatewayResult | None:
    settings = ctx.settings
    if getattr(settings, "disable_vk", True):
        return deny(
            tool_id,
            code="vk.disabled",
            message="vk disabled by kill switch",
        )
    if getattr(settings, "disable_all_external_writes", True):
        return deny(
            tool_id,
            code="external_writes.disabled",
            message="external writes disabled by kill switch",
        )
    return None


def _sales_outbound_disabled(ctx: Any, tool_id: str) -> GatewayResult | None:
    """Fail-closed commercial §16 sends (SPEC-11 / T-07-06-SPAM)."""
    settings = ctx.settings
    if getattr(settings, "disable_outbound_network", True):
        return deny(
            tool_id,
            code="outbound.disabled",
            message="outbound network disabled by kill switch",
        )
    if getattr(settings, "disable_all_external_writes", True):
        return deny(
            tool_id,
            code="external_writes.disabled",
            message="external writes disabled by kill switch",
        )
    return None


def _peer_from_payload(payload: dict[str, Any]) -> str | None:
    raw = payload.get("peer_id")
    if raw is None:
        raw = payload.get("chat_id")
    if raw is None:
        return None
    return str(raw).strip() or None


async def _peer_allowlisted(
    ctx: Any, *, channel: str, peer_id: str
) -> bool:
    result = await ctx.session.execute(
        select(ChannelPeer).where(
            ChannelPeer.channel == channel,
            ChannelPeer.peer_id == peer_id,
            ChannelPeer.revoked_at.is_(None),
        )
    )
    return result.scalar_one_or_none() is not None


def _send_result(tool_id: str, receipt: Any) -> GatewayResult:
    """Return ok receipt without token-bearing fields."""
    return ok(
        tool_id,
        {
            "external_message_id": receipt.external_message_id,
            "raw": dict(receipt.raw or {}),
        },
    )


async def execute_telegram_send(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "telegram.send"
    disabled = _telegram_disabled(ctx, tool_id)
    if disabled:
        return disabled

    peer_id = _peer_from_payload(payload)
    if not peer_id:
        return validation_error(tool_id, "peer_id or chat_id is required")
    text = payload.get("text")
    if text is None or not str(text).strip():
        return validation_error(tool_id, "text is required")

    if not await _peer_allowlisted(ctx, channel="telegram", peer_id=peer_id):
        return deny(
            tool_id,
            code="peer_not_allowlisted",
            message=f"telegram peer {peer_id!r} is not allowlisted",
        )

    token = getattr(ctx.settings, "telegram_bot_token", None) or ""
    if not str(token).strip() and _telegram_client_override is None:
        return deny(
            tool_id,
            code="telegram.token_missing",
            message="telegram bot token missing on Core",
        )

    idem = str(payload.get("idempotency_key") or uuid4())
    req = SendRequest(
        peer_id=peer_id,
        text=str(text),
        reply_markup=payload.get("reply_markup"),
    )
    try:
        receipt = await _telegram_adapter(ctx.settings).send(
            req, idempotency_key=idem
        )
    except TelegramAdapterError as exc:
        return deny(tool_id, code="telegram.send_failed", message=str(exc))
    except Exception as exc:
        mapped = map_exc(tool_id, exc)
        if mapped is not None:
            return mapped
        raise
    return _send_result(tool_id, receipt)


async def execute_vk_send(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "vk.send"
    disabled = _vk_disabled(ctx, tool_id)
    if disabled:
        return disabled

    peer_id = _peer_from_payload(payload)
    if not peer_id:
        return validation_error(tool_id, "peer_id or chat_id is required")
    text = payload.get("text")
    if text is None or not str(text).strip():
        return validation_error(tool_id, "text is required")

    if not await _peer_allowlisted(ctx, channel="vk", peer_id=peer_id):
        return deny(
            tool_id,
            code="peer_not_allowlisted",
            message=f"vk peer {peer_id!r} is not allowlisted",
        )

    token = getattr(ctx.settings, "vk_bot_token", None) or ""
    if not str(token).strip() and _vk_client_override is None:
        return deny(
            tool_id,
            code="vk.token_missing",
            message="vk bot token missing on Core",
        )

    idem = str(payload.get("idempotency_key") or uuid4())
    req = SendRequest(
        peer_id=peer_id,
        text=str(text),
        reply_markup=payload.get("reply_markup"),
    )
    try:
        receipt = await _vk_adapter(ctx.settings).send(req, idempotency_key=idem)
    except VkAdapterError as exc:
        return deny(tool_id, code="vk.send_failed", message=str(exc))
    except Exception as exc:
        mapped = map_exc(tool_id, exc)
        if mapped is not None:
            return mapped
        raise
    return _send_result(tool_id, receipt)


async def execute_avito_send(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "avito.send"
    disabled = _sales_outbound_disabled(ctx, tool_id)
    if disabled:
        return disabled

    peer_id = _peer_from_payload(payload)
    if not peer_id:
        return validation_error(tool_id, "peer_id or chat_id is required")
    text = payload.get("text")
    if text is None or not str(text).strip():
        return validation_error(tool_id, "text is required")

    token = getattr(ctx.settings, "avito_access_token", None) or ""
    if not str(token).strip() and _avito_client_override is None:
        return deny(
            tool_id,
            code="avito.token_missing",
            message="avito access token missing on Core",
        )

    idem = str(payload.get("idempotency_key") or uuid4())
    req = SendRequest(peer_id=peer_id, text=str(text), reply_markup=payload.get("reply_markup"))
    try:
        receipt = await _avito_adapter(ctx.settings).send(req, idempotency_key=idem)
    except AvitoAdapterError as exc:
        return deny(tool_id, code="avito.send_failed", message=str(exc))
    except Exception as exc:
        mapped = map_exc(tool_id, exc)
        if mapped is not None:
            return mapped
        raise
    return _send_result(tool_id, receipt)


async def execute_web_publish(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "web.publish"
    disabled = _sales_outbound_disabled(ctx, tool_id)
    if disabled:
        return disabled

    peer_id = _peer_from_payload(payload) or str(payload.get("slug") or "").strip() or None
    if not peer_id:
        return validation_error(tool_id, "peer_id, chat_id, or slug is required")
    text = payload.get("text")
    if text is None or not str(text).strip():
        return validation_error(tool_id, "text is required")

    url = getattr(ctx.settings, "web_publish_url", None) or ""
    if not str(url).strip() and _web_client_override is None:
        return deny(
            tool_id,
            code="web.url_missing",
            message="web publish URL missing on Core",
        )

    idem = str(payload.get("idempotency_key") or uuid4())
    req = SendRequest(peer_id=peer_id, text=str(text), reply_markup=payload.get("reply_markup"))
    try:
        receipt = await _web_adapter(ctx.settings).publish(req, idempotency_key=idem)
    except WebAdapterError as exc:
        return deny(tool_id, code="web.publish_failed", message=str(exc))
    except Exception as exc:
        mapped = map_exc(tool_id, exc)
        if mapped is not None:
            return mapped
        raise
    return _send_result(tool_id, receipt)


async def execute_marketplace_send(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "marketplace.send"
    disabled = _sales_outbound_disabled(ctx, tool_id)
    if disabled:
        return disabled

    peer_id = _peer_from_payload(payload)
    if not peer_id:
        return validation_error(tool_id, "peer_id or chat_id is required")
    text = payload.get("text")
    if text is None or not str(text).strip():
        return validation_error(tool_id, "text is required")

    api_url = getattr(ctx.settings, "marketplace_api_url", None) or ""
    if not str(api_url).strip() and _marketplace_client_override is None:
        return deny(
            tool_id,
            code="marketplace.url_missing",
            message="marketplace API URL missing on Core",
        )

    idem = str(payload.get("idempotency_key") or uuid4())
    req = SendRequest(peer_id=peer_id, text=str(text), reply_markup=payload.get("reply_markup"))
    try:
        receipt = await _marketplace_adapter(ctx.settings).send(
            req, idempotency_key=idem
        )
    except MarketplaceAdapterError as exc:
        return deny(tool_id, code="marketplace.send_failed", message=str(exc))
    except Exception as exc:
        mapped = map_exc(tool_id, exc)
        if mapped is not None:
            return mapped
        raise
    return _send_result(tool_id, receipt)


async def execute_social_send(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "social.send"
    disabled = _sales_outbound_disabled(ctx, tool_id)
    if disabled:
        return disabled

    peer_id = _peer_from_payload(payload)
    if not peer_id:
        return validation_error(tool_id, "peer_id or chat_id is required")
    text = payload.get("text")
    if text is None or not str(text).strip():
        return validation_error(tool_id, "text is required")

    api_url = getattr(ctx.settings, "social_api_url", None) or ""
    if not str(api_url).strip() and _social_client_override is None:
        return deny(
            tool_id,
            code="social.url_missing",
            message="social API URL missing on Core",
        )

    idem = str(payload.get("idempotency_key") or uuid4())
    req = SendRequest(peer_id=peer_id, text=str(text), reply_markup=payload.get("reply_markup"))
    try:
        receipt = await _social_adapter(ctx.settings).send(req, idempotency_key=idem)
    except SocialAdapterError as exc:
        return deny(tool_id, code="social.send_failed", message=str(exc))
    except Exception as exc:
        mapped = map_exc(tool_id, exc)
        if mapped is not None:
            return mapped
        raise
    return _send_result(tool_id, receipt)


def _token_configured(value: Any) -> bool:
    return bool(str(value or "").strip())


async def execute_channel_status_get(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    """Owner UI channel status — flags + configured, never plaintext tokens."""
    tool_id = "channel.status.get"
    del payload
    s = ctx.settings
    return ok(
        tool_id,
        {
            "telegram": {
                "disabled": bool(getattr(s, "disable_telegram", True)),
                "token_configured": _token_configured(
                    getattr(s, "telegram_bot_token", None)
                ),
                "bot_username": str(getattr(s, "telegram_bot_username", "") or ""),
            },
            "vk": {
                "disabled": bool(getattr(s, "disable_vk", True)),
                "token_configured": _token_configured(getattr(s, "vk_bot_token", None)),
                "group_id": str(getattr(s, "vk_group_id", "") or ""),
            },
            "disable_all_external_writes": bool(
                getattr(s, "disable_all_external_writes", True)
            ),
        },
    )


async def execute_channel_allowlist_list(
    ctx: Any, payload: dict[str, Any]
) -> GatewayResult:
    tool_id = "channel.allowlist.list"
    channel = payload.get("channel")
    include_revoked = bool(payload.get("include_revoked"))
    stmt = select(ChannelPeer).order_by(ChannelPeer.created_at.desc())
    if channel is not None:
        ch = str(channel).strip()
        if ch not in {"telegram", "vk"}:
            return validation_error(tool_id, "channel must be telegram or vk")
        stmt = stmt.where(ChannelPeer.channel == ch)
    if not include_revoked:
        stmt = stmt.where(ChannelPeer.revoked_at.is_(None))
    result = await ctx.session.execute(stmt)
    rows = list(result.scalars().all())
    return ok(
        tool_id,
        {
            "items": [
                {
                    "id": str(r.id),
                    "channel": r.channel,
                    "peer_id": r.peer_id,
                    "created_at": r.created_at.isoformat() if r.created_at else None,
                    "revoked_at": r.revoked_at.isoformat() if r.revoked_at else None,
                }
                for r in rows
            ]
        },
    )


async def execute_channel_allowlist_bind_link(
    ctx: Any, payload: dict[str, Any]
) -> GatewayResult:
    """Return messenger deep-link; persist pending token for webhook /start bind."""
    tool_id = "channel.allowlist.bind_link"
    channel = str(payload.get("channel") or "").strip()
    if channel not in {"telegram", "vk"}:
        return validation_error(tool_id, "channel must be telegram or vk")
    bind_token = secrets.token_urlsafe(16)
    s = ctx.settings
    if channel == "telegram":
        username = str(getattr(s, "telegram_bot_username", "") or "").lstrip("@")
        if not username:
            return deny(
                tool_id,
                code="telegram.username_missing",
                message="telegram_bot_username not configured",
            )
        url = f"https://t.me/{username}?start={bind_token}"
    else:
        group = str(getattr(s, "vk_group_id", "") or "").strip()
        if not group:
            return deny(
                tool_id,
                code="vk.group_missing",
                message="vk_group_id not configured",
            )
        # Community write deep-link; start payload carried for webhook bind verify
        url = f"https://vk.me/club{group}?ref={bind_token}"
    from domain.channels.service import register_pending_bind

    await register_pending_bind(
        ctx.session, channel=channel, bind_token=bind_token
    )
    return ok(
        tool_id,
        {
            "channel": channel,
            "bind_token": bind_token,
            "url": url,
        },
    )


async def execute_channel_allowlist_revoke(
    ctx: Any, payload: dict[str, Any]
) -> GatewayResult:
    tool_id = "channel.allowlist.revoke"
    peer_uuid = payload.get("id") or payload.get("peer_uuid")
    channel = payload.get("channel")
    peer_id = payload.get("peer_id")

    row: ChannelPeer | None = None
    if peer_uuid is not None:
        uid, err = require_uuid(tool_id, peer_uuid, field="id")
        if err:
            return err
        row = await ctx.session.get(ChannelPeer, uid)
    elif channel is not None and peer_id is not None:
        ch = str(channel).strip()
        if ch not in {"telegram", "vk"}:
            return validation_error(tool_id, "channel must be telegram or vk")
        result = await ctx.session.execute(
            select(ChannelPeer).where(
                ChannelPeer.channel == ch,
                ChannelPeer.peer_id == str(peer_id),
                ChannelPeer.revoked_at.is_(None),
            )
        )
        row = result.scalar_one_or_none()
    else:
        return validation_error(tool_id, "id or (channel, peer_id) required")

    if row is None:
        return deny(tool_id, code="not_found", message="channel peer not found")
    if row.revoked_at is not None:
        return ok(
            tool_id,
            {
                "id": str(row.id),
                "channel": row.channel,
                "peer_id": row.peer_id,
                "revoked": False,
                "already_revoked": True,
            },
        )
    row.revoked_at = datetime.now(UTC)
    await ctx.session.flush()
    return ok(
        tool_id,
        {
            "id": str(row.id),
            "channel": row.channel,
            "peer_id": row.peer_id,
            "revoked": True,
            "revoked_at": row.revoked_at.isoformat(),
        },
    )


async def execute_settings_brief_get(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "settings.brief.get"
    del payload  # no input
    from domain.channels.brief import load_brief_schedule

    schedule = await load_brief_schedule(ctx.session)
    return ok(tool_id, schedule)


async def execute_settings_brief_update(
    ctx: Any, payload: dict[str, Any]
) -> GatewayResult:
    tool_id = "settings.brief.update"
    from domain.channels.brief import BriefScheduleError, save_brief_schedule

    try:
        schedule = await save_brief_schedule(ctx.session, payload)
    except BriefScheduleError as exc:
        return validation_error(tool_id, str(exc))
    return ok(tool_id, schedule)


def _require_owner(ctx: Any, tool_id: str) -> GatewayResult | None:
    subject = getattr(ctx, "subject", None)
    if subject is None or getattr(subject, "type", None) != "owner":
        return deny(
            tool_id,
            code="ceo_chat.owner_required",
            message="CEO Chat tools require Owner authentication",
        )
    return None


async def execute_ceo_chat_ensure_session(
    ctx: Any, payload: dict[str, Any]
) -> GatewayResult:
    """ceo_chat.ensure_session — singleton Task with metadata.ceo_chat=true (D-14)."""
    tool_id = "ceo_chat.ensure_session"
    del payload
    denied = _require_owner(ctx, tool_id)
    if denied:
        return denied
    from domain.channels.ceo_chat import CeoChatError, ensure_session

    try:
        task = await ensure_session(ctx.session, actor_id=str(ctx.subject.id))
    except CeoChatError as exc:
        return deny(tool_id, code=exc.code, message=exc.message)
    return ok(
        tool_id,
        {
            "task_id": str(task.id),
            "assigned_agent_id": (
                str(task.assigned_agent_id) if task.assigned_agent_id else None
            ),
            "ceo_chat": True,
        },
    )


async def execute_ceo_chat_message_list(
    ctx: Any, payload: dict[str, Any]
) -> GatewayResult:
    """ceo_chat.message.list — Owner history via Gateway (D-15 / T-06-14)."""
    tool_id = "ceo_chat.message.list"
    denied = _require_owner(ctx, tool_id)
    if denied:
        return denied
    from domain.channels.ceo_chat import find_ceo_task, list_messages

    limit_raw = payload.get("limit", 100)
    try:
        limit = int(limit_raw)
    except (TypeError, ValueError):
        return validation_error(tool_id, "limit must be an integer")
    messages = await list_messages(ctx.session, limit=limit)
    task = await find_ceo_task(ctx.session)
    return ok(
        tool_id,
        {
            "messages": messages,
            "task_id": str(task.id) if task is not None else None,
        },
    )


CHANNELS_EXECUTORS: dict[str, Any] = {
    "telegram.send": execute_telegram_send,
    "vk.send": execute_vk_send,
    "avito.send": execute_avito_send,
    "web.publish": execute_web_publish,
    "marketplace.send": execute_marketplace_send,
    "social.send": execute_social_send,
    "channel.status.get": execute_channel_status_get,
    "channel.allowlist.list": execute_channel_allowlist_list,
    "channel.allowlist.bind_link": execute_channel_allowlist_bind_link,
    "channel.allowlist.revoke": execute_channel_allowlist_revoke,
    "settings.brief.get": execute_settings_brief_get,
    "settings.brief.update": execute_settings_brief_update,
    "ceo_chat.ensure_session": execute_ceo_chat_ensure_session,
    "ceo_chat.message.list": execute_ceo_chat_message_list,
}
