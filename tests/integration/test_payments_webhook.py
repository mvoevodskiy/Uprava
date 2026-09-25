"""T-Bank payments webhook — Notification Token + confirm (SPEC-06 / SPEC-12).

EDGE ``/v1/webhooks/payments/tbank`` — Token = SHA-256(sorted params + Password).
No Owner Bearer. CI uses mock Password; never live charge.
"""

from __future__ import annotations

import os
import uuid
from typing import Any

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

from apps.api.main import create_app
from apps.api.settings import Settings, get_settings
from domain.initiatives.seed_profiles import seed_profiles
from domain.initiatives.service import create_initiative
from domain.payments.models import InvoiceStatus, ProjectPaymentStatus
from domain.payments.service import create_invoice
from integrations.payments.tbank import TBankClient, compute_token
from storage.db.models import Project
from storage.db.session import get_session_factory
from tests.conftest import make_tbank_client

_TBANK_TERMINAL = "test-tbank-terminal"
_TBANK_PASSWORD = "test-tbank-password"


def _settings(**overrides: Any) -> Settings:
    get_settings.cache_clear()
    base = dict(
        disable_all_external_writes=False,
        disable_financial_actions=False,
        disable_workers=False,
        disable_self_modification=False,
        disable_production_deploy=False,
        disable_outbound_network=False,
        disable_telegram=True,
        disable_vk=True,
        disable_payments=False,
        tbank_sandbox=True,
        tbank_terminal_key=_TBANK_TERMINAL,
        tbank_password=_TBANK_PASSWORD,
        owner_api_token="dev-owner-token",
        opa_url="http://opa.test",
        payment_refund_authority_minor=100_000,
    )
    base.update(overrides)
    return Settings(**base)


def _notify_payload(
    *,
    payment_id: str,
    amount: int,
    status: str = "CONFIRMED",
    password: str = _TBANK_PASSWORD,
    token: str | None = None,
) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "TerminalKey": _TBANK_TERMINAL,
        "OrderId": f"ord-{payment_id}",
        "Success": True,
        "Status": status,
        "PaymentId": payment_id,
        "Amount": amount,
        "ErrorCode": "0",
    }
    payload["Token"] = token if token is not None else compute_token(payload, password)
    return payload


async def _seed_invoice(*, payment_id: str, amount_minor: int = 50_000) -> uuid.UUID:
    factory = get_session_factory()
    suffix = uuid.uuid4().hex[:8]
    async with factory() as session:
        await seed_profiles(session)
        initiative = await create_initiative(
            session,
            name=f"wh-pay-{suffix}",
            initiative_type="AUTONOMOUS_COMMERCIAL",
            actor_id="owner",
        )
        project = (
            await session.execute(
                select(Project).where(Project.initiative_id == initiative.id)
            )
        ).scalar_one()
        http_client, mock = make_tbank_client()
        mock.next_payment_id = payment_id
        tbank = TBankClient(
            terminal_key=_TBANK_TERMINAL,
            password=_TBANK_PASSWORD,
            sandbox=True,
            client=http_client,
        )
        invoice = await create_invoice(
            session,
            project_id=project.id,
            amount_minor=amount_minor,
            idempotency_key=f"wh-inv-{suffix}",
            settings=_settings(),
            client=tbank,
            initiative_id=initiative.id,
        )
        await session.commit()
        project_id = project.id
    await http_client.aclose()
    assert invoice.psp_payment_id == payment_id
    return project_id


@pytest.fixture
def app_client():
    async def _make(settings: Settings | None = None):
        s = settings or _settings()
        get_settings.cache_clear()
        app = create_app()
        app.dependency_overrides[get_settings] = lambda: s
        transport = ASGITransport(app=app)
        client = AsyncClient(transport=transport, base_url="http://test")
        return client, app, s

    return _make


@pytest.mark.asyncio
async def test_payments_webhook_token_verify_accepts_valid(app_client):
    """Valid T-Bank Notification Token → confirm + Project paid (SPEC-06)."""
    payment_id = f"wh-ok-{uuid.uuid4().hex[:10]}"
    amount = 50_000
    project_id = await _seed_invoice(payment_id=payment_id, amount_minor=amount)
    client, app, _s = await app_client()
    try:
        r = await client.post(
            "/v1/webhooks/payments/tbank",
            json=_notify_payload(payment_id=payment_id, amount=amount),
        )
        assert r.status_code == 200, r.text
        assert r.text == "OK"
        assert "www-authenticate" not in {k.lower() for k in r.headers.keys()}

        factory = get_session_factory()
        async with factory() as session:
            project = await session.get(Project, project_id)
            assert project is not None
            assert project.payment_status == ProjectPaymentStatus.PAID.value
            from domain.payments.models import PaymentInvoice

            inv = (
                await session.execute(
                    select(PaymentInvoice).where(
                        PaymentInvoice.psp_payment_id == payment_id
                    )
                )
            ).scalar_one()
            assert inv.status == InvoiceStatus.CONFIRMED.value
    finally:
        await client.aclose()
        app.dependency_overrides.clear()
        get_settings.cache_clear()


@pytest.mark.asyncio
async def test_payments_webhook_token_verify_rejects_invalid(app_client):
    """Invalid Notification Token → 4xx; no confirm (SPEC-06 / T-07-05-FAKE)."""
    payment_id = f"wh-bad-{uuid.uuid4().hex[:10]}"
    amount = 40_000
    project_id = await _seed_invoice(payment_id=payment_id, amount_minor=amount)
    client, app, _s = await app_client()
    try:
        r = await client.post(
            "/v1/webhooks/payments/tbank",
            json=_notify_payload(
                payment_id=payment_id,
                amount=amount,
                token="0" * 64,
            ),
        )
        assert 400 <= r.status_code < 500
        assert r.status_code == 401

        factory = get_session_factory()
        async with factory() as session:
            project = await session.get(Project, project_id)
            assert project is not None
            assert project.payment_status == ProjectPaymentStatus.PENDING.value
    finally:
        await client.aclose()
        app.dependency_overrides.clear()
        get_settings.cache_clear()


@pytest.mark.asyncio
async def test_payments_webhook_dedupe_payment_id(app_client):
    """Duplicate PaymentId notification is idempotent (SPEC-06 / T-07-05-REPLAY)."""
    payment_id = f"wh-dup-{uuid.uuid4().hex[:10]}"
    amount = 60_000
    project_id = await _seed_invoice(payment_id=payment_id, amount_minor=amount)
    client, app, _s = await app_client()
    try:
        payload = _notify_payload(payment_id=payment_id, amount=amount)
        r1 = await client.post("/v1/webhooks/payments/tbank", json=payload)
        r2 = await client.post("/v1/webhooks/payments/tbank", json=payload)
        assert r1.status_code == 200 and r1.text == "OK"
        assert r2.status_code == 200 and r2.text == "OK"

        factory = get_session_factory()
        async with factory() as session:
            from domain.payments.models import LedgerEntryType, PaymentLedgerEntry

            entries = (
                await session.execute(
                    select(PaymentLedgerEntry).where(
                        PaymentLedgerEntry.psp_payment_id == payment_id,
                        PaymentLedgerEntry.entry_type == LedgerEntryType.CONFIRM.value,
                    )
                )
            ).scalars().all()
            assert len(entries) == 1
            project = await session.get(Project, project_id)
            assert project is not None
            assert project.payment_status == ProjectPaymentStatus.PAID.value
    finally:
        await client.aclose()
        app.dependency_overrides.clear()
        get_settings.cache_clear()
