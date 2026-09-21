"""Retired Initiatives / economics Owner JSON → 410 Gone (PLT-03 / SPEC req 5).

Use Gateway tools: initiative.*, cost.*, pipeline_profile.list,
economics.commercial_ai_cost.get, project.link_initiative, project.economics.update.
"""

from __future__ import annotations

from fastapi import APIRouter, Request

from apps.api.routes.gone import raise_gone

router = APIRouter(tags=["initiatives"])


@router.get("/pipeline-profiles")
async def pipeline_profiles_gone() -> None:
    raise_gone(tool_hint="pipeline_profile.list")


@router.post("/initiatives")
async def post_initiative_gone(_request: Request) -> None:
    raise_gone(tool_hint="initiative.create")


@router.get("/initiatives")
async def list_initiatives_gone() -> None:
    raise_gone(tool_hint="initiative.list")


@router.get("/initiatives/{initiative_id}")
async def get_initiative_gone(initiative_id: str) -> None:
    raise_gone(tool_hint="initiative.get")


@router.patch("/initiatives/{initiative_id}")
async def patch_initiative_gone(initiative_id: str, _request: Request) -> None:
    raise_gone(tool_hint="initiative.update")


@router.post("/initiatives/{initiative_id}/profile")
async def profile_assign_gone(initiative_id: str, _request: Request) -> None:
    raise_gone(tool_hint="initiative.profile.assign")


@router.patch("/initiatives/{initiative_id}/stages/{stage_id}")
async def stage_toggle_gone(
    initiative_id: str, stage_id: str, _request: Request
) -> None:
    raise_gone(tool_hint="initiative.stage.toggle")


@router.post("/initiatives/{initiative_id}/costs")
async def post_costs_gone(initiative_id: str, _request: Request) -> None:
    raise_gone(tool_hint="cost.create")


@router.get("/initiatives/{initiative_id}/costs")
async def list_costs_gone(initiative_id: str) -> None:
    raise_gone(tool_hint="cost.list")


@router.get("/initiatives/{initiative_id}/tasks")
async def list_initiative_tasks_gone(initiative_id: str) -> None:
    raise_gone(tool_hint="task.list")


@router.get("/economics/commercial-ai-cost")
async def economics_gone() -> None:
    raise_gone(tool_hint="economics.commercial_ai_cost.get")


@router.patch("/projects/{project_id}/link-initiative")
async def link_initiative_gone(project_id: str, _request: Request) -> None:
    raise_gone(tool_hint="project.link_initiative")


@router.patch("/projects/{project_id}/economics")
async def project_economics_gone(project_id: str, _request: Request) -> None:
    raise_gone(tool_hint="project.economics.update")
