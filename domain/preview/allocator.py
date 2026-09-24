"""In-memory preview port allocator (CODE-03 / D-16 / D-18).

Mirrors orch/src/ports.ts + preview TTL sweeper semantics for Core/unit tests.
Production staging sidecar is Node orch; Gateway calls orch HTTP and persists
rows in core.previews (Postgres SoT — not SQLite).
"""

from __future__ import annotations

import time
import uuid
from dataclasses import dataclass, field


LIVE_PORT_MIN = 30000
LIVE_PORT_MAX = 30199
MAX_PREVIEWS_PER_INITIATIVE = 3
DEFAULT_TTL_SEC = 24 * 3600


class QuotaExceededError(Exception):
    """Too many concurrent previews for an initiative (D-18)."""


@dataclass(slots=True)
class PreviewSlot:
    id: str
    initiative_id: str
    port: int
    expires_at: float  # unix epoch seconds
    status: str = "active"


@dataclass
class PortAllocator:
    """Serial port pool with per-initiative quota and TTL sweep."""

    port_min: int = LIVE_PORT_MIN
    port_max: int = LIVE_PORT_MAX
    max_per_initiative: int = MAX_PREVIEWS_PER_INITIATIVE
    _reserved: set[int] = field(default_factory=set)
    _slots: dict[str, PreviewSlot] = field(default_factory=dict)

    def reserved_ports(self) -> set[int]:
        return set(self._reserved)

    def free_count(self) -> int:
        return (self.port_max - self.port_min + 1) - len(self._reserved)

    def active_for(self, initiative_id: str) -> list[PreviewSlot]:
        return [
            s
            for s in self._slots.values()
            if s.initiative_id == initiative_id and s.status == "active"
        ]

    def check_quotas(self, initiative_id: str) -> None:
        n = len(self.active_for(initiative_id))
        if n >= self.max_per_initiative:
            raise QuotaExceededError(
                f"Лимит инициативы: {n}/{self.max_per_initiative} concurrent previews"
            )

    def allocate(
        self,
        *,
        initiative_id: str,
        ttl_sec: float = DEFAULT_TTL_SEC,
        now: float | None = None,
        skip_port_probe: bool = True,
    ) -> PreviewSlot:
        """Reserve one port. skip_port_probe=True for unit tests / CI."""
        del skip_port_probe  # reserved for orch HTTP parity
        ts = time.time() if now is None else now
        self.check_quotas(initiative_id)
        for port in range(self.port_min, self.port_max + 1):
            if port in self._reserved:
                continue
            self._reserved.add(port)
            slot = PreviewSlot(
                id=str(uuid.uuid4()),
                initiative_id=initiative_id,
                port=port,
                expires_at=ts + float(ttl_sec),
                status="active",
            )
            self._slots[slot.id] = slot
            return slot
        raise RuntimeError(
            f"No free preview port in {self.port_min}-{self.port_max}"
        )

    def release(self, preview_id: str) -> PreviewSlot | None:
        slot = self._slots.get(preview_id)
        if slot is None:
            return None
        self._reserved.discard(slot.port)
        slot.status = "released"
        return slot

    def get(self, preview_id: str) -> PreviewSlot | None:
        return self._slots.get(preview_id)

    def list_active(self) -> list[PreviewSlot]:
        return [s for s in self._slots.values() if s.status == "active"]

    def sweep(self, *, now: float | None = None) -> list[str]:
        """Mark expired slots released and free ports. Returns expired ids."""
        ts = time.time() if now is None else now
        expired: list[str] = []
        for slot in list(self._slots.values()):
            if slot.status != "active":
                continue
            if slot.expires_at <= ts:
                self._reserved.discard(slot.port)
                slot.status = "expired"
                expired.append(slot.id)
        return expired
