"""Shared pytest fixtures for Управа tests.

OPA mock helpers use httpx.MockTransport. Documented paths (Phase 2):
- Decision API: POST /v1/data/uprava/authz/decision
- Data API:     PUT  /v1/data/uprava/approval_matrix
"""

from __future__ import annotations

import uuid
from typing import Any, Callable, Literal

import httpx
import pytest

from apps.api.settings import get_settings
from storage.db.session import dispose_engine

OPA_DECISION_PATH = "/v1/data/uprava/authz/decision"
OPA_MATRIX_PATH = "/v1/data/uprava/approval_matrix"

OpaMockMode = Literal["allow", "approval_required", "deny", "http_500", "no_result"]


async def gateway_execute(
    client: httpx.AsyncClient,
    tool_id: str,
    payload: dict[str, Any],
    *,
    headers: dict[str, str],
    idempotency_key: str | None = None,
) -> httpx.Response:
    """POST /v1/gateway/execute with auto UUID idempotency_key when omitted.

    Thin harness for Phase 4 plans; full Gateway behavior lands in 04-03+.
    """
    key = idempotency_key if idempotency_key is not None else str(uuid.uuid4())
    body = {
        "tool_id": tool_id,
        "payload": payload,
        "idempotency_key": key,
    }
    return await client.post("/v1/gateway/execute", json=body, headers=headers)


def agent_auth_headers(token: str = "dev-agent-token") -> dict[str, str]:
    """Factory placeholder for Agent Bearer headers (filled in plan 04-05)."""
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def agent_auth_headers_fixture() -> Callable[[str], dict[str, str]]:
    """Fixture hook: call agent_auth_headers_fixture(token=...) → Agent Bearer headers."""

    def _factory(token: str = "dev-agent-token") -> dict[str, str]:
        return agent_auth_headers(token)

    return _factory


def build_opa_mock_handler(
    mode: OpaMockMode = "allow",
    *,
    constraints: dict[str, Any] | None = None,
) -> Callable[[httpx.Request], httpx.Response]:
    """Return a MockTransport handler for OPA Decision / Data API paths.

    Modes for POST {OPA_DECISION_PATH}:
      - allow: result.allow=true
      - approval_required: result.allow=true, approval_required=true (Rego §43 mapping)
      - deny: result.allow=false
      - http_500: 500 (fail-closed → opa_unavailable)
      - no_result: 200 body without `result` (→ opa_undefined / deny)
    PUT {OPA_MATRIX_PATH} always returns 204 when path matches.
    """

    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path == OPA_MATRIX_PATH and request.method == "PUT":
            return httpx.Response(204)

        if path == OPA_DECISION_PATH and request.method == "POST":
            if mode == "http_500":
                return httpx.Response(500, json={"message": "opa internal error"})
            if mode == "no_result":
                return httpx.Response(200, json={})
            if mode == "allow":
                result = {
                    "allow": True,
                    "approval_required": False,
                    "constraints": constraints or {},
                }
            elif mode == "approval_required":
                result = {
                    "allow": True,
                    "approval_required": True,
                    "constraints": constraints or {},
                }
            else:  # deny
                result = {
                    "allow": False,
                    "approval_required": False,
                    "constraints": constraints or {},
                }
            return httpx.Response(200, json={"result": result})

        return httpx.Response(404, json={"message": f"unexpected path {path}"})

    return handler


@pytest.fixture
def opa_mock_transport():
    """Factory fixture: opa_mock_transport(mode=...) → httpx.MockTransport.

    Example:
        transport = opa_mock_transport("allow")
        async with httpx.AsyncClient(transport=transport, base_url="http://opa") as client:
            ...
    """

    def _factory(
        mode: OpaMockMode = "allow",
        *,
        constraints: dict[str, Any] | None = None,
    ) -> httpx.MockTransport:
        return httpx.MockTransport(build_opa_mock_handler(mode, constraints=constraints))

    return _factory


@pytest.fixture(autouse=True)
async def _fresh_db_engine():
    get_settings.cache_clear()
    await dispose_engine()
    yield
    await dispose_engine()
