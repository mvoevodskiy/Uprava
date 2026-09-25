"""Website publish adapter — httpx + Owner publish template (D-15 / SPEC-09).

Owner-configured URL + API key via Settings / SecretReference URI map.
Outbound-only (supports_inbound=False).
"""

from __future__ import annotations

from typing import Any

import httpx

from integrations.channels.protocol import UnsupportedWebhook
from integrations.channels.types import NormalizedUpdate, SendReceipt, SendRequest


class WebAdapterError(Exception):
    """Website publish API error with optional HTTP status."""

    def __init__(self, message: str, *, status_code: int | None = None) -> None:
        super().__init__(message)
        self.status_code = status_code


class WebAdapter:
    """Thin httpx publish client — POST to Owner-configured template URL."""

    channel_id: str = "web"
    supports_inbound: bool = False

    def __init__(
        self,
        *,
        publish_url: str,
        api_key: str = "",
        timeout: float = 30.0,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        self.publish_url = (publish_url or "").strip()
        self.api_key = (api_key or "").strip()
        self._timeout = timeout
        self._client = client

    @classmethod
    def from_settings(cls, settings: Any, **kwargs: Any) -> WebAdapter:
        """Build from Settings; URL/key from Core SOPS/env only."""
        url = kwargs.pop("publish_url", None)
        if url is None:
            url = getattr(settings, "web_publish_url", None) or ""
        key = kwargs.pop("api_key", None)
        if key is None:
            key = getattr(settings, "web_publish_api_key", None) or ""
        return cls(publish_url=str(url), api_key=str(key), **kwargs)

    async def _request(
        self,
        *,
        json_body: dict[str, Any],
    ) -> httpx.Response:
        if not self.publish_url:
            raise WebAdapterError("web publish URL missing")
        headers: dict[str, str] = {"Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
            headers["X-Api-Key"] = self.api_key
        kwargs: dict[str, Any] = {
            "method": "POST",
            "url": self.publish_url,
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
        raise UnsupportedWebhook("web does not support inbound webhooks")

    async def answer_callback(
        self, callback_id: str, text: str | None = None
    ) -> None:
        del callback_id, text
        raise UnsupportedWebhook("web does not support callbacks")

    async def send(self, req: SendRequest, *, idempotency_key: str) -> SendReceipt:
        """POST publish template with text + peer_id (page/slug)."""
        payload: dict[str, Any] = {
            "peer_id": req.peer_id,
            "text": req.text,
            "idempotency_key": idempotency_key,
        }
        if req.reply_markup is not None:
            payload["meta"] = req.reply_markup
        response = await self._request(json_body=payload)
        if not response.is_success:
            raise WebAdapterError(
                f"web publish failed: {response.status_code} "
                f"{(response.text or '')[:300]}",
                status_code=response.status_code,
            )
        try:
            data = response.json()
        except Exception:
            data = {}
        ext_id = str(data.get("id") or data.get("external_id") or idempotency_key)
        return SendReceipt(
            external_message_id=ext_id,
            raw={"ok": True, "id": ext_id},
        )

    async def publish(self, req: SendRequest, *, idempotency_key: str) -> SendReceipt:
        """Alias for Gateway tool web.publish (D-14 / D-15)."""
        return await self.send(req, idempotency_key=idempotency_key)
