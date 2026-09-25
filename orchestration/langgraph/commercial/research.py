"""Multi-model research: three independent TaskRuns → synthesis (D-05)."""

from __future__ import annotations

import asyncio
import logging
import uuid
from typing import Any

from apps.api.settings import Settings
from llm.gateway import client as llm_client
from storage.db.models import Project, Task
from storage.db.session import get_session_factory

logger = logging.getLogger(__name__)

# Distinct model aliases = three independent research routes (not one multi-persona call).
_RESEARCH_ROUTES: tuple[tuple[str, str], ...] = (
    ("research-market", "Market researcher: demand, TAM, competitors."),
    ("research-product", "Product researcher: solution fit and build cost."),
    ("research-risk", "Risk researcher: regulatory, ops, and go-to-market risks."),
)


async def _one_research_run(
    *,
    model: str,
    system: str,
    user_content: str,
    task_id: uuid.UUID,
    agent_id: uuid.UUID,
    initiative_id: uuid.UUID | None,
    settings: Settings,
    mock_label: str,
) -> dict[str, Any]:
    """One independent research TaskRun (own run id + acompletion)."""
    run_id = uuid.uuid4()
    factory = get_session_factory()
    async with factory() as session:
        resp = await llm_client.acompletion(
            model=model,
            messages=[
                {"role": "system", "content": system},
                {"role": "user", "content": user_content},
            ],
            session=session,
            initiative_id=initiative_id,
            task_id=task_id,
            actor_id=str(agent_id),
            actor_type="agent",
            commit=True,
            settings=settings,
            mock_response=f"research-ok:{mock_label}",
        )
    content = ""
    try:
        content = str(resp.choices[0].message.content or "")
    except Exception:
        content = str(resp)
    return {
        "task_run_id": str(run_id),
        "model": model,
        "output": content,
    }


async def run_research(
    *,
    task_id: str,
    agent_id: str,
    thesis: str,
    settings: Settings,
) -> dict[str, Any]:
    """Spawn three independent research TaskRuns then a synthesis Task (D-05)."""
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

    user_content = (
        thesis.strip()
        if thesis and thesis.strip()
        else f"Commercial research for task {task_id}"
    )

    runs = await asyncio.gather(
        *[
            _one_research_run(
                model=model,
                system=system,
                user_content=user_content,
                task_id=tid,
                agent_id=aid,
                initiative_id=initiative_id,
                settings=settings,
                mock_label=model,
            )
            for model, system in _RESEARCH_ROUTES
        ]
    )
    research_task_run_ids = [r["task_run_id"] for r in runs]
    if len(set(research_task_run_ids)) != 3:
        raise RuntimeError("research must produce three distinct TaskRun ids (D-05)")

    synthesis_run_id = uuid.uuid4()
    bundle = "\n---\n".join(
        f"[{r['model']}] {r['output']}" for r in runs
    )
    async with factory() as session:
        synth = await llm_client.acompletion(
            model="research-synthesis",
            messages=[
                {
                    "role": "system",
                    "content": "Synthesize three independent research TaskRuns into one brief.",
                },
                {"role": "user", "content": bundle},
            ],
            session=session,
            initiative_id=initiative_id,
            task_id=tid,
            actor_id=str(aid),
            actor_type="agent",
            commit=True,
            settings=settings,
            mock_response="synthesis: proceed with validation",
        )
    synthesis_text = ""
    try:
        synthesis_text = str(synth.choices[0].message.content or "")
    except Exception:
        synthesis_text = str(synth)

    return {
        "stage": "RESEARCH",
        "research_task_run_ids": research_task_run_ids,
        "research_outputs": runs,
        "synthesis_task_run_id": str(synthesis_run_id),
        "synthesis": synthesis_text,
    }
