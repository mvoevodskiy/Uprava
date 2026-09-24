"""Public messenger webhooks — platform secret only, no Owner Bearer (D-02 / Pitfall 4).

EDGE paths:
  https://uprava-dev.mp.aaa0.ru/v1/webhooks/telegram
  https://uprava-dev.mp.aaa0.ru/v1/webhooks/vk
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
from integrations.channels.telegram import TelegramAdapter
from integrations.channels.vk import VkAdapter
from storage.db.session import get_session

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/v1/webhooks", tags=["webhooks"])


def _headers_dict(request: Request) -> dict[str, str]:
    return {k: v for k, v in request.headers.items()}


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
