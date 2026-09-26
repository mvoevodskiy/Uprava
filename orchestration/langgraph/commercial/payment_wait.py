"""Payment wait stage: invoice + await confirm hook (webhook SoT in Core)."""

from __future__ import annotations

import logging
import uuid
from typing import Any

from apps.api.settings import Settings
from orchestration.runtime.service import gateway_as_task_agent
from storage.db.session import get_session_factory

logger = logging.getLogger(__name__)


async def run_payment_wait(
    *,
    agent_id: str,
    task_run_id: str,
    settings: Settings,
    project_id: str | None = None,
    amount_minor: int | None = None,
    create_invoice: bool = False,
    payment_already_confirmed: bool = False,
) -> dict[str, Any]:
    """Optionally create invoice via Gateway; record wait/confirm state.

    Full webhook confirm path is plan 07-04/07-12; this stage exposes the §29 hook.
    """
    if payment_already_confirmed:
        return {
            "stage": "PAYMENT",
            "payment_status": "paid",
            "payment_awaiting": False,
        }

    if not create_invoice or project_id is None or amount_minor is None:
        return {
            "stage": "PAYMENT",
            "payment_status": "awaiting",
            "payment_awaiting": True,
            "payment_skipped_create": True,
        }

    aid = uuid.UUID(agent_id)
    factory = get_session_factory()
    async with factory() as session:
        result = await gateway_as_task_agent(
            session=session,
            agent_id=aid,
            tool_id="payment.create_invoice",
            payload={
                "project_id": project_id,
                "amount_minor": int(amount_minor),
                "currency": "RUB",
                # D-32: executor requires idempotency_key in payload (not only Gateway top-level)
                "idempotency_key": f"commercial-pay-{task_run_id}",
            },
            settings=settings,
            idempotency_key=f"commercial-pay-{task_run_id}",
        )
    status = getattr(result, "status", None)
    body = getattr(result, "result", None) or {}
    return {
        "stage": "PAYMENT",
        "payment_status": "awaiting" if status == "ok" else "failed",
        "payment_awaiting": status == "ok",
        "payment_invoice": body if isinstance(body, dict) else {"raw": body},
        "last_gateway_status": status or "",
    }
