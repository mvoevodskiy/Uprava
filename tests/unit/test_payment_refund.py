"""Payment refund authority unit tests (SPEC-16) — plan 07-03.

Refund ≤ payment_refund_authority_minor without Approval; over → Approval path.
Ledger-only — no PSP money-back.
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
from domain.payments.service import confirm_payment, create_invoice, ledger_refund
from integrations.payments.tbank import TBankClient
from storage.db.models import Approval, Project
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


async def _paid_invoice(session, *, name: str, payment_id: str, amount_minor: int):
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
    invoice = await create_invoice(
        session,
        project_id=project.id,
        amount_minor=amount_minor,
        idempotency_key=f"inv-{name}",
        settings=_settings(),
        client=tbank,
    )
    await confirm_payment(
        session,
        psp_payment_id=invoice.psp_payment_id or "",
        idempotency_key=f"cfm-{name}",
    )
    return invoice, http_client


@pytest.mark.asyncio
async def test_payment_refund_within_authority():
    """Refund within payment_refund_authority_minor succeeds (SPEC-16)."""
    factory = get_session_factory()
    suffix = uuid.uuid4().hex[:8]
    async with factory() as session:
        invoice, http_client = await _paid_invoice(
            session,
            name=f"auth-ok-{suffix}",
            payment_id=f"auth-ok-{suffix}",
            amount_minor=200_000,
        )
        result = await ledger_refund(
            session,
            psp_payment_id=invoice.psp_payment_id or "",
            amount_minor=50_000,  # < 100_000 authority
            idempotency_key=f"ref-ok-{suffix}",
            settings=_settings(),
        )
        await session.commit()
        assert result.requires_approval is False
        assert result.entry is not None
        assert result.entry.amount_minor == 50_000
        assert result.approval_id is None

    await http_client.aclose()


@pytest.mark.asyncio
async def test_payment_refund_above_authority_requires_approval():
    """Refund above authority requires Approval (SPEC-16)."""
    factory = get_session_factory()
    suffix = uuid.uuid4().hex[:8]
    async with factory() as session:
        invoice, http_client = await _paid_invoice(
            session,
            name=f"auth-hi-{suffix}",
            payment_id=f"auth-hi-{suffix}",
            amount_minor=250_000,
        )
        result = await ledger_refund(
            session,
            psp_payment_id=invoice.psp_payment_id or "",
            amount_minor=150_000,  # > 100_000 authority
            idempotency_key=f"ref-hi-{suffix}",
            settings=_settings(),
        )
        await session.commit()
        assert result.requires_approval is True
        assert result.entry is None
        assert result.approval_id is not None
        approval = await session.get(Approval, result.approval_id)
        assert approval is not None

    await http_client.aclose()


@pytest.mark.asyncio
async def test_payment_refund_forged_approval_id_rejected():
    """Over-authority refund must not accept a raw UUID without APPROVED gate (CR-03)."""
    from domain.payments.service import ConflictError, NotFoundError

    factory = get_session_factory()
    suffix = uuid.uuid4().hex[:8]
    async with factory() as session:
        invoice, http_client = await _paid_invoice(
            session,
            name=f"auth-forge-{suffix}",
            payment_id=f"auth-forge-{suffix}",
            amount_minor=250_000,
        )
        with pytest.raises((NotFoundError, ConflictError)):
            await ledger_refund(
                session,
                psp_payment_id=invoice.psp_payment_id or "",
                amount_minor=150_000,
                idempotency_key=f"ref-forge-{suffix}",
                settings=_settings(),
                approval_id=uuid.uuid4(),  # forged — not APPROVED for this refund
            )
        await session.rollback()

    await http_client.aclose()
