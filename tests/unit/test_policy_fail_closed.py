"""OPA transport fail-closed (D-03).

Threat: T-fail-open — connect timeout / 5xx / HTTPError → deny, never allow.
"""

from __future__ import annotations

import httpx
import pytest

from governance.policy_client import OpaClient
from tests.conftest import OPA_DECISION_PATH


@pytest.mark.asyncio
async def test_connect_timeout_denies_with_opa_unavailable():
    """D-03: httpx.ConnectTimeout / ReadTimeout → deny with error=opa_unavailable."""

    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectTimeout("connect timed out", request=request)

    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport, base_url="http://opa") as http:
        client = OpaClient(opa_url="http://opa", http_client=http)
        decision = await client.decide({"action": {"tool": "pricing_test"}})

    assert decision.allow is False
    assert decision.approval_required is False
    assert decision.error == "opa_unavailable"


@pytest.mark.asyncio
async def test_http_5xx_denies_with_opa_unavailable(opa_mock_transport):
    """D-03: OPA returns 5xx → deny with error=opa_unavailable (no fail-open)."""
    transport = opa_mock_transport("http_500")
    async with httpx.AsyncClient(transport=transport, base_url="http://opa") as http:
        client = OpaClient(opa_url="http://opa", http_client=http)
        decision = await client.decide({"action": {"tool": "pricing_test"}})

    assert decision.allow is False
    assert decision.error == "opa_unavailable"


@pytest.mark.asyncio
async def test_http_error_denies_with_opa_unavailable():
    """D-03: httpx.HTTPError (and subclasses) → deny with error=opa_unavailable."""

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == OPA_DECISION_PATH:
            raise httpx.RemoteProtocolError("connection reset", request=request)
        return httpx.Response(404)

    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport, base_url="http://opa") as http:
        client = OpaClient(opa_url="http://opa", http_client=http)
        decision = await client.decide({"action": {"tool": "pricing_test"}})

    assert decision.allow is False
    assert decision.error == "opa_unavailable"
    assert decision.allow is not True
