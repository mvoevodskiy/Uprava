"""Retired Approvals JSON — /approvals/* → 410 Gone (D-35).

Use Gateway tools: approval.list / approval.get / approval.approve / approval.reject.
"""

from __future__ import annotations

from fastapi import APIRouter, Request

from apps.api.routes.gone import raise_gone

router = APIRouter(prefix="/approvals", tags=["approvals"])


@router.get("")
@router.get("/")
async def list_approvals_gone() -> None:
    raise_gone(tool_hint="approval.list")


@router.get("/{approval_id}")
async def get_approval_gone(approval_id: str) -> None:
    raise_gone(tool_hint="approval.get")


@router.post("/{approval_id}/approve")
async def approve_approval_gone(approval_id: str, _request: Request) -> None:
    raise_gone(tool_hint="approval.approve")


@router.post("/{approval_id}/reject")
async def reject_approval_gone(approval_id: str, _request: Request) -> None:
    raise_gone(tool_hint="approval.reject")
