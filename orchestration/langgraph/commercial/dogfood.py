"""Dogfood self-mod path — commercial loop → coding kernel → GitLab MR → Owner Approval.

D-28/D-29 / SPEC-18: no separate INTERNAL_CAPABILITY type; no auto-merge to main.
"""

from __future__ import annotations

import logging
import uuid
from typing import Any

from apps.api.settings import Settings
from orchestration.runtime.service import gateway_as_task_agent
from storage.db.models import Project, Task
from storage.db.session import get_session_factory

logger = logging.getLogger(__name__)

# Thesis markers that identify dogfood / Управа self-mod objectives (D-28).
_DOGFOOD_MARKERS = (
    "dogfood",
    "self-mod",
    "self_mod",
    "selfmod",
    "uprava",
    "управ",
)


def is_dogfood_objective(thesis: str | None) -> bool:
    """True when commercial thesis targets Управа self-mod dogfood."""
    if not thesis:
        return False
    lower = str(thesis).casefold()
    return any(m in lower for m in _DOGFOOD_MARKERS)


def assemble_dogfood_artifact(
    *,
    mr_iid: int | str | None,
    mr_url: str | None,
    initiative_id: str | None,
    task_id: str | None,
    approval_id: str | None,
    gitlab_project_id: int | str | None = None,
    job_id: str | None = None,
    merge_auto: bool = False,
) -> dict[str, Any]:
    """Build traceable dogfood acceptance record (SPEC-18).

    Fails callers' assertions when MR or Approval linkage is missing — live
    Owner accept of the MR remains UAT; CI proves the runnable path exists.
    """
    return {
        "mr_iid": mr_iid,
        "mr_url": mr_url,
        "initiative_id": initiative_id,
        "task_id": task_id,
        "approval_id": approval_id,
        "gitlab_project_id": gitlab_project_id,
        "job_id": job_id,
        # D-29: merge into main requires Owner Approval — never auto-merge.
        "auto_merge": bool(merge_auto),
        "merge_requires_owner_approval": True,
        "path": "commercial → coding kernel → GitLab MR → Owner Approval",
    }


def dogfood_artifact_complete(artifact: dict[str, Any] | None) -> bool:
    """Acceptance gate: MR + Initiative + Task + Approval must all be present."""
    if not artifact:
        return False
    required = ("mr_iid", "initiative_id", "task_id", "approval_id")
    return all(artifact.get(k) not in (None, "", 0) for k in required)


async def _initiative_id_for_task(task_id: uuid.UUID) -> str | None:
    factory = get_session_factory()
    async with factory() as session:
        task = await session.get(Task, task_id)
        if task is None:
            return None
        project = await session.get(Project, task.project_id)
        if project is None or project.initiative_id is None:
            return None
        return str(project.initiative_id)


async def run_dogfood_coding_mr(
    *,
    task_id: uuid.UUID,
    agent_id: uuid.UUID,
    task_run_id: uuid.UUID,
    settings: Settings,
    gitlab_project_id: int | str,
    mr_title: str | None = None,
    source_branch: str | None = None,
    target_branch: str = "main",
) -> dict[str, Any]:
    """Shared coding kernel: stub job + trusted MR ensure + merge.request Approval.

    Creates an opened MR on the Управа GitLab project (mocked in CI) and a
    PENDING Owner Approval for ACCEPTANCE-stage merge — does **not** call
    ``coding.merge.execute`` (no auto-merge; D-29).
    """
    factory = get_session_factory()
    title = mr_title or f"dogfood self-mod {str(task_id)[:8]}"
    branch = source_branch or f"dogfood/{str(task_run_id)[:8]}"
    initiative_id = await _initiative_id_for_task(task_id)

    async with factory() as session:
        exec_result = await gateway_as_task_agent(
            session=session,
            agent_id=agent_id,
            tool_id="coding.execute",
            payload={
                "task_id": str(task_id),
                # Omit task_run_id — commercial MemorySaver path has no TaskRun row;
                # Job.task_run_id is nullable (FK would fail on synthetic UUID).
                "adapter": "stub",
                "profile": "coding_default",
                "mr": True,
                "gitlab_project_id": gitlab_project_id,
                "source_branch": branch,
                "target_branch": target_branch,
                "mr_title": title,
                "mr_description": (
                    "Dogfood (SPEC-18 / D-28): Owner-sponsored self-mod of Управа "
                    "via commercial loop + shared coding kernel. Merge requires "
                    "Owner Approval (D-29) — no auto-merge."
                ),
            },
            settings=settings,
            idempotency_key=f"dogfood-coding-{task_run_id}",
        )
        await session.commit()

    status = getattr(exec_result, "status", None)
    body = getattr(exec_result, "result", None) or {}
    if not isinstance(body, dict):
        body = {}
    if status != "ok":
        return {
            "ok": False,
            "error": getattr(exec_result, "message", None)
            or f"coding.execute failed ({status})",
            "coding_status": status,
            "dogfood_artifact": assemble_dogfood_artifact(
                mr_iid=None,
                mr_url=None,
                initiative_id=initiative_id,
                task_id=str(task_id),
                approval_id=None,
                gitlab_project_id=gitlab_project_id,
            ),
        }

    mr_iid = body.get("mr_iid")
    mr_url = body.get("mr_url")
    job_id = body.get("job_id")
    if mr_iid is None:
        return {
            "ok": False,
            "error": "coding.execute succeeded but mr_iid missing",
            "coding_result": body,
            "dogfood_artifact": assemble_dogfood_artifact(
                mr_iid=None,
                mr_url=None,
                initiative_id=initiative_id,
                task_id=str(task_id),
                approval_id=None,
                gitlab_project_id=gitlab_project_id,
                job_id=str(job_id) if job_id else None,
            ),
        }

    async with factory() as session:
        merge_req = await gateway_as_task_agent(
            session=session,
            agent_id=agent_id,
            tool_id="coding.merge.request",
            payload={
                "task_id": str(task_id),
                "stage": "ACCEPTANCE",
                "gitlab_project_id": gitlab_project_id,
                "mr_iid": int(mr_iid),
            },
            settings=settings,
            idempotency_key=f"dogfood-merge-req-{task_run_id}",
        )
        await session.commit()

    req_status = getattr(merge_req, "status", None)
    req_body = getattr(merge_req, "result", None) or {}
    if not isinstance(req_body, dict):
        req_body = {}
    approval_id = req_body.get("approval_id") if req_status == "ok" else None

    artifact = assemble_dogfood_artifact(
        mr_iid=mr_iid,
        mr_url=mr_url,
        initiative_id=initiative_id,
        task_id=str(task_id),
        approval_id=str(approval_id) if approval_id else None,
        gitlab_project_id=gitlab_project_id,
        job_id=str(job_id) if job_id else None,
        merge_auto=False,
    )
    return {
        "ok": dogfood_artifact_complete(artifact),
        "coding_result": body,
        "merge_request_result": req_body,
        "dogfood_artifact": artifact,
        "auto_merge": False,
    }
