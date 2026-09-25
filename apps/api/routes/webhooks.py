"""Public messenger + payment webhooks — platform secret only, no Owner Bearer.

EDGE paths (D-02 / D-11 / Pitfall 4):
  https://uprava-dev.mp.aaa0.ru/v1/webhooks/telegram
  https://uprava-dev.mp.aaa0.ru/v1/webhooks/vk
  https://uprava-dev.mp.aaa0.ru/v1/webhooks/payments/tbank
"""

from __future__ import annotations

import json
import logging
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import PlainTextResponse, Response
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.settings import Settings, get_settings
from domain.channels.service import handle_update
from domain.payments import service as payments_svc
from integrations.channels.telegram import TelegramAdapter
from integrations.channels.vk import VkAdapter
from integrations.payments.tbank import (
    TBANK_CONFIRM_STATUSES,
    verify_notification_token,
)
from storage.db.session import get_session

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/v1/webhooks", tags=["webhooks"])


def _headers_dict(request: Request) -> dict[str, str]:
    return {k: v for k, v in request.headers.items()}


def _tbank_notify_password(settings: Settings) -> str:
    """Password for Notification Token; webhook_secret may alias Password (D-08)."""
    password = (getattr(settings, "tbank_password", None) or "").strip()
    if password:
        return password
    return (getattr(settings, "tbank_webhook_secret", None) or "").strip()


@router.post("/telegram")
async def webhook_telegram(
    request: Request,
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> Response:
    """Telegram Bot API webhook — X-Telegram-Bot-Api-Secret-Token only."""
    body = await request.body()
    adapter = TelegramAdapter.from_settings(settings)
    ok = await adapter.verify_webhook(_headers_dict(request), body)
    if not ok:
        raise HTTPException(
            status.HTTP_401_UNAUTHORIZED, detail="invalid telegram webhook secret"
        )
    try:
        payload: dict[str, Any] = json.loads(body.decode("utf-8") or "{}")
    except (json.JSONDecodeError, UnicodeDecodeError) as exc:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, detail="invalid json body"
        ) from exc
    if not isinstance(payload, dict):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, detail="invalid update")

    update = await adapter.parse_update(payload)
    result = await handle_update(session, update, settings=settings)
    await session.commit()
    logger.info(
        "telegram webhook handled status=%s peer=%s kind=%s",
        result.status,
        result.peer_id,
        update.kind,
    )
    return Response(status_code=status.HTTP_200_OK)


@router.post("/vk")
async def webhook_vk(
    request: Request,
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> Response:
    """VK Callback API — confirmation plain string; events plain ok (D-19 / Pitfall 2)."""
    body = await request.body()
    adapter = VkAdapter.from_settings(settings)

    try:
        payload: dict[str, Any] = json.loads(body.decode("utf-8") or "{}")
    except (json.JSONDecodeError, UnicodeDecodeError) as exc:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, detail="invalid json body"
        ) from exc
    if not isinstance(payload, dict):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, detail="invalid update")

    if VkAdapter.is_confirmation(payload):
        # Confirmation may omit secret; return configured plain code
        return PlainTextResponse(adapter.confirmation_response(), status_code=200)

    ok = await adapter.verify_webhook(_headers_dict(request), body)
    if not ok:
        raise HTTPException(
            status.HTTP_401_UNAUTHORIZED, detail="invalid vk callback secret"
        )

    update = await adapter.parse_update(payload)
    result = await handle_update(session, update, settings=settings)
    await session.commit()
    logger.debug("vk webhook handled status=%s peer=%s", result.status, result.peer_id)
    return PlainTextResponse("ok", status_code=200)


@router.post("/payments/tbank")
async def webhook_payments_tbank(
    request: Request,
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> Response:
    """T-Bank Acquiring Notification — Token verify only, no Owner Bearer (D-11).

    Success statuses → domain confirm_payment (idempotent on PaymentId).
    Response body must be plain ``OK`` so PSP stops retries.
    """
    body = await request.body()
    try:
        payload: dict[str, Any] = json.loads(body.decode("utf-8") or "{}")
    except (json.JSONDecodeError, UnicodeDecodeError) as exc:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, detail="invalid json body"
        ) from exc
    if not isinstance(payload, dict):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, detail="invalid notification")

    password = _tbank_notify_password(settings)
    if not verify_notification_token(payload, password):
        raise HTTPException(
            status.HTTP_401_UNAUTHORIZED, detail="invalid tbank notification token"
        )

    status_raw = str(payload.get("Status") or "").strip().upper()
    payment_id = payload.get("PaymentId")
    if payment_id is None or not str(payment_id).strip():
        # Token valid but missing PaymentId — ack to avoid endless retries
        logger.info("tbank webhook ack without PaymentId status=%s", status_raw)
        return PlainTextResponse("OK", status_code=200)

    psp_payment_id = str(payment_id).strip()
    if status_raw in TBANK_CONFIRM_STATUSES:
        amount_raw = payload.get("Amount")
        amount_minor: int | None = None
        if amount_raw is not None:
            try:
                amount_minor = int(amount_raw)
            except (TypeError, ValueError):
                amount_minor = None
        try:
            await payments_svc.confirm_payment(
                session,
                psp_payment_id=psp_payment_id,
                idempotency_key=f"tbank-notify:{psp_payment_id}",
                amount_minor=amount_minor,
                actor_id="tbank-webhook",
            )
            await session.commit()
        except payments_svc.NotFoundError:
            # Unknown PaymentId — still OK so PSP does not hammer; reconcile later
            logger.info(
                "tbank webhook confirm skipped unknown payment_id status=%s",
                status_raw,
            )
            await session.rollback()
        except payments_svc.ValidationError as exc:
            logger.warning("tbank webhook confirm validation failed: %s", exc)
            await session.rollback()
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST, detail="invalid notification payload"
            ) from exc
    else:
        logger.info(
            "tbank webhook ack non-confirm status=%s payment_id=%s",
            status_raw,
            psp_payment_id,
        )

    return PlainTextResponse("OK", status_code=200)
