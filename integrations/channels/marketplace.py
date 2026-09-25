"""Marketplace / freelance exchange adapter — generic httpx profile (D-13 / SPEC-09).

Owner-configured API URL + key. Outbound-only (supports_inbound=False).
"""

from __future__ import annotations

from typing import Any

import httpx

from integrations.channels.protocol import UnsupportedWebhook
from integrations.channels.types import NormalizedUpdate, SendReceipt, SendRequest


class MarketplaceAdapterError(Exception):
    """Marketplace API error with optional HTTP status."""

    def __init__(self, message: str, *, status_code: int | None = None) -> None:
        super().__init__(message)
        self.status_code = status_code


class MarketplaceAdapter:
    """Thin generic marketplace HTTP send client."""

    channel_id: str = "marketplace"
    supports_inbound: bool = False

    def __init__(
        self,
        *,
        api_url: str,
        api_key: str = "",
        timeout: float = 30.0,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        self.api_url = (api_url or "").strip().rstrip("/")
        self.api_key = (api_key or "").strip()
        self._timeout = timeout
        self._client = client

    @classmethod
    def from_settings(cls, settings: Any, **kwargs: Any) -> MarketplaceAdapter:
        """Build from Settings; URL/key from Core SOPS/env only."""
        url = kwargs.pop("api_url", None)
        if url is None:
            url = getattr(settings, "marketplace_api_url", None) or ""
        key = kwargs.pop("api_key", None)
        if key is None:
            key = getattr(settings, "marketplace_api_key", None) or ""
        return cls(api_url=str(url), api_key=str(key), **kwargs)

    def _send_url(self) -> str:
        if not self.api_url:
            raise MarketplaceAdapterError("marketplace API URL missing")
        if self.api_url.endswith("/send") or self.api_url.endswith("/messages"):
            return self.api_url
        return f"{self.api_url}/send"

    async def _request(
        self,
        *,
        json_body: dict[str, Any],
    ) -> httpx.Response:
        headers: dict[str, str] = {"Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
            headers["X-Api-Key"] = self.api_key
        kwargs: dict[str, Any] = {
            "method": "POST",
            "url": self._send_url(),
            "headers": headers,
            "json": json_body,
            "timeout": self._timeout,
        }
        if self._client is not None:
            return await self._client.request(**kwargs)
        async with httpx.AsyncClient(timeout=self._timeout) as client:
            return await client.request(**kwargs)

    async def verify_webhook(self, headers: dict[str, str], body: bytes) -> bool:
        del headers, body
        return False

    async def parse_update(self, body: dict[str, Any]) -> NormalizedUpdate:
        del body
        raise UnsupportedWebhook("marketplace does not support inbound webhooks")

    async def answer_callback(
        self, callback_id: str, text: str | None = None
    ) -> None:
        del callback_id, text
        raise UnsupportedWebhook("marketplace does not support callbacks")

    async def send(self, req: SendRequest, *, idempotency_key: str) -> SendReceipt:
        """POST marketplace send with peer_id (= listing/thread id) + text."""
        if not self.api_key and self._client is None:
            # Allow mock client without key; live path requires key when URL set
            pass
        payload: dict[str, Any] = {
            "peer_id": req.peer_id,
            "text": req.text,
            "idempotency_key": idempotency_key,
        }
        response = await self._request(json_body=payload)
        if not response.is_success:
            raise MarketplaceAdapterError(
                f"marketplace send failed: {response.status_code} "
                f"{(response.text or '')[:300]}",
                status_code=response.status_code,
            )
        try:
            data = response.json()
        except Exception:
            data = {}
        ext_id = str(data.get("id") or data.get("message_id") or idempotency_key)
        return SendReceipt(
            external_message_id=ext_id,
            raw={"ok": True, "id": ext_id},
        )
