"""Worker Controller FastAPI — Tech Spec §30 / D-01..D-06 / D-37 / D-38.

Separate process on uprava-workers. Core uses thin httpx client only.
Never mounts Podman/docker socket on Core; never writes Task SoT status.
"""

from __future__ import annotations

import logging
import os
import secrets
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from uuid import uuid4

from fastapi import Depends, FastAPI, HTTPException, Security, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field

from workers.controller.leases import Lease, orphan_after_sec
from workers.controller.podman_runtime import Runtime, build_runtime, sanitize_job_env
from workers.controller.profiles import ProfileError, SandboxProfile, load_profile
from workers.sandbox.path_guard import (
    PathGuardError,
    assert_safe_project_local_path,
    orch_home_from_env,
    workspaces_root_from_env,
)

logger = logging.getLogger(__name__)

_bearer = HTTPBearer(auto_error=False)

_REPO_ROOT = Path(__file__).resolve().parents[2]
_DEFAULT_PROFILES = _REPO_ROOT / "workers" / "sandbox" / "profiles"


def _service_token() -> str:
    return os.environ.get("WC_SERVICE_TOKEN", "").strip()


def _max_concurrent() -> int:
    return int(os.environ.get("WC_MAX_CONCURRENT", "3"))


def _profiles_dir() -> Path:
    raw = os.environ.get("WC_PROFILES_DIR", "").strip()
    return Path(raw) if raw else _DEFAULT_PROFILES


class CreateJobRequest(BaseModel):
    profile: str = "coding_default"
    adapter: str = "stub"
    env: dict[str, str] = Field(default_factory=dict)
    meta: dict[str, Any] = Field(default_factory=dict)
    image: str | None = None


class JobView(BaseModel):
    id: str
    status: str
    profile: str
    adapter: str
    meta: dict[str, Any] = Field(default_factory=dict)


@dataclass
class JobRecord:
    id: str
    status: str
    profile: str
    adapter: str
    meta: dict[str, Any] = field(default_factory=dict)


@dataclass
class WcState:
    runtime: Runtime
    jobs: dict[str, JobRecord] = field(default_factory=dict)
    leases: dict[str, Lease] = field(default_factory=dict)
    profiles_dir: Path = field(default_factory=_profiles_dir)

    def active_count(self) -> int:
        return sum(1 for j in self.jobs.values() if j.status in {"QUEUED", "RUNNING"})

    async def sweep_orphans(self) -> list[str]:
        orphaned: list[str] = []
        for job_id, lease in list(self.leases.items()):
            if not lease.is_orphan():
                continue
            job = self.jobs.get(job_id)
            if job is None or job.status not in {"QUEUED", "RUNNING"}:
                continue
            self.runtime.cleanup(job_id)
            job.status = "ORPHANED"
            lease.status = "ORPHANED"
            orphaned.append(job_id)
            logger.warning("orphaned job=%s after %.0fs without heartbeat", job_id, orphan_after_sec())
        return orphaned


def create_state() -> WcState:
    return WcState(runtime=build_runtime())


async def require_wc_token(
    credentials: HTTPAuthorizationCredentials | None = Security(_bearer),
) -> str:
    expected = _service_token()
    if not expected:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            "WC_SERVICE_TOKEN not configured",
        )
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Bearer token required")
    if not secrets.compare_digest(credentials.credentials, expected):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid token")
    return "wc"


def create_app(*, state: WcState | None = None) -> FastAPI:
    app = FastAPI(title="Uprava Worker Controller", version="05-07")
    wc_state = state or create_state()
    app.state.wc_state = wc_state

    @app.get("/health/ready")
    async def health_ready(_: str = Depends(require_wc_token)) -> dict[str, str]:
        return {"status": "ready"}

    @app.post("/jobs", status_code=status.HTTP_201_CREATED)
    async def create_job(
        body: CreateJobRequest,
        _: str = Depends(require_wc_token),
    ) -> JobView:
        st: WcState = app.state.wc_state
        if st.active_count() >= _max_concurrent():
            raise HTTPException(
                status.HTTP_429_TOO_MANY_REQUESTS,
                f"max concurrent coding jobs is {_max_concurrent()} (D-38)",
            )
        try:
            profile: SandboxProfile = load_profile(st.profiles_dir, body.profile)
        except ProfileError as exc:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, f"{exc.code}: {exc.message}") from exc

        job_id = str(uuid4())
        # Strip DB/secrets before runtime (defense in depth)
        clean_env = sanitize_job_env(body.env)
        # D-17: realpath allowlist before any workspace write / mount prep
        ws_root = workspaces_root_from_env()
        workspace_path = body.meta.get("workspace_path") or str(ws_root / job_id)
        try:
            assert_safe_project_local_path(
                str(workspace_path),
                workspaces_root=ws_root,
                orch_home=orch_home_from_env(),
            )
        except PathGuardError as exc:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, str(exc)) from exc
        try:
            st.runtime.start(job_id, profile, env=clean_env, image=body.image)
        except Exception as exc:
            logger.exception("runtime start failed job=%s", job_id)
            raise HTTPException(status.HTTP_500_INTERNAL_SERVER_ERROR, str(exc)) from exc

        record = JobRecord(
            id=job_id,
            status="RUNNING",
            profile=body.profile,
            adapter=body.adapter,
            meta=dict(body.meta),
        )
        st.jobs[job_id] = record
        st.leases[job_id] = Lease(job_id=job_id, status="RUNNING")
        return JobView(
            id=record.id,
            status=record.status,
            profile=record.profile,
            adapter=record.adapter,
            meta=record.meta,
        )

    @app.get("/jobs/{job_id}")
    async def get_job(job_id: str, _: str = Depends(require_wc_token)) -> JobView:
        st: WcState = app.state.wc_state
        await st.sweep_orphans()
        record = st.jobs.get(job_id)
        if record is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "job not found")
        return JobView(
            id=record.id,
            status=record.status,
            profile=record.profile,
            adapter=record.adapter,
            meta=record.meta,
        )

    @app.post("/jobs/{job_id}/heartbeat")
    async def heartbeat(job_id: str, _: str = Depends(require_wc_token)) -> dict[str, str]:
        st: WcState = app.state.wc_state
        record = st.jobs.get(job_id)
        lease = st.leases.get(job_id)
        if record is None or lease is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "job not found")
        if record.status not in {"QUEUED", "RUNNING"}:
            raise HTTPException(status.HTTP_409_CONFLICT, f"job is {record.status}")
        lease.touch()
        return {"status": record.status, "id": job_id}

    @app.post("/jobs/{job_id}/cancel")
    async def cancel_job(job_id: str, _: str = Depends(require_wc_token)) -> JobView:
        st: WcState = app.state.wc_state
        record = st.jobs.get(job_id)
        if record is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "job not found")
        st.runtime.cleanup(job_id)
        record.status = "CANCELLED"
        lease = st.leases.get(job_id)
        if lease is not None:
            lease.status = "CANCELLED"
        return JobView(
            id=record.id,
            status=record.status,
            profile=record.profile,
            adapter=record.adapter,
            meta=record.meta,
        )

    return app


app = create_app()


def run() -> None:
    import uvicorn

    host = os.environ.get("WC_HOST", "0.0.0.0")
    port = int(os.environ.get("WC_PORT", os.environ.get("UPRAVA_WC_LISTEN_PORT", "8443")))
    uvicorn.run("workers.controller.api:app", host=host, port=port, reload=False)
