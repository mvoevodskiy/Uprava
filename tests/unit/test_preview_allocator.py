"""Preview port allocator unit tests (CODE-03 / D-18).

Port pool 30000–30199; quota ≈3 concurrent per initiative; TTL sweeper frees ports.
"""

from __future__ import annotations

import time

import pytest

from domain.preview.allocator import (
    LIVE_PORT_MAX,
    LIVE_PORT_MIN,
    MAX_PREVIEWS_PER_INITIATIVE,
    PortAllocator,
    QuotaExceededError,
)


def test_preview_allocator_ttl_expiry_frees_port():
    """TTL expiry frees allocated preview port (CODE-03 / D-18)."""
    alloc = PortAllocator(port_min=LIVE_PORT_MIN, port_max=LIVE_PORT_MIN + 5)
    slot = alloc.allocate(initiative_id="init-a", ttl_sec=0.05)
    assert LIVE_PORT_MIN <= slot.port <= LIVE_PORT_MIN + 5
    assert slot.port in alloc.reserved_ports()

    time.sleep(0.08)
    expired = alloc.sweep(now=time.time())
    assert slot.id in expired
    assert slot.port not in alloc.reserved_ports()


def test_preview_allocator_quota_deny_concurrent_per_initiative():
    """Quota ≈3 concurrent previews per initiative → deny (CODE-03 / D-18)."""
    alloc = PortAllocator(
        port_min=LIVE_PORT_MIN,
        port_max=LIVE_PORT_MAX,
        max_per_initiative=MAX_PREVIEWS_PER_INITIATIVE,
    )
    for _ in range(MAX_PREVIEWS_PER_INITIATIVE):
        alloc.allocate(initiative_id="init-b", ttl_sec=3600)

    with pytest.raises(QuotaExceededError):
        alloc.allocate(initiative_id="init-b", ttl_sec=3600)

    # Other initiative still allowed
    other = alloc.allocate(initiative_id="init-c", ttl_sec=3600)
    assert other.port >= LIVE_PORT_MIN
