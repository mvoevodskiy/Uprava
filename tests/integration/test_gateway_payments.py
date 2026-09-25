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


@pytest.mark.lan
@pytest.mark.asyncio
async def test_gateway_payments_smoke_autonomous_lan():
    """Opt-in live T-Bank charge on AUTONOMOUS path when UPRAVA_PAYMENTS_SMOKE=1 (D-30).

    Scaffolding for dual live UAT (SPEC-06). Full live charge wires in plan 07-12
    once Owner fills tbank_* secrets and registers EDGE Notification URL.
    """
    from tests.conftest import require_payments_smoke

    require_payments_smoke()
    pytest.skip(
        "AUTONOMOUS live payment smoke scaffold — implement charge+webhook in 07-12 "
        "(UPRAVA_PAYMENTS_SMOKE=1 + sandbox tbank_* already gated)"
    )


@pytest.mark.lan
@pytest.mark.asyncio
async def test_gateway_payments_smoke_child_client_delivery_lan():
    """Opt-in live T-Bank charge on child CLIENT_DELIVERY when UPRAVA_PAYMENTS_SMOKE=1 (D-30).

    Dual-UAT path (SPEC-06 / 07-08): system-path ``create_autonomous_pipeline_child``
    then invoice on the child Project. Full live charge+webhook completes in 07-12
    once Owner fills tbank_* secrets and registers EDGE Notification URL.
    """
    from tests.conftest import require_payments_smoke

    require_payments_smoke()

    # Prove system-path child CLIENT_DELIVERY (D-23) before live PSP charge.
    factory = get_session_factory()
    suffix = uuid.uuid4().hex[:8]
    async with factory() as session:
        await seed_profiles(session)
        from domain.initiatives.service import create_autonomous_pipeline_child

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

    assert child_project_id
    pytest.skip(
        "CLIENT_DELIVERY child live payment smoke — charge+webhook in 07-12 "
        f"(child project {child_project_id}; UPRAVA_PAYMENTS_SMOKE=1)"
    )
