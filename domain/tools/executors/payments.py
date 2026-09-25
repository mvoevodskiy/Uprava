"""Gateway executors for payment.create_invoice / payment.confirm / payment.ledger.refund.

D-09/D-12/D-32: money side effects only via Gateway; disable_payments kill;
idempotency_key required on create/confirm/refund. PSP tokens stay on Core.
"""

from __future__ import annotations

from typing import Any

from domain.payments import service as payments_svc
from domain.tools.executors._errors import map_exc, require_uuid, validation_error
from domain.tools.responses import GatewayResult, approval_required, deny, ok
from integrations.payments.tbank import TBankClient, TBankClientError

_tbank_http_override: Any | None = None


def set_tbank_client_override(client: Any | None) -> None:
    """Tests only — inject MockTransport-backed httpx.AsyncClient."""
    global _tbank_http_override
    _tbank_http_override = client


def _tbank_client(settings: Any) -> TBankClient:
    return TBankClient.from_settings(settings, client=_tbank_http_override)


def _payments_disabled(ctx: Any, tool_id: str) -> GatewayResult | None:
    """Defense-in-depth kill before PSP / ledger side effects (D-12)."""
    settings = ctx.settings
    if getattr(settings, "disable_payments", True):
        return deny(
            tool_id,
            code="payments.disabled",
            message="payments disabled by kill switch",
        )
    if getattr(settings, "disable_all_external_writes", True):
        return deny(
            tool_id,
            code="external_writes.disabled",
            message="external writes disabled by kill switch",
        )
    return None


def _require_idempotency_key(
    tool_id: str, payload: dict[str, Any]
) -> tuple[str | None, GatewayResult | None]:
    """D-32: payload idempotency_key required (in addition to Gateway top-level key)."""
    raw = payload.get("idempotency_key")
    if raw is None or not str(raw).strip():
        return None, validation_error(tool_id, "idempotency_key is required")
    return str(raw).strip(), None


def _invoice_result(tool_id: str, invoice: Any) -> GatewayResult:
    """Return ok without PSP credentials / secrets."""
    return ok(
        tool_id,
        {
            "invoice_id": str(invoice.id),
            "project_id": str(invoice.project_id),
            "amount_minor": invoice.amount_minor,
            "currency": invoice.currency,
            "status": invoice.status,
            "psp": invoice.psp,
            "psp_payment_id": invoice.psp_payment_id,
            "payment_url": invoice.payment_url,
        },
    )


def _ledger_result(tool_id: str, entry: Any) -> GatewayResult:
    return ok(
        tool_id,
        {
            "entry_id": str(entry.id),
            "invoice_id": str(entry.invoice_id),
            "project_id": str(entry.project_id),
            "entry_type": entry.entry_type,
            "amount_minor": entry.amount_minor,
            "currency": entry.currency,
            "psp": entry.psp,
            "psp_payment_id": entry.psp_payment_id,
        },
    )


async def execute_payment_create_invoice(
    ctx: Any, payload: dict[str, Any]
) -> GatewayResult:
    tool_id = "payment.create_invoice"
    disabled = _payments_disabled(ctx, tool_id)
    if disabled:
        return disabled

    idem, err = _require_idempotency_key(tool_id, payload)
    if err:
        return err

    project_id, perr = require_uuid(tool_id, payload.get("project_id"), field="project_id")
    if perr:
        return perr

    amount_raw = payload.get("amount_minor")
    if amount_raw is None:
        return validation_error(tool_id, "amount_minor is required")
    try:
        amount_minor = int(amount_raw)
    except (TypeError, ValueError):
        return validation_error(tool_id, "amount_minor must be an integer")

    initiative_id = None
    if payload.get("initiative_id") is not None:
        initiative_id, ierr = require_uuid(
            tool_id, payload.get("initiative_id"), field="initiative_id"
        )
        if ierr:
            return ierr

    description = payload.get("description")
    if description is not None:
        description = str(description)

    terminal = getattr(ctx.settings, "tbank_terminal_key", None) or ""
    password = getattr(ctx.settings, "tbank_password", None) or ""
    if (
        not str(terminal).strip() or not str(password).strip()
    ) and _tbank_http_override is None:
        return deny(
            tool_id,
            code="tbank.credentials_missing",
            message="tbank terminal_key/password missing on Core",
        )

    try:
        invoice = await payments_svc.create_invoice(
            ctx.session,
            project_id=project_id,
            amount_minor=amount_minor,
            idempotency_key=idem,  # type: ignore[arg-type]
            settings=ctx.settings,
            client=_tbank_client(ctx.settings),
            initiative_id=initiative_id,
            description=description,
            actor_id=str(ctx.subject.id),
        )
    except TBankClientError as exc:
        return deny(tool_id, code="tbank.init_failed", message=str(exc))
    except Exception as exc:
        mapped = map_exc(tool_id, exc)
        if mapped is not None:
            return mapped
        raise
    return _invoice_result(tool_id, invoice)


