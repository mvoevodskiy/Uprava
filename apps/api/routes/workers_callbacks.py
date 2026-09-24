"""Workers → Core allowlisted callbacks (D-04).

Only job status + artifact notify. Requires job-scoped Bearer token
(SHA-256 hashed at rest in Job.meta). Does NOT expand Gateway-as-Agent.
Never updates Task status — Core job row only.
"""

from __future__ import annotations

import hashlib
import secrets
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Security, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from storage.db.models import Job
from storage.db.session import get_session

router = APIRouter(prefix="/v1/workers", tags=["workers-callbacks"])
_bearer = HTTPBearer(auto_error=False)

_ALLOWED_STATUSES = frozenset(
    {"QUEUED", "RUNNING", "SUCCEEDED", "FAILED", "CANCELLED", "ORPHANED"}
)
_TERMINAL = frozenset({"SUCCEEDED", "FAILED", "CANCELLED", "ORPHANED"})


def hash_job_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def mint_job_token() -> str:
    """Opaque job-scoped callback token (return once; store hash only)."""
    return secrets.token_urlsafe(32)


class JobStatusBody(BaseModel):
    status: str
    meta: dict[str, Any] = Field(default_factory=dict)


class ArtifactNotifyBody(BaseModel):
    key: str
    artifact_id: str | None = None
    size_bytes: int | None = None
    meta: dict[str, Any] = Field(default_factory=dict)


def _parse_job_id(job_id: str) -> UUID:
    try:
        return UUID(job_id)
    except ValueError as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "invalid job_id") from exc


async def _require_job_token(
    job_id: str,
    credentials: HTTPAuthorizationCredentials | None,
    session: AsyncSession,
) -> Job:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "job token required")
    jid = _parse_job_id(job_id)
    result = await session.execute(select(Job).where(Job.id == jid))
    job = result.scalar_one_or_none()
    if job is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "invalid job token")
    expected = (job.meta or {}).get("callback_token_hash")
    if not expected or not isinstance(expected, str):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "invalid job token")
    provided = hash_job_token(credentials.credentials)
    if not secrets.compare_digest(provided, expected):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "invalid job token")
    return job


@router.post("/jobs/{job_id}/status")
async def workers_job_status(
    job_id: str,
    body: JobStatusBody,
    credentials: HTTPAuthorizationCredentials | None = Security(_bearer),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    """Allowlisted job status callback — updates core.jobs only."""
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "job token required")
    job = await _require_job_token(job_id, credentials, session)
    status_value = body.status.upper()
    if status_value not in _ALLOWED_STATUSES:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "invalid status")
    job.status = status_value
    if status_value in _TERMINAL:
        job.terminal_at = datetime.now(UTC)
    meta = dict(job.meta or {})
    if body.meta:
        meta.update(body.meta)
    job.meta = meta
    await session.flush()

    if status_value in _TERMINAL:
        # Best-effort COST-01 — never fail the callback (D-27/D-28 / T-05-COST).
        try:
            from domain.tools.executors.coding import (
                _initiative_id_for_task,
                _job_elapsed_seconds,
            )
            from llm.accounting.writer import record_worker_cost
            from storage.db.models import Task

            task = await session.get(Task, job.task_id)
            if task is not None:
                initiative_id = await _initiative_id_for_task(session, task)
                if initiative_id is not None:
                    await record_worker_cost(
                        session,
                        initiative_id=initiative_id,
                        task_id=job.task_id,
                        class_name=str(job.profile or "coding_default"),
                        elapsed_seconds=_job_elapsed_seconds(job),
                        actor_id="worker-callback",
                        kind="worker",
                        terminal_status=status_value,
                        actor_type="agent",
                        commit=False,
                    )
        except Exception:
            # Defensive: never forge SUCCEEDED / fail status callback on cost errors.
            pass

    await session.commit()
    return {"id": str(job.id), "status": job.status}


@router.post("/jobs/{job_id}/artifacts")
async def workers_job_artifact_notify(
    job_id: str,
    body: ArtifactNotifyBody,
    credentials: HTTPAuthorizationCredentials | None = Security(_bearer),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    """Allowlisted artifact notify — records refs in Job.meta (blob store is D-14)."""
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "job token required")
    job = await _require_job_token(job_id, credentials, session)
    meta = dict(job.meta or {})
    arts = list(meta.get("artifacts") or [])
    arts.append(
        {
            "key": body.key,
            "artifact_id": body.artifact_id,
            "size_bytes": body.size_bytes,
            **(body.meta or {}),
        }
    )
    meta["artifacts"] = arts
    job.meta = meta
    await session.commit()
    return {"id": str(job.id), "artifacts": arts}
