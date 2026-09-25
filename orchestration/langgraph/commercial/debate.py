"""Debate role nodes: Advocate / Critic / CFO / CTO (D-06)."""

from __future__ import annotations

import logging
import uuid
from typing import Any

from apps.api.settings import Settings
from llm.gateway import client as llm_client
from storage.db.models import Project, Task
from storage.db.session import get_session_factory

logger = logging.getLogger(__name__)

_DEBATE_ROLES: tuple[tuple[str, str], ...] = (
    ("Advocate", "Argue for investing; emphasize upside and differentiation."),
    ("Critic", "Argue against; stress failure modes and weak evidence."),
    ("CFO", "Assess budget, payback, AI cost ratio risk, and capital efficiency."),
    ("CTO", "Assess build feasibility, delivery risk, and shared coding kernel reuse."),
)


async def run_debate(
    *,
    task_id: str,
    agent_id: str,
    synthesis: str,
    settings: Settings,
) -> dict[str, Any]:
    """Run Advocate/Critic/CFO/CTO role nodes as sequential LLM turns (D-06)."""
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

    context = (synthesis or "").strip() or f"Debate commercial hypothesis for {task_id}"
    transcript: list[dict[str, str]] = []
    async with factory() as session:
        for role, system in _DEBATE_ROLES:
            resp = await llm_client.acompletion(
                model="debate-role",
                messages=[
                    {"role": "system", "content": f"You are the {role}. {system}"},
                    {"role": "user", "content": context},
                ],
                session=session,
                initiative_id=initiative_id,
                task_id=tid,
                actor_id=str(aid),
                actor_type="agent",
                commit=True,
                settings=settings,
                mock_response=f"debate:{role}:ok",
            )
            content = ""
            try:
                content = str(resp.choices[0].message.content or "")
            except Exception:
                content = str(resp)
            transcript.append({"role": role, "output": content})

    roles_seen = {t["role"] for t in transcript}
    for required in ("Advocate", "Critic", "CFO", "CTO"):
        if required not in roles_seen:
            raise RuntimeError(f"debate missing role {required} (D-06)")

    return {
        "stage": "DEBATE",
        "debate_transcript": transcript,
        "debate_complete": True,
    }
