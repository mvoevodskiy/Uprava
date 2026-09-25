"""Payments ledger unit tests (SPEC-06 / SPEC-16) — plan 07-03.

Invoice / confirm / refund idempotency against Project payment SoT.
Uses T-Bank MockTransport (no live PSP).
"""

from __future__ import annotations

import os
import uuid

import pytest
from sqlalchemy import select

os.environ.setdefault("OWNER_API_TOKEN", "dev-owner-token")
os.environ.setdefault(
    "DATABASE_URL", "postgresql+asyncpg://uprava:uprava@127.0.0.1:5434/uprava"
)
os.environ.setdefault(
    "DATABASE_URL_SYNC",
    "postgresql+psycopg://uprava:uprava@127.0.0.1:5434/uprava",
)

from apps.api.settings import Settings
from domain.initiatives.seed_profiles import seed_profiles
from domain.initiatives.service import create_initiative
from domain.payments.models import InvoiceStatus, ProjectPaymentStatus
from domain.payments.service import confirm_payment, create_invoice, ledger_refund
from integrations.payments.tbank import TBankClient
from storage.db.models import Project
from storage.db.session import get_session_factory
from tests.conftest import make_tbank_client


def _settings(**overrides: object) -> Settings:
    base = dict(
        owner_api_token="dev-owner-token",
        tbank_sandbox=True,
        tbank_terminal_key="test-tbank-terminal",
        tbank_password="test-tbank-password",
        payment_refund_authority_minor=100_000,
    )
    base.update(overrides)
    return Settings(**base)  # type: ignore[arg-type]


async def _commercial_project(session, *, name: str, payment_id: str):
    await seed_profiles(session)
    initiative = await create_initiative(
        session,
        name=name,
        initiative_type="AUTONOMOUS_COMMERCIAL",
        actor_id="owner",
    )
    project = (
        await session.execute(select(Project).where(Project.initiative_id == initiative.id))
    ).scalar_one()
    http_client, mock = make_tbank_client()
    mock.next_payment_id = payment_id
    tbank = TBankClient(
        terminal_key="test-tbank-terminal",
        password="test-tbank-password",
        sandbox=True,
        client=http_client,
    )
    return initiative, project, tbank, http_client, mock


@pytest.mark.asyncio
async def test_payments_ledger_invoice_idempotent():
    """Duplicate create_invoice with same key does not double-charge (SPEC-06)."""
    factory = get_session_factory()
    suffix = uuid.uuid4().hex[:8]
    idem = f"inv-idem-{suffix}"
    async with factory() as session:
        payment_id = f"inv-{suffix}"
        _init, project, tbank, http_client, mock = await _commercial_project(
            session, name=f"pay-inv-{suffix}", payment_id=payment_id
        )
        first = await create_invoice(
            session,
            project_id=project.id,
            amount_minor=150_000,
            idempotency_key=idem,
            settings=_settings(),
            client=tbank,
            initiative_id=_init.id,
        )
        second = await create_invoice(
            session,
            project_id=project.id,
            amount_minor=150_000,
            idempotency_key=idem,
            settings=_settings(),
            client=tbank,
            initiative_id=_init.id,
        )
        await session.commit()

    await http_client.aclose()
    assert first.id == second.id
    assert first.psp_payment_id == payment_id
    assert first.payment_url
    assert len(mock.init_calls) == 1
    assert mock.init_calls[0]["Amount"] == 150_000
    assert "Token" in mock.init_calls[0]


@pytest.mark.asyncio
async def test_payments_ledger_confirm_idempotent():
    """Duplicate confirm for same PaymentId is a no-op (SPEC-06)."""
    factory = get_session_factory()
    suffix = uuid.uuid4().hex[:8]
    async with factory() as session:
        _init, project, tbank, http_client, _mock = await _commercial_project(
            session, name=f"pay-cfm-{suffix}", payment_id=f"cfm-{suffix}"
        )
        invoice = await create_invoice(
            session,
            project_id=project.id,
            amount_minor=50_000,
            idempotency_key=f"inv-cfm-{suffix}",
            settings=_settings(),
            client=tbank,
        )
        first = await confirm_payment(
            session,
            psp_payment_id=invoice.psp_payment_id or "",
            idempotency_key=f"cfm-{suffix}-a",
        )
        second = await confirm_payment(
            session,
            psp_payment_id=invoice.psp_payment_id or "",
            idempotency_key=f"cfm-{suffix}-b",
        )
        await session.refresh(invoice)
        await session.refresh(project)
        await session.commit()
        assert first.id == second.id
        assert invoice.status == InvoiceStatus.CONFIRMED.value
        assert project.payment_status == ProjectPaymentStatus.PAID.value

    await http_client.aclose()


@pytest.mark.asyncio
async def test_payments_ledger_refund_idempotent():
    """Duplicate refund for same idempotency key is a no-op (SPEC-16)."""
    factory = get_session_factory()
    suffix = uuid.uuid4().hex[:8]
    refund_key = f"ref-{suffix}"
    async with factory() as session:
        _init, project, tbank, http_client, mock = await _commercial_project(
            session, name=f"pay-ref-{suffix}", payment_id=f"ref-{suffix}"
        )
        invoice = await create_invoice(
            session,
            project_id=project.id,
            amount_minor=80_000,
            idempotency_key=f"inv-ref-{suffix}",
            settings=_settings(),
            client=tbank,
        )
        await confirm_payment(
            session,
            psp_payment_id=invoice.psp_payment_id or "",
            idempotency_key=f"cfm-ref-{suffix}",
        )
        r1 = await ledger_refund(
            session,
            psp_payment_id=invoice.psp_payment_id or "",
            amount_minor=10_000,
            idempotency_key=refund_key,
            settings=_settings(),
        )
        r2 = await ledger_refund(
            session,
            psp_payment_id=invoice.psp_payment_id or "",
            amount_minor=10_000,
            idempotency_key=refund_key,
            settings=_settings(),
        )
        await session.commit()
        assert r1.entry is not None and r2.entry is not None
        assert r1.entry.id == r2.entry.id
        assert r1.requires_approval is False
        # Ledger-only: only Init hit MockTransport (no PSP Cancel/Refund).
        assert len(mock.init_calls) == 1

    await http_client.aclose()
