"""PolicyClient decision parsing / default-deny (D-03).

Threat: T-02-01 / T-default-deny — missing `result` or empty body must never allow.
"""

from __future__ import annotations

import httpx
import pytest

from governance.policy_client import Decision, OpaClient
from tests.conftest import OPA_DECISION_PATH, build_opa_mock_handler


@pytest.mark.asyncio
async def test_parse_allow_decision(opa_mock_transport):
    """D-03: OPA body with result.allow=true → Decision(allow=True, …)."""
    transport = opa_mock_transport("allow", constraints={"limit": 10})
    async with httpx.AsyncClient(transport=transport, base_url="http://opa") as http:
        client = OpaClient(opa_url="http://opa", http_client=http)
        decision = await client.decide({"actor": {"id": "owner"}, "action": {"tool": "pricing_test"}})

    assert isinstance(decision, Decision)
    assert decision.allow is True
    assert decision.approval_required is False
    assert decision.constraints == {"limit": 10}
    assert decision.error is None


@pytest.mark.asyncio
async def test_missing_result_is_deny(opa_mock_transport):
    """D-03 / default-deny: missing or undefined `result` → deny with error=opa_undefined."""
    transport = opa_mock_transport("no_result")
    async with httpx.AsyncClient(transport=transport, base_url="http://opa") as http:
        client = OpaClient(opa_url="http://opa", http_client=http)
        decision = await client.decide({"action": {"tool": "pricing_test"}})

    assert decision.allow is False
    assert decision.approval_required is False
    assert decision.error == "opa_undefined"


@pytest.mark.asyncio
async def test_empty_body_never_allow():
    """D-03 / T-02-01: empty HTTP body must never be treated as allow (fail-open regression)."""

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == OPA_DECISION_PATH and request.method == "POST":
            return httpx.Response(200, content=b"")
        return httpx.Response(404)

    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport, base_url="http://opa") as http:
        client = OpaClient(opa_url="http://opa", http_client=http)
        decision = await client.decide({"action": {"tool": "pricing_test"}})

    assert decision.allow is False
    assert decision.error in {"opa_undefined", "opa_unavailable"}


@pytest.mark.asyncio
async def test_sync_matrix_success(opa_mock_transport):
    """Data API PUT returns success; sync_matrix does not raise."""
    transport = opa_mock_transport("allow")
    async with httpx.AsyncClient(transport=transport, base_url="http://opa") as http:
        client = OpaClient(opa_url="http://opa", http_client=http)
        await client.sync_matrix({"pricing_test": {"enabled": True}})


@pytest.mark.asyncio
async def test_sync_matrix_5xx_raises(opa_mock_transport):
    """sync_matrix must not fail-open — surface error status to caller for audit."""

    def handler(request: httpx.Request) -> httpx.Response:
        from tests.conftest import OPA_MATRIX_PATH

        if request.url.path == OPA_MATRIX_PATH and request.method == "PUT":
            return httpx.Response(500, json={"message": "opa internal error"})
        return build_opa_mock_handler("allow")(request)

    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport, base_url="http://opa") as http:
        client = OpaClient(opa_url="http://opa", http_client=http)
        with pytest.raises(httpx.HTTPError):
            await client.sync_matrix({"pricing_test": {"enabled": True}})
