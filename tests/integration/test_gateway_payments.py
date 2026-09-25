"""Gateway payment.* tools (SPEC-06 / SPEC-08 / SPEC-12).

CI: httpx.MockTransport for T-Bank. Optional live smoke:
UPRAVA_PAYMENTS_SMOKE=1 + @pytest.mark.lan (dual AUTONOMOUS + child CLIENT_DELIVERY).
"""

from __future__ import annotations

import os
import uuid
from typing import Any

import httpx
import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select

os.environ.setdefault("OWNER_API_TOKEN", "dev-owner-token")
os.environ.setdefault(
    "DATABASE_URL", "postgresql+asyncpg://uprava:uprava@127.0.0.1:5434/uprava"
)
os.environ.setdefault(
    "DATABASE_URL_SYNC",
    "postgresql+psycopg://uprava:uprava@127.0.0.1:5434/uprava",
)
os.environ.setdefault("REDIS_URL", "redis://127.0.0.1:6381/0")
os.environ["DISABLE_ALL_EXTERNAL_WRITES"] = "false"
os.environ["DISABLE_FINANCIAL_ACTIONS"] = "false"
os.environ["DISABLE_WORKERS"] = "false"
os.environ["DISABLE_SELF_MODIFICATION"] = "false"
os.environ["DISABLE_PRODUCTION_DEPLOY"] = "false"
os.environ["DISABLE_OUTBOUND_NETWORK"] = "false"
os.environ["DISABLE_PAYMENTS"] = "false"

from apps.api.deps import get_opa_client, get_policy_service
from apps.api.main import create_app
from apps.api.settings import Settings, get_settings
from domain.initiatives.seed_profiles import seed_profiles
from domain.initiatives.service import create_initiative
from domain.tools import registry as registry_mod
from domain.tools.registry import reset_registry_for_tests
from governance.policy_client import OpaClient
from governance.policy_service import PolicyService
from storage.db.models import Project
from storage.db.session import get_session_factory
from tests.conftest import gateway_execute, make_tbank_client

_TBANK_TERMINAL = "test-tbank-terminal"
_TBANK_PASSWORD = "test-tbank-password"


def _settings(
    *,
    disable_payments: bool = False,
    disable_all_external_writes: bool = False,
) -> Settings:
    get_settings.cache_clear()
    return Settings(
        disable_all_external_writes=disable_all_external_writes,
        disable_financial_actions=False,
        disable_workers=False,
        disable_self_modification=False,
        disable_production_deploy=False,
        disable_outbound_network=False,
        disable_telegram=True,
        disable_vk=True,
        disable_payments=disable_payments,
        tbank_sandbox=True,
        tbank_terminal_key=_TBANK_TERMINAL,
        tbank_password=_TBANK_PASSWORD,
        owner_api_token="dev-owner-token",
        opa_url="http://opa.test",
        payment_refund_authority_minor=100_000,
    )


@pytest.fixture
def auth_headers() -> dict[str, str]:
    return {"Authorization": "Bearer dev-owner-token"}


async def _gateway_app(settings: Settings, opa_mock_transport, opa_mode: str = "allow"):
    opa_http = httpx.AsyncClient(
        transport=opa_mock_transport(opa_mode), base_url="http://opa.test"
    )
    svc = PolicyService(settings=settings, http_client=opa_http)
    opa = OpaClient(settings=settings, http_client=opa_http)
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_policy_service] = lambda: svc
    app.dependency_overrides[get_opa_client] = lambda: opa
    return app, opa_http


async def _seed_commercial_project(*, name: str) -> uuid.UUID:
    factory = get_session_factory()
    async with factory() as session:
        await seed_profiles(session)
        initiative = await create_initiative(
            session,
            name=name,
            initiative_type="AUTONOMOUS_COMMERCIAL",
            actor_id="owner",
        )
        project = (
            await session.execute(
                select(Project).where(Project.initiative_id == initiative.id)
            )
        ).scalar_one()
        await session.commit()
        return project.id


def _assert_no_secret_leak(body: dict[str, Any], *secrets: str) -> None:
    import json

    dumped = json.dumps(body, default=str)
    for secret in secrets:
        assert secret not in dumped


