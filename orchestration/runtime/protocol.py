"""AgentRuntime Protocol — Tech Spec §17 / RESEARCH Pattern 2."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Protocol
from uuid import UUID


@dataclass(slots=True)
class RunRequest:
    """runtime.start payload (D-33: task_id required — does not auto-create Task)."""

    task_id: UUID
    enable_external_read: bool = False
    actor_id: str = "owner"
    metadata: dict[str, Any] = field(default_factory=dict)


@dataclass(slots=True)
class ResumeInput:
    """runtime.resume — minimal interrupt resume (approval_required path)."""

    value: Any = True


@dataclass(slots=True)
class RunHandle:
    """Immediate start/resume response (D-17 — returned before graph completion)."""

    task_run_id: UUID
    task_id: UUID
    status: str
    message: str | None = None


@dataclass(slots=True)
class RunStatus:
    """runtime.inspect snapshot — TaskRun/runtime state, not Task SoT."""

    task_run_id: UUID
    task_id: UUID
    status: str
    cancelled: bool = False
    error_message: str | None = None
    detail: dict[str, Any] = field(default_factory=dict)


class AgentRuntimeError(Exception):
    """Domain error for runtime tools — mapped to GatewayResult by executors."""

    def __init__(self, code: str, message: str) -> None:
        self.code = code
        self.message = message
        super().__init__(message)


class AgentRuntime(Protocol):
    """In-process LangGraph runtime abstraction (D-07)."""

    async def start_run(self, request: RunRequest) -> RunHandle: ...

    async def resume_run(self, run_id: UUID, input: ResumeInput) -> RunHandle: ...

    async def cancel_run(self, run_id: UUID) -> None: ...

    async def get_status(self, run_id: UUID) -> RunStatus: ...
