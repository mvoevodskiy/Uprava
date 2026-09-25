"""Shared pytest fixtures for Управа tests.

OPA mock helpers use httpx.MockTransport. Documented paths (Phase 2):
- Decision API: POST /v1/data/uprava/authz/decision
- Data API:     PUT  /v1/data/uprava/approval_matrix

Phase 7 (M7): T-Bank Acquiring + Avito MockTransport fixtures for CI.
Live payment UAT: UPRAVA_PAYMENTS_SMOKE=1 + @pytest.mark.lan (analog UPRAVA_MESSENGER_SMOKE).
"""

from __future__ import annotations

import hashlib
import json
import os
import uuid
from dataclasses import dataclass, field
from typing import Any, Callable, Literal

import httpx
import pytest

from apps.api.settings import get_settings
from storage.db.models import Agent, AgentCredential
from storage.db.session import dispose_engine, get_session_factory

OPA_DECISION_PATH = "/v1/data/uprava/authz/decision"
OPA_MATRIX_PATH = "/v1/data/uprava/approval_matrix"

# T-Bank Acquiring hosts (sandbox / prod historical securepay.tinkoff.ru — verify at implement)
TBANK_ACQUIRING_HOST = "securepay.tinkoff.ru"
TBANK_ACQUIRING_TEST_HOST = "rest-api-test.tinkoff.ru"
AVITO_API_HOST = "api.avito.ru"


def require_payments_smoke() -> None:
    """Skip unless UPRAVA_PAYMENTS_SMOKE=1 (dual live payment UAT gate)."""
    if os.environ.get("UPRAVA_PAYMENTS_SMOKE") != "1":
        pytest.skip("set UPRAVA_PAYMENTS_SMOKE=1 for live payment UAT")


@dataclass
class MockTbankTransport:
    """CI MockTransport for T-Bank Acquiring Init / GetState (Phase 7 D-08..D-11).

    Analog: integrations.channels.fixtures.MockTelegramTransport.
    """

    terminal_key: str = "test-tbank-terminal"
    init_calls: list[dict[str, Any]] = field(default_factory=list)
    next_payment_id: str = "1000000001"

    def handler(self, request: httpx.Request) -> httpx.Response:
        host = request.url.host or ""
        if host not in {TBANK_ACQUIRING_HOST, TBANK_ACQUIRING_TEST_HOST}:
            return httpx.Response(404, json={"Success": False, "Message": f"host {host}"})
        path = request.url.path.rstrip("/")
        method = request.method.upper()
        if method != "POST":
            return httpx.Response(405, json={"Success": False, "Message": "method"})
        try:
            body = json.loads(request.content.decode("utf-8") or "{}")
        except (json.JSONDecodeError, UnicodeDecodeError):
            body = {}
        if path.endswith("/Init") or path == "/v2/Init":
            self.init_calls.append(dict(body))
            pid = self.next_payment_id
            return httpx.Response(
                200,
                json={
                    "Success": True,
                    "ErrorCode": "0",
                    "TerminalKey": body.get("TerminalKey", self.terminal_key),
                    "Status": "NEW",
                    "PaymentId": pid,
                    "PaymentURL": f"https://{host}/pay/{pid}",
                },
            )
        if path.endswith("/GetState") or path == "/v2/GetState":
            return httpx.Response(
                200,
                json={
                    "Success": True,
                    "ErrorCode": "0",
                    "Status": "CONFIRMED",
                    "PaymentId": body.get("PaymentId", self.next_payment_id),
                },
            )
        return httpx.Response(404, json={"Success": False, "Message": f"path {path}"})


@dataclass
class MockAvitoTransport:
    """CI MockTransport for Avito API (commercial §16 sales adapter).

    Analog: integrations.channels.fixtures.MockVkTransport.
    """

    send_calls: list[dict[str, Any]] = field(default_factory=list)

    def handler(self, request: httpx.Request) -> httpx.Response:
        host = request.url.host or ""
        if host != AVITO_API_HOST:
            return httpx.Response(404, json={"error": f"host {host}"})
        try:
            body = json.loads(request.content.decode("utf-8") or "{}")
        except (json.JSONDecodeError, UnicodeDecodeError):
            body = {}
        self.send_calls.append({"method": request.method, "path": request.url.path, "body": body})
        return httpx.Response(200, json={"ok": True, "id": "avito-mock-1"})


