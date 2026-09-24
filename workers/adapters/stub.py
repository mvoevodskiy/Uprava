"""Deterministic stub CodingRuntime — CI path without LLM (D-08 / D-40).

collect_artifacts uploads via Core scoped URL when core_base_url is set (D-14 / Task 3).
Never writes Core Task status (SoT stays on Core job row via callbacks).
"""

from __future__ import annotations

import logging
from typing import Any

import httpx

from workers.adapters.protocol import ArtifactRef, CodingHandle, CodingRuntimeError

logger = logging.getLogger(__name__)

_FIXTURE_BLOB = b'{"fixture": true, "adapter": "stub"}\n'


class StubCodingRuntime:
    """Returns SUCCEEDED + dummy branch/MR metadata without LLM or Podman."""

    def __init__(
        self,
        *,
        core_base_url: str | None = None,
        job_token: str | None = None,
        http: httpx.AsyncClient | None = None,
    ) -> None:
        self._core_base_url = (core_base_url or "").rstrip("/")
        self._job_token = job_token
        self._http = http
        self._jobs: dict[str, CodingHandle] = {}

    async def start(self, job: dict[str, Any]) -> CodingHandle:
        job_id = str(job.get("id") or job.get("job_id") or "")
        if not job_id:
            raise CodingRuntimeError("job_id_required", "job.id is required")
        handle = CodingHandle(
            job_id=job_id,
            status="SUCCEEDED",
            branch=f"job/{job_id}",
            mr_iid=1,
            message="stub adapter completed without LLM",
            detail={"adapter": "stub", "fixture": True},
        )
        self._jobs[job_id] = handle
        return handle

    async def cancel(self, job_id: str) -> None:
        handle = self._jobs.get(job_id)
        if handle is not None:
            handle.status = "CANCELLED"

    async def collect_artifacts(self, job_id: str) -> list[ArtifactRef]:
        """Upload fixture blob via Core /artifacts/presign when configured.

        Without core_base_url returns an empty list (Task 3 wires upload).
        """
        if not self._core_base_url:
            return []
        headers = {}
        if self._job_token:
            headers["Authorization"] = f"Bearer {self._job_token}"
        owns_client = self._http is None
        client = self._http or httpx.AsyncClient(base_url=self._core_base_url, timeout=30.0)
        try:
            key = "stub-result.json"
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
            # Relative upload URLs stay on Core
            put = await client.put(
                upload_url,
                headers={**headers, "Content-Type": "application/octet-stream"},
                content=_FIXTURE_BLOB,
            )
            if put.status_code >= 400:
                raise CodingRuntimeError(
                    "upload_failed",
                    f"upload HTTP {put.status_code}: {put.text}",
                )
            # Notify Core artifact callback (allowlisted)
            await client.post(
                f"/v1/workers/jobs/{job_id}/artifacts",
                headers=headers,
                json={"key": key, "artifact_id": artifact_id, "size_bytes": len(_FIXTURE_BLOB)},
            )
            return [
                ArtifactRef(
                    job_id=job_id,
                    key=key,
                    artifact_id=str(artifact_id) if artifact_id else None,
                    size_bytes=len(_FIXTURE_BLOB),
                )
            ]
        finally:
            if owns_client:
                await client.aclose()
