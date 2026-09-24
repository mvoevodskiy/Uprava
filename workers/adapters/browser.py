"""Browser CodingRuntime — Playwright+Chromium sandbox profile (D-15).

CI uses MockRuntime (no image pull). Live path: WC_RUNTIME=podman + browser_default.
collect_artifacts uploads pass/fail report via Core D-14 presign — not local FS SoT.
"""

from __future__ import annotations

import json
import logging
import os
from pathlib import Path
from typing import Any

import httpx

from workers.adapters.protocol import ArtifactRef, CodingHandle, CodingRuntimeError
from workers.controller.podman_runtime import Runtime, sanitize_job_env
from workers.controller.profiles import ProfileError, load_profile

logger = logging.getLogger(__name__)

PLAYWRIGHT_IMAGE = "mcr.microsoft.com/playwright:v1.48.0-jammy"

_REPO_ROOT = Path(__file__).resolve().parents[2]
_DEFAULT_PROFILES = _REPO_ROOT / "workers" / "sandbox" / "profiles"


class BrowserRuntime:
    """CodingRuntime for browser_default Playwright jobs."""

    image = PLAYWRIGHT_IMAGE

    def __init__(
        self,
        *,
        core_base_url: str | None = None,
        job_token: str | None = None,
        http: httpx.AsyncClient | None = None,
        container_runtime: Runtime | None = None,
        profiles_dir: Path | None = None,
        profile_name: str = "browser_default",
        force_live: bool | None = None,
    ) -> None:
        self._core_base_url = (core_base_url or "").rstrip("/")
        self._job_token = job_token
        self._http = http
        self._container_runtime = container_runtime
        self._profiles_dir = profiles_dir or _DEFAULT_PROFILES
        self._profile_name = profile_name
        self._force_live = force_live
        self._jobs: dict[str, CodingHandle] = {}
        self._reports: dict[str, dict[str, Any]] = {}

    def _live(self) -> bool:
        if self._force_live is not None:
            return bool(self._force_live)
        return (
            os.environ.get("UPRAVA_BROWSER_LIVE", "").strip() == "1"
            and self._container_runtime is not None
        )

    def _target_url(self, job: dict[str, Any]) -> str:
        meta = job.get("meta") if isinstance(job.get("meta"), dict) else {}
        env = job.get("env") if isinstance(job.get("env"), dict) else {}
        return str(
            env.get("UPRAVA_BROWSER_URL")
            or meta.get("url")
            or meta.get("browser_url")
            or "about:blank"
        )

    async def start(self, job: dict[str, Any]) -> CodingHandle:
        job_id = str(job.get("id") or job.get("job_id") or "")
        if not job_id:
            raise CodingRuntimeError("job_id_required", "job.id is required")

        url = self._target_url(job)
        env = sanitize_job_env(
            {
                "UPRAVA_JOB_ID": job_id,
                "UPRAVA_BROWSER_URL": url,
            }
        )

        report: dict[str, Any] = {
            "adapter": "browser",
            "job_id": job_id,
            "url": url,
            "image": self.image,
            "ok": True,
            "mode": "mock",
        }

        if self._live():
            assert self._container_runtime is not None
            try:
                profile = load_profile(self._profiles_dir, self._profile_name)
            except ProfileError as exc:
                raise CodingRuntimeError(exc.code, exc.message) from exc
            if profile.docker_socket:
                raise CodingRuntimeError("docker_socket_forbidden", "docker_socket must be false")
            self._container_runtime.start(
                job_id,
                profile,
                env=env,
                image=str(profile.raw.get("image") or self.image),
            )
            report["mode"] = "live"
            report["ok"] = True
            handle = CodingHandle(
                job_id=job_id,
                status="RUNNING",
                message=f"browser job started for {url}",
                detail={"adapter": "browser", "url": url, "live": True},
            )
        else:
            # CI / mock: deterministic about:blank smoke without pulling Playwright
            if self._container_runtime is not None:
                try:
                    profile = load_profile(self._profiles_dir, self._profile_name)
                except ProfileError as exc:
                    raise CodingRuntimeError(exc.code, exc.message) from exc
                self._container_runtime.start(
                    job_id,
                    profile,
                    env=env,
                    image=str(profile.raw.get("image") or self.image),
                )
                # Immediate cleanup of mock container lifecycle is caller's cancel;
                # mark success after mock start (fixture smoke passed).
            report["title"] = ""
            report["mode"] = "mock"
            handle = CodingHandle(
                job_id=job_id,
                status="SUCCEEDED",
                message=f"browser smoke ok ({url})",
                detail={
                    "adapter": "browser",
                    "url": url,
                    "live": False,
                    "report": report,
                },
            )

        self._reports[job_id] = report
        self._jobs[job_id] = handle
        return handle

    async def cancel(self, job_id: str) -> None:
        handle = self._jobs.get(job_id)
        if handle is not None:
            handle.status = "CANCELLED"
        if self._container_runtime is not None:
            self._container_runtime.cancel(job_id)

    async def collect_artifacts(self, job_id: str) -> list[ArtifactRef]:
        """Upload browser pass/fail report via Core scoped upload (D-14)."""
        if not self._core_base_url:
            return []
        report = self._reports.get(job_id) or {
            "adapter": "browser",
            "job_id": job_id,
            "ok": False,
            "error": "no_report",
        }
        blob = (json.dumps(report, indent=2) + "\n").encode("utf-8")
        headers: dict[str, str] = {}
        if self._job_token:
            headers["Authorization"] = f"Bearer {self._job_token}"
        owns_client = self._http is None
        client = self._http or httpx.AsyncClient(base_url=self._core_base_url, timeout=30.0)
        try:
            key = "browser-report.json"
            presign = await client.post(
                "/v1/artifacts/presign",
                headers=headers,
                json={"job_id": job_id, "key": key},
            )
            if presign.status_code >= 400:
                raise CodingRuntimeError(
                    "presign_failed",
                    f"presign HTTP {presign.status_code}: {presign.text}",
                )
            body = presign.json()
            upload_url = body.get("upload_url") or body.get("url")
            artifact_id = body.get("artifact_id")
            if not upload_url:
                raise CodingRuntimeError("presign_invalid", "presign missing upload_url")
            put = await client.put(
                upload_url,
                headers={**headers, "Content-Type": "application/octet-stream"},
                content=blob,
            )
            if put.status_code >= 400:
                raise CodingRuntimeError(
                    "upload_failed",
                    f"upload HTTP {put.status_code}: {put.text}",
                )
            await client.post(
                f"/v1/workers/jobs/{job_id}/artifacts",
                headers=headers,
                json={"key": key, "artifact_id": artifact_id, "size_bytes": len(blob)},
            )
            return [
                ArtifactRef(
                    job_id=job_id,
                    key=key,
                    artifact_id=str(artifact_id) if artifact_id else None,
                    size_bytes=len(blob),
                )
            ]
        finally:
            if owns_client:
                await client.aclose()
