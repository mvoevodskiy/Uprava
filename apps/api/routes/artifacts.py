"""Scoped artifact put/get/presign API (D-14).

Auth: job-scoped Bearer (same hash as workers callbacks) for the target job_id.
Owner Bearer also allowed for ops GET. Upload PUT uses single-use presign token.
"""

from __future__ import annotations

import secrets
from functools import lru_cache
from pathlib import Path
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response, Security, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.routes.workers_callbacks import hash_job_token
from apps.api.services.artifact_store import ArtifactStoreError, LocalVolumeArtifactStore
from apps.api.settings import Settings, get_settings
from storage.db.models import Job
from storage.db.session import get_session

router = APIRouter(prefix="/v1/artifacts", tags=["artifacts"])
_bearer = HTTPBearer(auto_error=False)

# Process-local store instances keyed by (root, ttl) — cleared when settings change in tests.
_STORES: dict[tuple[str, int], LocalVolumeArtifactStore] = {}


class PresignBody(BaseModel):
    job_id: str
    key: str


def get_artifact_store(settings: Settings = Depends(get_settings)) -> LocalVolumeArtifactStore:
    key = (settings.artifacts_root, settings.artifacts_presign_ttl_sec)
    store = _STORES.get(key)
    if store is None:
        store = LocalVolumeArtifactStore(
            Path(settings.artifacts_root),
            presign_ttl_sec=settings.artifacts_presign_ttl_sec,
        )
        _STORES[key] = store
    return store


def _parse_uuid(value: str, field: str = "id") -> UUID:
    try:
        return UUID(value)
    except ValueError as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"invalid {field}") from exc


async def _job_for_token(
    job_id: str,
    credentials: HTTPAuthorizationCredentials | None,
    session: AsyncSession,
    settings: Settings,
) -> Job | None:
    """Return Job if Bearer is job token for job_id, or Owner token (ops)."""
    if credentials is None or credentials.scheme.lower() != "bearer":
        return None
    token = credentials.credentials
    if settings.owner_api_token and secrets.compare_digest(token, settings.owner_api_token):
        # Owner — load job if exists
        jid = _parse_uuid(job_id, "job_id")
        result = await session.execute(select(Job).where(Job.id == jid))
        return result.scalar_one_or_none()
    jid = _parse_uuid(job_id, "job_id")
    result = await session.execute(select(Job).where(Job.id == jid))
    job = result.scalar_one_or_none()
    if job is None:
        return None
    expected = (job.meta or {}).get("callback_token_hash")
    if not expected or not isinstance(expected, str):
        return None
    if not secrets.compare_digest(hash_job_token(token), expected):
        return None
    return job


@router.post("/presign")
async def artifacts_presign(
    body: PresignBody,
    credentials: HTTPAuthorizationCredentials | None = Security(_bearer),
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
    store: LocalVolumeArtifactStore = Depends(get_artifact_store),
) -> dict[str, Any]:
    if credentials is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Bearer token required")
    job = await _job_for_token(body.job_id, credentials, session, settings)
    if job is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "invalid credentials for job")
    try:
        result = store.presign(job_id=str(job.id), key=body.key)
    except ArtifactStoreError as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, exc.message) from exc
    return {
        "artifact_id": result.artifact_id,
        "upload_url": result.upload_url,
        "expires_at": result.expires_at,
        "job_id": result.job_id,
        "key": result.key,
    }


@router.put("/upload/{upload_token}")
async def artifacts_upload(
    upload_token: str,
    request: Request,
    store: LocalVolumeArtifactStore = Depends(get_artifact_store),
) -> dict[str, Any]:
    data = await request.body()
    try:
        meta = store.put_via_token(upload_token, data)
    except ArtifactStoreError as exc:
        code = (
            status.HTTP_401_UNAUTHORIZED
            if exc.code in {"invalid_token", "token_expired"}
            else status.HTTP_400_BAD_REQUEST
        )
        raise HTTPException(code, exc.message) from exc
    return {
        "artifact_id": meta.artifact_id,
        "job_id": meta.job_id,
        "key": meta.key,
        "size_bytes": meta.size_bytes,
        "sha256": meta.sha256,
    }


@router.get("/{artifact_id}")
async def artifacts_get(
    artifact_id: str,
    credentials: HTTPAuthorizationCredentials | None = Security(_bearer),
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
    store: LocalVolumeArtifactStore = Depends(get_artifact_store),
) -> Response:
    if credentials is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Bearer token required")
    try:
        data, meta = store.get(artifact_id)
    except ArtifactStoreError as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, exc.message) from exc
    job = await _job_for_token(meta.job_id, credentials, session, settings)
    if job is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "invalid credentials for artifact")
    return Response(content=data, media_type="application/octet-stream")