@pytest.mark.asyncio
async def test_gateway_payments_create_invoice_not_not_implemented(
    opa_mock_transport, auth_headers
):
    """payment.create_invoice leaves NOT_IMPLEMENTED when enabled (SPEC-06)."""
    reset_registry_for_tests()
    assert "payment.create_invoice" not in registry_mod._NOT_IMPLEMENTED_IDS
    assert "payment.confirm" not in registry_mod._NOT_IMPLEMENTED_IDS
    assert "payment.ledger.refund" not in registry_mod._NOT_IMPLEMENTED_IDS

    from domain.tools.executors import payments as payments_mod
    from governance.permissions import capabilities as caps_mod

    # SPEC-12 / Pitfall 5: Agent default caps must not include payment tools
    assert "payment.create_invoice" not in caps_mod._AGENT_GATEWAY_CAPABILITIES
    assert "payment.confirm" not in caps_mod._AGENT_GATEWAY_CAPABILITIES
    assert "payment.ledger.refund" not in caps_mod._AGENT_GATEWAY_CAPABILITIES

    settings = _settings(disable_payments=False)
    get_settings.cache_clear()
    app, opa_http = await _gateway_app(settings, opa_mock_transport)

    tbank_client, mock = make_tbank_client()
    mock.next_payment_id = f"gw-{uuid.uuid4().hex[:10]}"
    payments_mod.set_tbank_client_override(tbank_client)

    project_id = await _seed_commercial_project(
        name=f"gw-pay-{uuid.uuid4().hex[:8]}"
    )
    idem = f"gw-inv-{uuid.uuid4().hex}"

    try:
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test"
        ) as client:
            resp = await gateway_execute(
                client,
                "payment.create_invoice",
                {
                    "project_id": str(project_id),
                    "amount_minor": 50_000,
                    "idempotency_key": idem,
                },
                headers=auth_headers,
                idempotency_key=idem,
            )
            assert resp.status_code == 200, resp.text
            body = resp.json()
            assert body["status"] == "ok", body
            assert body["result"]["psp_payment_id"] == mock.next_payment_id
            assert body["result"]["payment_url"]
            assert len(mock.init_calls) == 1
            _assert_no_secret_leak(body, _TBANK_PASSWORD, _TBANK_TERMINAL)
    finally:
        payments_mod.set_tbank_client_override(None)
        await tbank_client.aclose()
        await opa_http.aclose()
        app.dependency_overrides.clear()
        reset_registry_for_tests()


@pytest.mark.asyncio
async def test_gateway_payments_kill_disable_payments(
    opa_mock_transport, auth_headers
):
    """disable_payments kill flag denies payment tools (SPEC-08)."""
    reset_registry_for_tests()
    settings = _settings(disable_payments=True)
    get_settings.cache_clear()
    app, opa_http = await _gateway_app(settings, opa_mock_transport)

    from domain.tools.executors import payments as payments_mod

    tbank_client, mock = make_tbank_client()
    payments_mod.set_tbank_client_override(tbank_client)

    project_id = await _seed_commercial_project(
        name=f"gw-kill-{uuid.uuid4().hex[:8]}"
    )

    try:
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test"
        ) as client:
            resp = await gateway_execute(
                client,
                "payment.create_invoice",
                {
                    "project_id": str(project_id),
                    "amount_minor": 10_000,
                    "idempotency_key": f"kill-{uuid.uuid4().hex}",
                },
                headers=auth_headers,
            )
            assert resp.status_code == 200, resp.text
            body = resp.json()
            assert body["status"] == "deny"
            assert body.get("code") == "hard_kill"
            assert len(mock.init_calls) == 0
    finally:
        payments_mod.set_tbank_client_override(None)
        await tbank_client.aclose()
        await opa_http.aclose()
        app.dependency_overrides.clear()
        reset_registry_for_tests()


def _live_tbank_settings() -> Settings:
    """Settings for opt-in live smoke — credentials from env / Settings only."""
    get_settings.cache_clear()
    base = get_settings()
    terminal = (base.tbank_terminal_key or os.environ.get("TBANK_TERMINAL_KEY") or "").strip()
    password = (base.tbank_password or os.environ.get("TBANK_PASSWORD") or "").strip()
    assert terminal, "TBANK_TERMINAL_KEY required when UPRAVA_PAYMENTS_SMOKE=1"
    assert password, "TBANK_PASSWORD required when UPRAVA_PAYMENTS_SMOKE=1"
    sandbox_raw = (
        os.environ.get("TBANK_SANDBOX")
        or ("true" if base.tbank_sandbox else "false")
    ).strip().lower()
    return Settings(
        disable_all_external_writes=False,
        disable_financial_actions=False,
        disable_workers=False,
        disable_self_modification=False,
        disable_production_deploy=False,
        disable_outbound_network=False,
        disable_telegram=True,
        disable_vk=True,
        disable_payments=False,
        tbank_sandbox=sandbox_raw in {"1", "true", "yes"},
        tbank_terminal_key=terminal,
        tbank_password=password,
        owner_api_token="dev-owner-token",
        opa_url="http://opa.test",
        payment_refund_authority_minor=100_000,
    )


