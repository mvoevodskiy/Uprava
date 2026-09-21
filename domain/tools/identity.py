"""Gateway subject resolution — Owner Bearer now; Agent in 04-05 (D-16)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

from fastapi import HTTPException, Security, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from apps.api.settings import Settings, get_settings

_bearer = HTTPBearer(auto_error=False)

SubjectType = Literal["owner", "agent"]


@dataclass(frozen=True, slots=True)
class GatewaySubject:
    """Authenticated Gateway principal (never from request body — T-04-01)."""

    type: SubjectType
    id: str


async def resolve_gateway_subject(
    credentials: HTTPAuthorizationCredentials | None = Security(_bearer),
    settings: Settings | None = None,
) -> GatewaySubject:
    """Resolve Owner Bearer → subject{type=owner,id=owner}; else 401.

    Agent hash lookup is intentionally deferred to plan 04-05 (D-16 TODO hook).
    """
    if settings is None:
        settings = get_settings()

    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Bearer token required")

    token = credentials.credentials
    if token == settings.owner_api_token:
        return GatewaySubject(type="owner", id="owner")

    # TODO(04-05): SHA-256(token) lookup in core.agent_credentials (active) →
    # GatewaySubject(type="agent", id=str(agent_id)). Until then reject non-owner.
    raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid token")
