"""Sales adapters registry (SPEC-09 / D-13..D-16).

§16 channel adapters registered for commercial outbound (TG/VK/Avito/web/…).
"""

from __future__ import annotations

import pytest

from domain.tools.registry import get_registry, reset_registry_for_tests
from integrations.channels.sales_registry import (
    SECTION16_CHANNEL_IDS,
    UnknownSalesAdapterError,
    adapter_has_httpx_client,
    get_sales_adapter_class,
    list_sales_adapters,
)


def test_sales_adapters_registry_lists_section16():
    """Registry exposes §16 sales adapters with httpx clients (SPEC-09)."""
    registered = list_sales_adapters()
    assert registered == SECTION16_CHANNEL_IDS
    for channel_id in (
        "telegram",
        "vk",
        "avito",
        "web",
        "marketplace",
        "social",
    ):
        assert channel_id in registered
        cls = get_sales_adapter_class(channel_id)
        assert hasattr(cls, "from_settings")
        assert hasattr(cls, "send")
        assert adapter_has_httpx_client(channel_id) is True
        assert getattr(cls, "channel_id", None) == channel_id

    reset_registry_for_tests()
    reg = get_registry()
    for tool_id in (
        "avito.send",
        "web.publish",
        "marketplace.send",
        "social.send",
        "telegram.send",
        "vk.send",
    ):
        assert tool_id in reg
        spec = reg.require(tool_id)
        assert spec.tool_id == tool_id
        assert spec.is_write is True
        assert spec.enabled is True


def test_sales_adapters_registry_unknown_denied():
    """Unknown adapter id is rejected (SPEC-09)."""
    with pytest.raises(UnknownSalesAdapterError):
        get_sales_adapter_class("not-a-channel")
    with pytest.raises(UnknownSalesAdapterError):
        get_sales_adapter_class("")
    with pytest.raises(UnknownSalesAdapterError):
        get_sales_adapter_class("facebook")
