"""In-memory job leases + orphan sweeper (D-37).

Heartbeat interval default 30s; orphan after ~3 missed (~90s).
WC never writes Core Task SoT status — local runtime state only.
"""

from __future__ import annotations

import os
import time
from dataclasses import dataclass, field


def heartbeat_sec() -> float:
    return float(os.environ.get("WC_HEARTBEAT_SEC", "30"))


def orphan_missed() -> int:
    return int(os.environ.get("WC_ORPHAN_MISSED", "3"))


def orphan_after_sec() -> float:
    return heartbeat_sec() * orphan_missed()


@dataclass(slots=True)
class Lease:
    job_id: str
    last_heartbeat_mono: float = field(default_factory=time.monotonic)
    status: str = "RUNNING"

    def touch(self) -> None:
        self.last_heartbeat_mono = time.monotonic()

    def is_orphan(self, *, now: float | None = None) -> bool:
        if self.status not in {"RUNNING", "QUEUED"}:
            return False
        t = now if now is not None else time.monotonic()
        return (t - self.last_heartbeat_mono) > orphan_after_sec()