async def execute_payment_confirm(ctx: Any, payload: dict[str, Any]) -> GatewayResult:
    tool_id = "payment.confirm"
    disabled = _payments_disabled(ctx, tool_id)
    if disabled:
        return disabled

    idem, err = _require_idempotency_key(tool_id, payload)
    if err:
        return err

    psp_payment_id = payload.get("psp_payment_id")
    if psp_payment_id is None or not str(psp_payment_id).strip():
        return validation_error(tool_id, "psp_payment_id is required")

    amount_minor = None
    if payload.get("amount_minor") is not None:
        try:
            amount_minor = int(payload["amount_minor"])
        except (TypeError, ValueError):
            return validation_error(tool_id, "amount_minor must be an integer")

    try:
        entry = await payments_svc.confirm_payment(
            ctx.session,
            psp_payment_id=str(psp_payment_id).strip(),
            idempotency_key=idem,  # type: ignore[arg-type]
            amount_minor=amount_minor,
            actor_id=str(ctx.subject.id),
        )
    except Exception as exc:
        mapped = map_exc(tool_id, exc)
        if mapped is not None:
            return mapped
        raise
    return _ledger_result(tool_id, entry)


async def execute_payment_ledger_refund(
    ctx: Any, payload: dict[str, Any]
) -> GatewayResult:
    tool_id = "payment.ledger.refund"
    disabled = _payments_disabled(ctx, tool_id)
    if disabled:
        return disabled

    idem, err = _require_idempotency_key(tool_id, payload)
    if err:
        return err

    psp_payment_id = payload.get("psp_payment_id")
    if psp_payment_id is None or not str(psp_payment_id).strip():
        return validation_error(tool_id, "psp_payment_id is required")

    amount_raw = payload.get("amount_minor")
    if amount_raw is None:
        return validation_error(tool_id, "amount_minor is required")
    try:
        amount_minor = int(amount_raw)
    except (TypeError, ValueError):
        return validation_error(tool_id, "amount_minor must be an integer")

    approval_id = None
    if payload.get("approved_approval_id") is not None:
        approval_id, aerr = require_uuid(
            tool_id, payload.get("approved_approval_id"), field="approved_approval_id"
        )
        if aerr:
            return aerr
    elif payload.get("approval_id") is not None:
        approval_id, aerr = require_uuid(
            tool_id, payload.get("approval_id"), field="approval_id"
        )
        if aerr:
            return aerr

    try:
        result = await payments_svc.ledger_refund(
            ctx.session,
            psp_payment_id=str(psp_payment_id).strip(),
            amount_minor=amount_minor,
            idempotency_key=idem,  # type: ignore[arg-type]
            settings=ctx.settings,
            actor_id=str(ctx.subject.id),
            approval_id=approval_id,
        )
    except Exception as exc:
        mapped = map_exc(tool_id, exc)
        if mapped is not None:
            return mapped
        raise

    if result.requires_approval and result.approval_id is not None:
        return approval_required(tool_id, result.approval_id)
    if result.entry is None:
        return deny(
            tool_id,
            code="refund_failed",
            message="ledger refund did not produce an entry",
        )
    return _ledger_result(tool_id, result.entry)


PAYMENT_EXECUTORS: dict[str, Any] = {
    "payment.create_invoice": execute_payment_create_invoice,
    "payment.confirm": execute_payment_confirm,
    "payment.ledger.refund": execute_payment_ledger_refund,
}
