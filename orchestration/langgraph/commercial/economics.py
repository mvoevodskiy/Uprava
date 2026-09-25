"""Economics + scale/pivot/close proposal stage (§15.1 / D-21)."""

from __future__ import annotations

import logging
import uuid
from typing import Any

from apps.api.settings import Settings
from orchestration.runtime.service import gateway_as_task_agent
from storage.db.session import get_session_factory

logger = logging.getLogger(__name__)


async def run_economics(
    *,
    agent_id: str,
    task_run_id: str,
    settings: Settings,
) -> dict[str, Any]:
    """Fetch commercial AI cost aggregate via Gateway (never recompute in graph)."""
    aid = uuid.UUID(agent_id)
    factory = get_session_factory()
    async with factory() as session:
        result = await gateway_as_task_agent(
            session=session,
            agent_id=aid,
            tool_id="economics.commercial_ai_cost.get",
            payload={},
            settings=settings,
            idempotency_key=f"commercial-econ-{task_run_id}",
        )
    status = getattr(result, "status", None)
    body = getattr(result, "result", None) or {}
    if not isinstance(body, dict):
        body = {"raw": body}
    return {
        "stage": "ECONOMICS",
        "economics": body,
        "last_gateway_status": status or "",
    }


def recommend_scale_pivot_close(
    *,
    economics: dict[str, Any] | None,
) -> dict[str, Any]:
    """Emit scale|pivot|close proposal recommendation (Approval-gated later / 07-13)."""
    eco = economics or {}
    breach = eco.get("breach")
    ratio = eco.get("ratio")
    if breach is True:
        proposal_type = "close"
    elif ratio is None:
        proposal_type = "pivot"
    else:
        proposal_type = "scale"
    return {
        "stage": "SCALE_REVIEW",
        "scale_proposal": {
            "type": proposal_type,
            "types_available": ["scale", "pivot", "close", "pause"],
            "requires_owner_approval": True,
            "rationale": "economics stage recommendation",
        },
    }
