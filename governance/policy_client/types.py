"""OPA Decision API result types (Tech Spec §43 / D-03 fail-closed)."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any


@dataclass(frozen=True, slots=True)
class Decision:
    """Structured PEP decision — never raise through to allow on OPA failure."""

    allow: bool
    approval_required: bool
    constraints: dict[str, Any] = field(default_factory=dict)
    error: str | None = None  # opa_unavailable | opa_undefined | hard_kill | None


def deny(*, error: str, constraints: dict[str, Any] | None = None) -> Decision:
    return Decision(
        allow=False,
        approval_required=False,
        constraints=constraints or {},
        error=error,
    )
