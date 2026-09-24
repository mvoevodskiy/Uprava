"""ChannelAdapter Protocol — thin messenger I/O (D-01 / RESEARCH Pattern 1)."""

from __future__ import annotations

from typing import Any, Protocol

from integrations.channels.types import NormalizedUpdate, SendReceipt, SendRequest


class ChannelAdapter(Protocol):
    """Shared typing.Protocol for Telegram/VK httpx adapters.

    Adapters know only HTTP shapes; domain owns allowlist, callbacks, wizard.
    """

    channel_id: str  # "telegram" | "vk"

    async def verify_webhook(self, headers: dict[str, str], body: bytes) -> bool: ...

    async def parse_update(self, body: dict[str, Any]) -> NormalizedUpdate: ...

    async def send(self, req: SendRequest, *, idempotency_key: str) -> SendReceipt: ...

    async def answer_callback(
        self, callback_id: str, text: str | None = None
    ) -> None: ...
