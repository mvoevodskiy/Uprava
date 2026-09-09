from fastapi import Depends, HTTPException, Security, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from apps.api.settings import Settings, get_settings

_bearer = HTTPBearer(auto_error=False)


async def require_owner(
    credentials: HTTPAuthorizationCredentials | None = Security(_bearer),
    settings: Settings = Depends(get_settings),
) -> str:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Bearer token required")
    if credentials.credentials != settings.owner_api_token:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid token")
    return "owner"
