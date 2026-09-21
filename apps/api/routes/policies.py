"""Retired policies matrix JSON — /policies/matrix* → 410 Gone (PLT-03).

Use Gateway tools: policy.list / policy.always_allow / policy.revoke.
"""

from __future__ import annotations

from fastapi import APIRouter, Request

from apps.api.routes.gone import raise_gone

router = APIRouter(prefix="/policies", tags=["policies"])


@router.get("/matrix")
async def list_matrix_gone() -> None:
    raise_gone(tool_hint="policy.list")


@router.post("/matrix/promote")
async def promote_matrix_gone(_request: Request) -> None:
    raise_gone(tool_hint="policy.always_allow")


@router.post("/matrix/{action_type}/revoke")
async def revoke_matrix_gone(action_type: str) -> None:
    raise_gone(tool_hint="policy.revoke")
