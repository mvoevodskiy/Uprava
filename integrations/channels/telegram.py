"""Telegram Bot API adapter — httpx → api.telegram.org only (D-01, D-19, T-06-09)."""

from __future__ import annotations

import json
import secrets
from typing import Any

import httpx

from integrations.channels.types import NormalizedUpdate, SendReceipt, SendRequest

TELEGRAM_API_HOST = "api.telegram.org"
TELEGRAM_API_BASE = f"https://{TELEGRAM_API_HOST}"
TELEGRAM_SECRET_HEADER = "X-Telegram-Bot-Api-Secret-Token"


class TelegramAdapterError(Exception):
    """Telegram API error with optional HTTP status."""

    def __init__(self, message: str, *, status_code: int | None = None) -> None:
        super().__init__(message)
        self.status_code = status_code


class TelegramAdapter:
    """Thin Telegram Bot API client (sendMessage / answerCallbackQuery / webhook verify)."""

    channel_id: str = "telegram"
    supports_inbound: bool = True

    def __init__(
        self,
        *,
        bot_token: str,
        webhook_secret: str = "",
        timeout: float = 30.0,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        self.bot_token = (bot_token or "").strip()
        self.webhook_secret = (webhook_secret or "").strip()
        self._timeout = timeout
        self._client = client

    @classmethod
    def from_settings(cls, settings: Any, **kwargs: Any) -> TelegramAdapter:
        """Build from Settings; tokens from Core SOPS/env only."""
        token = kwargs.pop("bot_token", None)
        if token is None:
            token = getattr(settings, "telegram_bot_token", None) or ""
        secret = kwargs.pop("webhook_secret", None)
        if secret is None:
            secret = getattr(settings, "telegram_webhook_secret", None) or ""
        return cls(bot_token=str(token), webhook_secret=str(secret), **kwargs)

    def _api_url(self, method: str) -> str:
        if not self.bot_token:
            raise TelegramAdapterError("telegram bot token missing")
        return f"{TELEGRAM_API_BASE}/bot{self.bot_token}/{method}"

    async def _request(
        self,
        method: str,
        *,
        json_body: dict[str, Any] | None = None,
    ) -> httpx.Response:
        url = self._api_url(method)
        kwargs: dict[str, Any] = {
            "method": "POST",
            "url": url,
            "timeout": self._timeout,
        }
        if json_body is not None:
            kwargs["json"] = json_body
        if self._client is not None:
            return await self._client.request(**kwargs)
        async with httpx.AsyncClient(timeout=self._timeout) as client:
            return await client.request(**kwargs)

    async def verify_webhook(self, headers: dict[str, str], body: bytes) -> bool:
        """Compare X-Telegram-Bot-Api-Secret-Token with configured secret (T-06-04)."""
        del body  # Telegram authenticity is header secret_token, not body HMAC
        if not self.webhook_secret:
            return False
        # Case-insensitive header lookup (ASGI / proxies)
        expected = self.webhook_secret
        header_value: str | None = None
        for key, value in headers.items():
            if key.lower() == TELEGRAM_SECRET_HEADER.lower():
                header_value = value
                break
        if not header_value:
            return False
        return secrets.compare_digest(header_value, expected)

    async def parse_update(self, body: dict[str, Any]) -> NormalizedUpdate:
        """Normalize Telegram Update → NormalizedUpdate."""
        if "callback_query" in body:
            cq = body["callback_query"] or {}
            msg = cq.get("message") or {}
            chat = msg.get("chat") or {}
            peer = chat.get("id")
            return NormalizedUpdate(
                channel=self.channel_id,
                peer_id=str(peer) if peer is not None else "",
                kind="callback",
                text=cq.get("data"),
                callback_id=str(cq["id"]) if cq.get("id") is not None else None,
                callback_data=cq.get("data"),
                raw=body,
            )
        message = body.get("message") or body.get("edited_message") or {}
        chat = message.get("chat") or {}
        peer = chat.get("id")
        text = message.get("text")
        kind: Any = "message"
        if isinstance(text, str) and text.startswith("/start"):
            kind = "start"
        elif not message:
            kind = "other"
        return NormalizedUpdate(
            channel=self.channel_id,
            peer_id=str(peer) if peer is not None else "",
            kind=kind,
            text=text if isinstance(text, str) else None,
            raw=body,
        )

    async def send(self, req: SendRequest, *, idempotency_key: str) -> SendReceipt:
        """POST sendMessage. idempotency_key reserved for Gateway/outbox (not Bot API)."""
        del idempotency_key
        if not self.bot_token:
            raise TelegramAdapterError("telegram bot token missing")
        payload: dict[str, Any] = {
            "chat_id": req.peer_id,
            "text": req.text,
            "disable_web_page_preview": True,
        }
        if req.reply_markup is not None:
            markup = req.reply_markup
            if isinstance(markup, str):
                try:
                    markup = json.loads(markup)
                except json.JSONDecodeError as exc:
                    raise TelegramAdapterError(
                        f"invalid reply_markup JSON: {exc}"
                    ) from exc
            payload["reply_markup"] = markup
        response = await self._request("sendMessage", json_body=payload)
        if not response.is_success:
            raise TelegramAdapterError(
                f"sendMessage failed: {response.status_code} "
                f"{(response.text or '')[:300]}",
                status_code=response.status_code,
            )
        data = response.json()
        if not data.get("ok"):
            raise TelegramAdapterError(
                f"sendMessage API error: {(data.get('description') or data)!s}"[:300],
                status_code=response.status_code,
            )
        result = data.get("result") or {}
        msg_id = result.get("message_id")
        # Strip nothing from result except ensure we never put token in raw
        safe_raw = {"ok": True, "result": {"message_id": msg_id, "chat": result.get("chat")}}
        return SendReceipt(
            external_message_id=str(msg_id) if msg_id is not None else "",
            raw=safe_raw,
        )

    async def answer_callback(
        self, callback_id: str, text: str | None = None
    ) -> None:
        """POST answerCallbackQuery."""
        if not self.bot_token:
            raise TelegramAdapterError("telegram bot token missing")
        payload: dict[str, Any] = {"callback_query_id": callback_id}
        if text is not None:
            payload["text"] = text
        response = await self._request("answerCallbackQuery", json_body=payload)
        if not response.is_success:
            raise TelegramAdapterError(
                f"answerCallbackQuery failed: {response.status_code} "
                f"{(response.text or '')[:300]}",
                status_code=response.status_code,
            )
        data = response.json()
        if not data.get("ok"):
            raise TelegramAdapterError(
                f"answerCallbackQuery API error: "
                f"{(data.get('description') or data)!s}"[:300],
                status_code=response.status_code,
            )
