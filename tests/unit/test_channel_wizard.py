"""Channel shop wizard FSM unit tests (CHAT-02 / D-08/D-09/D-10)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest

from domain.channels import wizard as wiz
from domain.initiatives.enums import ClientSource, InitiativeType


def test_channel_wizard_owner_directed_steps():
    """Wizard step transitions for OWNER_DIRECTED (CHAT-02 / D-09)."""
    start = wiz.start_wizard()
    assert start.status == "ok"
    assert start.step == wiz.STEP_TYPE
    assert start.draft == {}

    t1 = wiz.apply_input(
        start.step,
        start.draft,
        InitiativeType.OWNER_DIRECTED.value,
        expires_at=datetime.now(UTC) + timedelta(hours=1),
    )
    assert t1.status == "ok"
    assert t1.step == wiz.STEP_NAME
    assert t1.draft["initiative_type"] == InitiativeType.OWNER_DIRECTED.value

    t2 = wiz.apply_input(
        t1.step,
        t1.draft,
        "Сделать отчёт",
        expires_at=datetime.now(UTC) + timedelta(hours=1),
    )
    assert t2.status == "ok"
    assert t2.step == wiz.STEP_BUDGET
    assert t2.draft["name"] == "Сделать отчёт"

    t3 = wiz.apply_input(
        t2.step,
        t2.draft,
        wiz.INPUT_SKIP,
        expires_at=datetime.now(UTC) + timedelta(hours=1),
    )
    assert t3.status == "ok"
    assert t3.step == wiz.STEP_CONFIRM
    assert t3.draft.get("approved_budget_minor") is None

    t4 = wiz.apply_input(
        t3.step,
        t3.draft,
        wiz.INPUT_CONFIRM,
        expires_at=datetime.now(UTC) + timedelta(hours=1),
    )
    assert t4.status == "confirmed"
    assert t4.create_payload is not None
    assert t4.create_payload["initiative_type"] == InitiativeType.OWNER_DIRECTED.value
    assert t4.create_payload["name"] == "Сделать отчёт"
    assert t4.create_payload.get("client_source") is None


def test_channel_wizard_client_delivery_steps():
    """Wizard step transitions for CLIENT_DELIVERY (CHAT-02 / D-10)."""
    start = wiz.start_wizard()
    t1 = wiz.apply_input(
        start.step,
        start.draft,
        InitiativeType.CLIENT_DELIVERY.value,
        expires_at=datetime.now(UTC) + timedelta(hours=1),
    )
    assert t1.step == wiz.STEP_CLIENT_SOURCE

    t2 = wiz.apply_input(
        t1.step,
        t1.draft,
        ClientSource.TRUSTED_REFERRAL.value,
        expires_at=datetime.now(UTC) + timedelta(hours=1),
    )
    assert t2.status == "ok"
    assert t2.step == wiz.STEP_NAME
    assert t2.draft["client_source"] == ClientSource.TRUSTED_REFERRAL.value

    t3 = wiz.apply_input(
        t2.step,
        t2.draft,
        "Доставка для клиента",
        expires_at=datetime.now(UTC) + timedelta(hours=1),
    )
    assert t3.step == wiz.STEP_ECONOMICS

    t4 = wiz.apply_input(
        t3.step,
        t3.draft,
        "150000",
        expires_at=datetime.now(UTC) + timedelta(hours=1),
    )
    assert t4.step == wiz.STEP_CONFIRM
    assert t4.draft["approved_budget_minor"] == 150000

    t5 = wiz.apply_input(
        t4.step,
        t4.draft,
        wiz.INPUT_CONFIRM,
        expires_at=datetime.now(UTC) + timedelta(hours=1),
    )
    assert t5.status == "confirmed"
    assert t5.create_payload["initiative_type"] == InitiativeType.CLIENT_DELIVERY.value
    assert t5.create_payload["client_source"] == ClientSource.TRUSTED_REFERRAL.value
    assert t5.create_payload["approved_budget_minor"] == 150000


def test_channel_wizard_autonomous_reject():
    """autonomous_pipeline intake is rejected (CHAT-02 / D-10)."""
    start = wiz.start_wizard()
    t1 = wiz.apply_input(
        start.step,
        start.draft,
        InitiativeType.CLIENT_DELIVERY.value,
        expires_at=datetime.now(UTC) + timedelta(hours=1),
    )
    bad = wiz.apply_input(
        t1.step,
        t1.draft,
        ClientSource.AUTONOMOUS_PIPELINE.value,
        expires_at=datetime.now(UTC) + timedelta(hours=1),
    )
    assert bad.status == "error"
    assert bad.step == wiz.STEP_CLIENT_SOURCE
    assert "autonomous" in (bad.error or "").lower() or "недоступ" in (bad.error or "").lower()
    assert bad.create_payload is None
    assert "client_source" not in bad.draft


def test_channel_wizard_expired_session():
    """Expired session → rejected with restart prompt."""
    start = wiz.start_wizard()
    expired = datetime.now(UTC) - timedelta(seconds=1)
    result = wiz.apply_input(
        start.step,
        start.draft,
        InitiativeType.OWNER_DIRECTED.value,
        expires_at=expired,
        now=datetime.now(UTC),
    )
    assert result.status == "expired"
    assert result.create_payload is None
    assert wiz.PROMPT_RESTART in (result.prompt or "")
