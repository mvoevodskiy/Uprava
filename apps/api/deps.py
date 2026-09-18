"""FastAPI dependencies for M1 governance (overridable in tests)."""

from __future__ import annotations

from fastapi import Depends

from apps.api.settings import Settings, get_settings
from governance.policy_client import OpaClient
from governance.policy_service import PolicyService


def get_policy_service(settings: Settings = Depends(get_settings)) -> PolicyService:
    """PolicyService using Settings.opa_url (never request-body URL — T-02-05)."""
    return PolicyService(settings=settings)


def get_opa_client(settings: Settings = Depends(get_settings)) -> OpaClient:
    """OpaClient for matrix Data API sync after promote/revoke."""
    return OpaClient(settings=settings)
