"""ChannelAdapter Protocol — thin messenger I/O (D-01 / RESEARCH Pattern 1).

Phase 7 §16 (D-13/D-16): outbound-only adapters may set supports_inbound=False
and raise UnsupportedWebhook for webhook methods (Pitfall 6).
"""

from __future__ import annotations

from typing import Any, Protocol

from integrations.channels.types import NormalizedUpdate, SendReceipt, SendRequest


class UnsupportedWebhook(Exception):
    """Adapter does not accept inbound webhooks (outbound-only §16 channels)."""


class ChannelAdapter(Protocol):
    """Shared typing.Protocol for Telegram/VK/§16 httpx adapters.

    Adapters know only HTTP shapes; domain owns allowlist, callbacks, wizard.
    """

    channel_id: str  # "telegram" | "vk" | "avito" | "web" | "marketplace" | "social"
    supports_inbound: bool

    async def verify_webhook(self, headers: dict[str, str], body: bytes) -> bool: ...

    async def parse_update(self, body: dict[str, Any]) -> NormalizedUpdate: ...

    async def send(self, req: SendRequest, *, idempotency_key: str) -> SendReceipt: ...

    async def answer_callback(
        self, callback_id: str, text: str | None = None
    ) -> None: ...
