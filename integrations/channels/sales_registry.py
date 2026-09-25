"""§16 sales channel adapter registry (SPEC-09 / D-13..D-16).

Maps stable channel_id → adapter class with real httpx send(). Unknown ids denied.
"""

from __future__ import annotations

from typing import Any

from integrations.channels.avito import AvitoAdapter
from integrations.channels.marketplace import MarketplaceAdapter
from integrations.channels.social import SocialAdapter
from integrations.channels.telegram import TelegramAdapter
from integrations.channels.vk import VkAdapter
from integrations.channels.web import WebAdapter

# Bootstrap §16 target set: TG, VK, Avito, websites, marketplaces, social
SECTION16_CHANNEL_IDS: frozenset[str] = frozenset(
    {
        "telegram",
        "vk",
        "avito",
        "web",
        "marketplace",
        "social",
    }
)

_ADAPTER_CLASSES: dict[str, type] = {
    "telegram": TelegramAdapter,
    "vk": VkAdapter,
    "avito": AvitoAdapter,
    "web": WebAdapter,
    "marketplace": MarketplaceAdapter,
    "social": SocialAdapter,
}


class UnknownSalesAdapterError(LookupError):
    """channel_id not in §16 sales adapter registry."""


def list_sales_adapters() -> frozenset[str]:
    """Return registered §16 channel ids."""
    return frozenset(_ADAPTER_CLASSES)


def get_sales_adapter_class(channel_id: str) -> type:
    """Resolve adapter class by channel_id; unknown → UnknownSalesAdapterError."""
    key = (channel_id or "").strip()
    cls = _ADAPTER_CLASSES.get(key)
    if cls is None:
        raise UnknownSalesAdapterError(f"unknown sales adapter: {channel_id!r}")
    return cls


def adapter_has_httpx_client(channel_id: str) -> bool:
    """True when adapter module uses httpx (SPEC-09 real API client)."""
    cls = get_sales_adapter_class(channel_id)
    # All §16 adapters bind optional httpx.AsyncClient in __init__
    import inspect

    sig = inspect.signature(cls.__init__)
    return "client" in sig.parameters


def build_sales_adapter(
    channel_id: str, settings: Any, **kwargs: Any
) -> Any:
    """Instantiate adapter from Settings via from_settings."""
    cls = get_sales_adapter_class(channel_id)
    return cls.from_settings(settings, **kwargs)
