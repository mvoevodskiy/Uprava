"""Retired PEP entry — POST /actions/request → 410 Gone (D-35 / SPEC req 7).

§22 / approval-gated actions go through POST /v1/gateway/execute only.
"""

from __future__ import annotations

from fastapi import APIRouter, Request

from apps.api.routes.gone import raise_gone

router = APIRouter(tags=["actions"])


@router.post("/actions/request")
async def post_action_request(_request: Request) -> None:
    """Hard 410 — no thin-proxy dual-run (T-04-02)."""
    raise_gone(tool_hint="use Gateway tool_id matching §22 action_type")
