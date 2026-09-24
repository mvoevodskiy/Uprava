"""Messenger channel adapters (Telegram + VK) — Trusted Core only (D-01)."""

from integrations.channels.protocol import ChannelAdapter
from integrations.channels.types import NormalizedUpdate, SendReceipt, SendRequest

__all__ = [
    "ChannelAdapter",
    "NormalizedUpdate",
    "SendReceipt",
    "SendRequest",
]
