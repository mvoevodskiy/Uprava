"""Gateway subject resolution — Owner Bearer first, else Agent hash (D-16).

Resolve order (deterministic):
1. Exact match against Settings.owner_api_token → subject.type=owner
2. Else SHA-256(token) lookup in core.agent_credentials where status=active
   → subject.type=agent, id=str(agent_id) (D-14 FK)
3. Else 401

Revoked credentials never authenticate. Never trust body-supplied subject.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

from fastapi import Depends, HTTPException, Security, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.settings import Settings, get_settings
from domain.tools.executors.agent_credentials import hash_agent_token
from storage.db.models import AgentCredential
from storage.db.session import get_session

_bearer = HTTPBearer(auto_error=False)

SubjectType = Literal["owner", "agent"]


@dataclass(frozen=True, slots=True)
class GatewaySubject:
    """Authenticated Gateway principal (never from request body — T-04-01)."""

    type: SubjectType
    id: str


async def resolve_gateway_subject(
    credentials: HTTPAuthorizationCredentials | None = Security(_bearer),
    settings: Settings = Depends(get_settings),
    session: AsyncSession = Depends(get_session),
) -> GatewaySubject:
    """Resolve Bearer → Owner or Agent subject (D-16)."""
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Bearer token required")

    token = credentials.credentials
    # 1) Owner exact match first
    if token == settings.owner_api_token:
        return GatewaySubject(type="owner", id="owner")

    # 2) Agent active hash lookup (D-13/D-14)
    token_hash = hash_agent_token(token)
    result = await session.execute(
        select(AgentCredential).where(
            AgentCredential.token_hash == token_hash,
            AgentCredential.status == "active",
        )
    )
    row = result.scalar_one_or_none()
    if row is not None:
        return GatewaySubject(type="agent", id=str(row.agent_id))

    raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid token")
