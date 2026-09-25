"""Opportunity discovery + cheap filter stage (Bootstrap §29 / D-01)."""

from __future__ import annotations

import logging
import uuid
from typing import Any

from apps.api.settings import Settings
from llm.gateway import client as llm_client
from storage.db.models import Project, Task
from storage.db.session import get_session_factory

logger = logging.getLogger(__name__)


async def run_opportunity(
    *,
    task_id: str,
    agent_id: str,
    thesis: str,
    settings: Settings,
) -> dict[str, Any]:
    """Discover / score an opportunity candidate (LiteLLM; mock-friendly)."""
    tid = uuid.UUID(task_id)
    aid = uuid.UUID(agent_id)
    factory = get_session_factory()
    initiative_id = None
    async with factory() as session:
        task = await session.get(Task, tid)
        if task is not None:
            project = await session.get(Project, task.project_id)
            if project is not None:
                initiative_id = project.initiative_id
        prompt = (
            thesis.strip()
            if thesis and thesis.strip()
            else f"Find a commercial opportunity for task {task_id}"
        )
        resp = await llm_client.acompletion(
            model="research-cheap",
            messages=[
                {
                    "role": "system",
                    "content": "You are an opportunity scout. Return a short opportunity thesis.",
                },
                {"role": "user", "content": prompt},
            ],
            session=session,
            initiative_id=initiative_id,
            task_id=tid,
            actor_id=str(aid),
            actor_type="agent",
            commit=True,
            settings=settings,
            mock_response="opportunity: B2B automation niche",
        )
    content = ""
    try:
        content = str(resp.choices[0].message.content or "")
    except Exception:
        content = str(resp)
    return {
        "opportunity_candidate": content,
        "stage": "OPPORTUNITY",
        "opportunity_skipped": False,
    }


async def run_cheap_filter(
    *,
    opportunity_candidate: str,
) -> dict[str, Any]:
    """Cheap filter: drop empty / trivial candidates."""
    text = (opportunity_candidate or "").strip()
    if not text:
        return {
            "cheap_filter_passed": False,
            "error": "opportunity cheap filter rejected empty candidate",
            "stage": "CHEAP_FILTER",
        }
    return {
        "cheap_filter_passed": True,
        "stage": "CHEAP_FILTER",
    }
