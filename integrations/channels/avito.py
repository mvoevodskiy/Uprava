"""Avito Messenger API adapter — httpx → api.avito.ru (D-13 / SPEC-09 / A5).

Outbound-only in v1 (supports_inbound=False). CI uses MockTransport (api.avito.ru).
"""

from __future__ import annotations

from typing import Any

import httpx

from integrations.channels.protocol import UnsupportedWebhook
from integrations.channels.types import NormalizedUpdate, SendReceipt, SendRequest

AVITO_API_HOST = "api.avito.ru"
AVITO_API_BASE = f"https://{AVITO_API_HOST}"


class AvitoAdapterError(Exception):
    """Avito API error with optional HTTP status."""

    def __init__(self, message: str, *, status_code: int | None = None) -> None:
        super().__init__(message)
        self.status_code = status_code


class AvitoAdapter:
    """Thin Avito Messenger send client (Bearer access token)."""

    channel_id: str = "avito"
    supports_inbound: bool = False

    def __init__(
        self,
        *,
        access_token: str,
        user_id: str = "",
        timeout: float = 30.0,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        self.access_token = (access_token or "").strip()
        self.user_id = (user_id or "").strip()
        self._timeout = timeout
        self._client = client

    @classmethod
    def from_settings(cls, settings: Any, **kwargs: Any) -> AvitoAdapter:
        """Build from Settings; tokens from Core SOPS/env only."""
        token = kwargs.pop("access_token", None)
        if token is None:
            token = getattr(settings, "avito_access_token", None) or ""
        user_id = kwargs.pop("user_id", None)
        if user_id is None:
            user_id = getattr(settings, "avito_user_id", None) or ""
        return cls(access_token=str(token), user_id=str(user_id), **kwargs)

    async def _request(
        self,
        method: str,
        url: str,
        *,
        json_body: dict[str, Any] | None = None,
    ) -> httpx.Response:
        headers = {
            "Authorization": f"Bearer {self.access_token}",
            "Content-Type": "application/json",
        }
        kwargs: dict[str, Any] = {
            "method": method,
            "url": url,
            "headers": headers,
            "timeout": self._timeout,
        }
        if json_body is not None:
            kwargs["json"] = json_body
        if self._client is not None:
            return await self._client.request(**kwargs)
        async with httpx.AsyncClient(timeout=self._timeout) as client:
            return await client.request(**kwargs)

    async def verify_webhook(self, headers: dict[str, str], body: bytes) -> bool:
        del headers, body
        return False

    async def parse_update(self, body: dict[str, Any]) -> NormalizedUpdate:
        del body
        raise UnsupportedWebhook("avito does not support inbound webhooks in v1")

    async def answer_callback(
        self, callback_id: str, text: str | None = None
    ) -> None:
        del callback_id, text
        raise UnsupportedWebhook("avito does not support callbacks in v1")

    async def send(self, req: SendRequest, *, idempotency_key: str) -> SendReceipt:
        """POST Messenger message to chat_id (= peer_id)."""
        if not self.access_token:
            raise AvitoAdapterError("avito access token missing")
        user = self.user_id or "me"
        chat_id = req.peer_id
        url = (
            f"{AVITO_API_BASE}/messenger/v2/accounts/{user}/chats/{chat_id}/messages/"
        )
        payload: dict[str, Any] = {
            "message": {"text": req.text},
            "idempotency_key": idempotency_key,
        }
        response = await self._request("POST", url, json_body=payload)
        if not response.is_success:
            raise AvitoAdapterError(
                f"avito send failed: {response.status_code} "
                f"{(response.text or '')[:300]}",
                status_code=response.status_code,
            )
        try:
            data = response.json()
        except Exception:
            data = {}
        ext_id = (
            data.get("id")
            or data.get("message_id")
            or (data.get("result") or {}).get("id")
            or ""
        )
        return SendReceipt(
            external_message_id=str(ext_id),
            raw={"ok": True, "id": str(ext_id)},
        )
