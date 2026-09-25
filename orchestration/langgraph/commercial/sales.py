"""Sales subgraph: outbound via Gateway channel tools only (D-14 / T-07-07-EXFIL).

Never call raw channel HTTP clients from the orchestrator — only Gateway tools:
avito.send / web.publish / marketplace.send / social.send / telegram.send / vk.send.
"""

from __future__ import annotations

import logging
import uuid
from typing import Any

from apps.api.settings import Settings
from orchestration.runtime.service import gateway_as_task_agent
from storage.db.session import get_session_factory

logger = logging.getLogger(__name__)

# Stable §16 + messenger tool ids (Gateway-only).
SALES_TOOL_BY_CHANNEL: dict[str, str] = {
    "telegram": "telegram.send",
    "vk": "vk.send",
    "avito": "avito.send",
    "web": "web.publish",
    "marketplace": "marketplace.send",
    "social": "social.send",
}


async def _gw(
    *,
    agent_id: uuid.UUID,
    tool_id: str,
    payload: dict[str, Any],
    settings: Settings,
    idempotency_key: str,
) -> Any:
    factory = get_session_factory()
    async with factory() as session:
        return await gateway_as_task_agent(
            session=session,
            agent_id=agent_id,
            tool_id=tool_id,
            payload=payload,
            settings=settings,
            idempotency_key=idempotency_key,
        )


async def run_sales(
    *,
    agent_id: str,
    task_run_id: str,
    settings: Settings,
    sales_messages: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Dispatch limited outbound sales through Gateway tools.

    Each message: ``{channel, peer_id|chat_id|slug, text, ...}``.
    Empty list → no side effects (dry graph path still records stage).
    """
    aid = uuid.UUID(agent_id)
    messages = list(sales_messages or [])
    results: list[dict[str, Any]] = []
    if not messages:
        return {
            "stage": "SALES",
            "sales_results": [],
            "sales_skipped": True,
        }

    for idx, msg in enumerate(messages):
        channel = str(msg.get("channel") or "").strip().lower()
        tool_id = SALES_TOOL_BY_CHANNEL.get(channel)
        if not tool_id:
            results.append(
                {
                    "channel": channel,
                    "status": "denied",
                    "error": f"unknown sales channel {channel!r}",
                }
            )
            continue
        payload = {
            k: v
            for k, v in msg.items()
            if k != "channel" and v is not None
        }
        if "text" not in payload:
            payload["text"] = str(msg.get("text") or "commercial outbound")
        result = await _gw(
            agent_id=aid,
            tool_id=tool_id,
            payload=payload,
            settings=settings,
            idempotency_key=f"commercial-sales-{task_run_id}-{channel}-{idx}",
        )
        status = getattr(result, "status", None)
        body = getattr(result, "result", None)
        results.append(
            {
                "channel": channel,
                "tool_id": tool_id,
                "status": status,
                "result": body if isinstance(body, dict) else {"raw": body},
                "message": getattr(result, "message", None),
            }
        )

    return {
        "stage": "SALES",
        "sales_results": results,
        "sales_skipped": False,
    }
