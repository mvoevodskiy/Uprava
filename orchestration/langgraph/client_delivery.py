"""CLIENT_DELIVERY LangGraph program (D-24 / CODE-01).

Mirrors OWNER_DIRECTED IMPLEMENTATION coding path: LiteLLM → optional §22 /
external read → ``coding.execute`` via Gateway with Task Agent credential →
``task.transition`` only (no Task SoT writes). Delivery-stage merge Approvals
remain Gateway tools outside this graph (05-12); AUTONOMOUS_COMMERCIAL coding
graph is deferred (Phase 7).
"""

from __future__ import annotations

import asyncio
import logging
import uuid
from typing import Any

from apps.api.settings import Settings
from orchestration.langgraph.owner_directed import run_owner_directed

logger = logging.getLogger(__name__)


async def run_client_delivery(
    *,
    task_id: uuid.UUID,
    task_run_id: uuid.UUID,
    agent_id: uuid.UUID,
    enable_external_read: bool,
    settings: Settings,
    cancel_flag: asyncio.Event,
    resume_value: Any | None = None,
    section22_tool_id: str | None = None,
    section22_payload: dict[str, Any] | None = None,
    enable_coding: bool = False,
) -> dict[str, Any]:
    """Execute CLIENT_DELIVERY graph; shared coding.execute kernel (D-24)."""
    logger.info(
        "CLIENT_DELIVERY graph start task_run_id=%s enable_coding=%s",
        task_run_id,
        enable_coding,
    )
    # Same compiled path as OWNER_DIRECTED — CODE-01 shared kernel (A6 minimal delta).
    return await run_owner_directed(
        task_id=task_id,
        task_run_id=task_run_id,
        agent_id=agent_id,
        enable_external_read=enable_external_read,
        settings=settings,
        cancel_flag=cancel_flag,
        resume_value=resume_value,
        section22_tool_id=section22_tool_id,
        section22_payload=section22_payload,
        enable_coding=enable_coding,
    )
