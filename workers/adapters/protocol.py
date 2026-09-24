"""CodingRuntime Protocol — replaceable stub / OpenHands / browser adapters (D-08)."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Protocol


@dataclass(slots=True)
class CodingHandle:
    """Immediate start response from a coding adapter."""

    job_id: str
    status: str
    branch: str | None = None
    mr_iid: int | None = None
    message: str | None = None
    detail: dict[str, Any] = field(default_factory=dict)


@dataclass(slots=True)
class ArtifactRef:
    """Pointer to an artifact stored via Core (D-14) — not worker-local SoT."""

    job_id: str
    key: str
    artifact_id: str | None = None
    size_bytes: int | None = None


class CodingRuntimeError(Exception):
    def __init__(self, code: str, message: str) -> None:
        self.code = code
        self.message = message
        super().__init__(message)


class CodingRuntime(Protocol):
    """Adapter interface behind Worker Controller (start / cancel / collect_artifacts)."""

    async def start(self, job: dict[str, Any]) -> CodingHandle: ...

    async def cancel(self, job_id: str) -> None: ...

    async def collect_artifacts(self, job_id: str) -> list[ArtifactRef]: ...
