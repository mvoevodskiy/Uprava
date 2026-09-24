"""Channel adapter DTOs — normalized updates and send receipts (D-01)."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Literal

UpdateKind = Literal["message", "callback", "start", "other"]


@dataclass(slots=True)
class NormalizedUpdate:
    """Platform-agnostic inbound update after parse_update."""

    channel: str
    peer_id: str
    kind: UpdateKind
    text: str | None = None
    callback_id: str | None = None
    callback_data: str | None = None
    raw: dict[str, Any] = field(default_factory=dict)


@dataclass(slots=True)
class SendRequest:
    """Outbound message request (Gateway executor → adapter)."""

    peer_id: str
    text: str
    reply_markup: dict[str, Any] | str | None = None


@dataclass(slots=True)
class SendReceipt:
    """Result of a successful send — never include bot tokens in raw."""

    external_message_id: str
    raw: dict[str, Any] = field(default_factory=dict)
