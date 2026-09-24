"""Gateway preview.* registration + destroy frees port (CODE-03 / D-09 / D-18)."""

from __future__ import annotations

from domain.preview.allocator import LIVE_PORT_MIN, PortAllocator
from domain.tools import registry as registry_mod
from domain.tools.registry import get_registry, reset_registry_for_tests


def test_preview_tools_registered_not_not_implemented():
    """preview.create/get/destroy live via CODING_EXECUTORS (05-09)."""
    reset_registry_for_tests()
    from domain.tools.executors import coding as coding_mod

    for tool_id in ("preview.create", "preview.get", "preview.destroy"):
        assert tool_id not in registry_mod._NOT_IMPLEMENTED_IDS
        assert tool_id in coding_mod.CODING_EXECUTORS
        get_registry().require(tool_id)


def test_preview_destroy_after_create_frees_port():
    """Destroy after create leaves port free (allocator free count increases)."""
    alloc = PortAllocator(port_min=LIVE_PORT_MIN, port_max=LIVE_PORT_MIN + 2)
    before = alloc.free_count()
    slot = alloc.allocate(initiative_id="init-d", ttl_sec=3600)
    assert alloc.free_count() == before - 1
    alloc.release(slot.id)
    assert alloc.free_count() == before
    assert slot.port not in alloc.reserved_ports()