async def _smoke_invoice_and_confirm(
    *,
    project_id: uuid.UUID,
    settings: Settings,
    opa_mock_transport,
    auth_headers: dict[str, str],
    label: str,
) -> None:
    """Live Init via Gateway + Core Notification webhook confirm (small amount)."""
    from integrations.payments.tbank import compute_token
    from domain.tools.executors import payments as payments_mod

    reset_registry_for_tests()
    get_settings.cache_clear()
    app, opa_http = await _gateway_app(settings, opa_mock_transport)
    # No MockTransport override — real T-Bank HTTP (sandbox by default).
    payments_mod.set_tbank_client_override(None)

    amount_minor = 1_000  # 10 RUB — Owner UAT minimum
    idem = f"smoke-{label}-{uuid.uuid4().hex}"

    try:
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test"
        ) as client:
            resp = await gateway_execute(
                client,
                "payment.create_invoice",
                {
                    "project_id": str(project_id),
                    "amount_minor": amount_minor,
                    "idempotency_key": idem,
                },
                headers=auth_headers,
                idempotency_key=idem,
            )
            assert resp.status_code == 200, resp.text
            body = resp.json()
            assert body["status"] == "ok", body
            result = body["result"]
            payment_id = result["psp_payment_id"]
            assert payment_id
            assert result.get("payment_url")
            _assert_no_secret_leak(
                body, settings.tbank_password, settings.tbank_terminal_key
            )

            notify: dict[str, Any] = {
                "TerminalKey": settings.tbank_terminal_key,
                "OrderId": f"smoke-{payment_id}",
                "Success": True,
                "Status": "CONFIRMED",
                "PaymentId": payment_id,
                "Amount": amount_minor,
                "ErrorCode": "0",
            }
            notify["Token"] = compute_token(notify, settings.tbank_password)
            wh = await client.post("/v1/webhooks/payments/tbank", json=notify)
            assert wh.status_code == 200, wh.text
            assert wh.text == "OK"

        factory = get_session_factory()
        async with factory() as session:
            project = await session.get(Project, project_id)
            assert project is not None
            assert project.payment_status == "paid"
    finally:
        payments_mod.set_tbank_client_override(None)
        await opa_http.aclose()
        app.dependency_overrides.clear()
        reset_registry_for_tests()
        get_settings.cache_clear()


@pytest.mark.lan
@pytest.mark.asyncio
async def test_gateway_payments_smoke_autonomous_lan(
    opa_mock_transport, auth_headers
):
    """Opt-in live T-Bank Init+webhook on AUTONOMOUS when UPRAVA_PAYMENTS_SMOKE=1 (D-30).

    Requires TBANK_TERMINAL_KEY + TBANK_PASSWORD (sandbox preferred). CI excludes
    via ``-m "not lan"`` — never live charge by default.
    """
    from tests.conftest import require_payments_smoke

    require_payments_smoke()
    settings = _live_tbank_settings()
    project_id = await _seed_commercial_project(
        name=f"smoke-auto-{uuid.uuid4().hex[:8]}"
    )
    await _smoke_invoice_and_confirm(
        project_id=project_id,
        settings=settings,
        opa_mock_transport=opa_mock_transport,
        auth_headers=auth_headers,
        label="autonomous",
    )


@pytest.mark.lan
@pytest.mark.asyncio
async def test_gateway_payments_smoke_child_client_delivery_lan(
    opa_mock_transport, auth_headers
):
    """Opt-in live T-Bank Init+webhook on child CLIENT_DELIVERY (D-30 / SPEC-06).

    System-path ``create_autonomous_pipeline_child`` then invoice on child Project.
    """
    from tests.conftest import require_payments_smoke
    from domain.initiatives.service import create_autonomous_pipeline_child

    require_payments_smoke()
    settings = _live_tbank_settings()

    factory = get_session_factory()
    suffix = uuid.uuid4().hex[:8]
    async with factory() as session:
        await seed_profiles(session)
        child = await create_autonomous_pipeline_child(
            session,
            name=f"smoke-child-cd-{suffix}",
            actor_id="smoke",
            parent_initiative_id=None,  # D-24 best-effort — no parent hard-fail
            mark_project_paid=False,
        )
        assert child.client_source == "autonomous_pipeline"
        assert child.initiative_type == "CLIENT_DELIVERY"
        project = (
            await session.execute(
                select(Project).where(Project.initiative_id == child.id)
            )
        ).scalar_one()
        assert project.payment_status == "unpaid"
        child_project_id = project.id
        await session.commit()

    await _smoke_invoice_and_confirm(
        project_id=child_project_id,
        settings=settings,
        opa_mock_transport=opa_mock_transport,
        auth_headers=auth_headers,
        label="client_delivery",
    )