def make_tbank_client(
    mock: MockTbankTransport | None = None,
    *,
    sandbox: bool = True,
) -> tuple[httpx.AsyncClient, MockTbankTransport]:
    """Injectable AsyncClient bound to MockTbankTransport."""
    transport_mock = mock or MockTbankTransport()
    host = TBANK_ACQUIRING_TEST_HOST if sandbox else TBANK_ACQUIRING_HOST
    client = httpx.AsyncClient(
        transport=httpx.MockTransport(transport_mock.handler),
        base_url=f"https://{host}",
    )
    return client, transport_mock


def make_avito_client(
    mock: MockAvitoTransport | None = None,
) -> tuple[httpx.AsyncClient, MockAvitoTransport]:
    """Injectable AsyncClient bound to MockAvitoTransport."""
    transport_mock = mock or MockAvitoTransport()
    client = httpx.AsyncClient(
        transport=httpx.MockTransport(transport_mock.handler),
        base_url=f"https://{AVITO_API_HOST}",
    )
    return client, transport_mock


@pytest.fixture
def tbank_mock_transport() -> MockTbankTransport:
    """Factory-ready T-Bank MockTransport instance for payment adapter tests."""
    return MockTbankTransport()


@pytest.fixture
def avito_mock_transport() -> MockAvitoTransport:
    """Factory-ready Avito MockTransport instance for sales adapter tests."""
    return MockAvitoTransport()

OpaMockMode = Literal[
    "allow",
    "approval_required",
    "deny",
    "http_500",
    "no_result",
    "capability",
]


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


def agent_auth_headers(token: str) -> dict[str, str]:
    """Agent Bearer headers from a real issued (or inserted) plaintext token (D-16)."""
    return {"Authorization": f"Bearer {token}"}


async def issue_agent_token(*, agent_name: str | None = None) -> tuple[uuid.UUID, str]:
    """Insert Agent + active credential (hash-at-rest); return (agent_id, plaintext).

    Prefer this over calling Gateway issue when OPA mock would deny Agent principals.
    """
    factory = get_session_factory()
    name = agent_name or f"test-agent-{uuid.uuid4().hex[:8]}"
    plaintext = f"agt-{uuid.uuid4().hex}"
    token_hash = hashlib.sha256(plaintext.encode("utf-8")).hexdigest()
    async with factory() as session:
        agent = Agent(name=name, role="generic", status="active")
        session.add(agent)
        await session.flush()
        session.add(
            AgentCredential(
                agent_id=agent.id,
                token_hash=token_hash,
                status="active",
            )
        )
        await session.commit()
        return agent.id, plaintext


@pytest.fixture
def agent_auth_headers_fixture() -> Callable[[str], dict[str, str]]:
    """Fixture hook: call agent_auth_headers_fixture(token=...) → Agent Bearer headers."""

    def _factory(token: str) -> dict[str, str]:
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
      - capability: mirror D-22 Rego — owner with non-empty caps allow;
        agent allow only when action.tool ∈ actor.capabilities
    PUT {OPA_MATRIX_PATH} always returns 204 when path matches.
    """
    import json

    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path == OPA_MATRIX_PATH and request.method == "PUT":
            return httpx.Response(204)

        if path == OPA_DECISION_PATH and request.method == "POST":
            if mode == "http_500":
                return httpx.Response(500, json={"message": "opa internal error"})
            if mode == "no_result":
                return httpx.Response(200, json={})
            if mode == "capability":
                try:
                    body = json.loads(request.content.decode("utf-8") or "{}")
                except (json.JSONDecodeError, UnicodeDecodeError):
                    body = {}
                inp = body.get("input") or {}
                tool = (inp.get("action") or {}).get("tool")
                caps = list((inp.get("actor") or {}).get("capabilities") or [])
                stype = (inp.get("subject") or {}).get("type")
                allow = False
                if stype == "owner" and len(caps) > 0:
                    allow = True
                elif stype == "agent" and tool in caps:
                    allow = True
                result = {
                    "allow": allow,
                    "approval_required": False,
                    "constraints": constraints or {},
                }
                return httpx.Response(200, json={"result": result})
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
