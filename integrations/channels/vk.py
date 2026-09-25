"""VK Callback API + messages.send — httpx → api.vk.ru only (D-01, D-19, T-06-09)."""

from __future__ import annotations

import hashlib
import json
import secrets
from typing import Any

import httpx

from integrations.channels.types import NormalizedUpdate, SendReceipt, SendRequest

VK_API_HOST = "api.vk.ru"
VK_API_BASE = f"https://{VK_API_HOST}"
VK_API_VERSION = "5.199"


class VkAdapterError(Exception):
    """VK API error with optional HTTP status."""

    def __init__(self, message: str, *, status_code: int | None = None) -> None:
        super().__init__(message)
        self.status_code = status_code


class VkAdapter:
    """Thin VK community messages client (Callback secret + messages.send)."""

    channel_id: str = "vk"
    supports_inbound: bool = True

    def __init__(
        self,
        *,
        bot_token: str,
        callback_secret: str = "",
        confirmation_code: str = "",
        api_version: str = VK_API_VERSION,
        timeout: float = 30.0,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        self.bot_token = (bot_token or "").strip()
        self.callback_secret = (callback_secret or "").strip()
        self.confirmation_code = (confirmation_code or "").strip()
        self.api_version = api_version or VK_API_VERSION
        self._timeout = timeout
        self._client = client

    @classmethod
    def from_settings(cls, settings: Any, **kwargs: Any) -> VkAdapter:
        """Build from Settings; tokens/secrets from Core SOPS/env only."""
        token = kwargs.pop("bot_token", None)
        if token is None:
            token = getattr(settings, "vk_bot_token", None) or ""
        secret = kwargs.pop("callback_secret", None)
        if secret is None:
            secret = getattr(settings, "vk_callback_secret", None) or ""
        confirmation = kwargs.pop("confirmation_code", None)
        if confirmation is None:
            confirmation = getattr(settings, "vk_confirmation_code", None) or ""
        return cls(
            bot_token=str(token),
            callback_secret=str(secret),
            confirmation_code=str(confirmation),
            **kwargs,
        )

    @staticmethod
    def is_confirmation(body: dict[str, Any]) -> bool:
        """True when Callback API asks for confirmation plain string (Pitfall 2)."""
        return str(body.get("type") or "") == "confirmation"

    def confirmation_response(self) -> str:
        """Plain confirmation code for VK server handshake."""
        return self.confirmation_code

    @staticmethod
    def random_id_from_key(idempotency_key: str) -> int:
        """Derive signed 31-bit random_id from Gateway idempotency key."""
        digest = hashlib.sha256(idempotency_key.encode("utf-8")).digest()
        # VK random_id is int32; keep positive 31-bit to avoid signed overflow quirks
        return int.from_bytes(digest[:4], "big") & 0x7FFFFFFF

    async def _request(
        self,
        method: str,
        *,
        data: dict[str, Any],
    ) -> httpx.Response:
        url = f"{VK_API_BASE}/method/{method}"
        payload = {
            **data,
            "access_token": self.bot_token,
            "v": self.api_version,
        }
        kwargs: dict[str, Any] = {
            "method": "POST",
            "url": url,
            "data": payload,
            "timeout": self._timeout,
        }
        if self._client is not None:
            return await self._client.request(**kwargs)
        async with httpx.AsyncClient(timeout=self._timeout) as client:
            return await client.request(**kwargs)

    async def verify_webhook(self, headers: dict[str, str], body: bytes) -> bool:
        """Verify Callback body secret field (T-06-04). Confirmation always accepted."""
        del headers
        if not self.callback_secret:
            return False
        try:
            payload = json.loads(body.decode("utf-8") or "{}")
        except (json.JSONDecodeError, UnicodeDecodeError):
            return False
        if not isinstance(payload, dict):
            return False
        if self.is_confirmation(payload):
            # Confirmation handshake: secret may be absent; route returns plain code
            return True
        secret = payload.get("secret")
        if not isinstance(secret, str) or not secret:
            return False
        return secrets.compare_digest(secret, self.callback_secret)

    async def parse_update(self, body: dict[str, Any]) -> NormalizedUpdate:
        """Normalize VK Callback event → NormalizedUpdate."""
        event_type = str(body.get("type") or "")
        if event_type == "confirmation":
            return NormalizedUpdate(
                channel=self.channel_id,
                peer_id="",
                kind="other",
                raw=body,
            )
        obj = body.get("object") or {}
        if not isinstance(obj, dict):
            obj = {}
        # message_new / message_event shapes
        message = obj.get("message") if isinstance(obj.get("message"), dict) else obj
        if event_type == "message_event":
            peer = obj.get("peer_id")
            event_id = obj.get("event_id")
            payload = obj.get("payload")
            if isinstance(payload, str):
                callback_data: str | None = payload
            elif payload is not None:
                callback_data = json.dumps(payload)
            else:
                callback_data = None
            return NormalizedUpdate(
                channel=self.channel_id,
                peer_id=str(peer) if peer is not None else "",
                kind="callback",
                text=callback_data,
                callback_id=str(event_id) if event_id is not None else None,
                callback_data=callback_data,
                raw=body,
            )
        peer = message.get("peer_id") or message.get("from_id")
        text = message.get("text")
        kind: Any = "message"
        if isinstance(text, str) and text.startswith("/start"):
            kind = "start"
        elif event_type not in {"message_new", "message_reply"}:
            kind = "other"
        return NormalizedUpdate(
            channel=self.channel_id,
            peer_id=str(peer) if peer is not None else "",
            kind=kind,
            text=text if isinstance(text, str) else None,
            raw=body,
        )

    async def send(self, req: SendRequest, *, idempotency_key: str) -> SendReceipt:
        """POST messages.send with random_id derived from idempotency_key."""
        if not self.bot_token:
            raise VkAdapterError("vk bot token missing")
        try:
            peer_id = int(req.peer_id)
        except (TypeError, ValueError) as exc:
            raise VkAdapterError(f"invalid peer_id: {req.peer_id!r}") from exc
        data: dict[str, Any] = {
            "peer_id": peer_id,
            "message": req.text,
            "random_id": self.random_id_from_key(idempotency_key),
        }
        if req.reply_markup is not None:
            keyboard = req.reply_markup
            if isinstance(keyboard, dict):
                keyboard = json.dumps(keyboard, ensure_ascii=False)
            data["keyboard"] = keyboard
        response = await self._request("messages.send", data=data)
        if not response.is_success:
            raise VkAdapterError(
                f"messages.send failed: {response.status_code} "
                f"{(response.text or '')[:300]}",
                status_code=response.status_code,
            )
        payload = response.json()
        if isinstance(payload, dict) and payload.get("error"):
            err = payload["error"]
            raise VkAdapterError(
                f"messages.send API error: {err}",
                status_code=response.status_code,
            )
        # response may be int message_id or {"response": id}
        msg_id: Any
        if isinstance(payload, dict):
            msg_id = payload.get("response")
        else:
            msg_id = payload
        return SendReceipt(
            external_message_id=str(msg_id) if msg_id is not None else "",
            raw={"response": msg_id},
        )

    async def answer_callback(
        self, callback_id: str, text: str | None = None
    ) -> None:
        """Answer VK message_event via messages.sendMessageEventAnswer when possible.

        If callback_id is empty, no-op (VK button payloads may not need an answer).
        """
        if not callback_id:
            return
        if not self.bot_token:
            raise VkAdapterError("vk bot token missing")
        # messages.sendMessageEventAnswer needs event_id + user_id + peer_id;
        # callers that only have opaque event_id cannot fully answer — no-op with
        # best-effort when callback_id looks like a simple event_id string.
        # Full answer (user_id/peer_id) is Gateway/domain responsibility when needed.
        del text
        return
