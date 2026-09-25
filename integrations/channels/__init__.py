"""Messenger + §16 sales channel adapters — Trusted Core only (D-01 / D-13)."""

from integrations.channels.avito import AvitoAdapter
from integrations.channels.marketplace import MarketplaceAdapter
from integrations.channels.protocol import ChannelAdapter, UnsupportedWebhook
from integrations.channels.sales_registry import (
    SECTION16_CHANNEL_IDS,
    UnknownSalesAdapterError,
    get_sales_adapter_class,
    list_sales_adapters,
)
from integrations.channels.social import SocialAdapter
from integrations.channels.telegram import TelegramAdapter
from integrations.channels.types import NormalizedUpdate, SendReceipt, SendRequest
from integrations.channels.vk import VkAdapter
from integrations.channels.web import WebAdapter

__all__ = [
    "AvitoAdapter",
    "ChannelAdapter",
    "MarketplaceAdapter",
    "NormalizedUpdate",
    "SECTION16_CHANNEL_IDS",
    "SendReceipt",
    "SendRequest",
    "SocialAdapter",
    "TelegramAdapter",
    "UnknownSalesAdapterError",
    "UnsupportedWebhook",
    "VkAdapter",
    "WebAdapter",
    "get_sales_adapter_class",
    "list_sales_adapters",
]
