"""OpenHands CodingRuntime — per-job pinned container via LiteLLM (D-07 / D-40).

CI default remains stub. Live OH requires UPRAVA_OH_SMOKE=1 (or injected Podman
runtime). Never places cloud provider API keys or DATABASE_URL in job env
(OWNER-PREP §8 locks 3–4). Artifacts upload via Core D-14 presign — not local FS SoT.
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

OPENHANDS_IMAGE = "ghcr.io/openhands/openhands:1.16.0"

# Explicit allowlist for OH job containers (T-05-11-01 / PLT-04 / T-05-TOK).
# GITLAB_TOKEN = ephemeral Project Access Token only — never GITLAB_BOT_TOKEN.
_OH_ENV_ALLOWLIST = frozenset(
    {
        "LLM_BASE_URL",
        "LLM_API_KEY",  # job-scoped LiteLLM/Core token only — not cloud provider key
        "LLM_MODEL",
        "OPENAI_API_BASE",  # alias pointing at LiteLLM (same as LLM_BASE_URL)
        "UPRAVA_JOB_ID",
        "UPRAVA_OH_TASK",
        "UPRAVA_CORE_BASE_URL",
        "LOG_ALL_EVENTS",
        "GITLAB_TOKEN",  # ephemeral per-job forge token (D-20/D-42)
    }
)

# Cloud / host secrets that must never reach OH even if present upstream.
_PROVIDER_DENY = frozenset(
    {
        "ANTHROPIC_API_KEY",
        "OPENAI_API_KEY",
        "AZURE_OPENAI_API_KEY",
        "AZURE_API_KEY",
        "GOOGLE_API_KEY",
        "GEMINI_API_KEY",
        "AWS_SECRET_ACCESS_KEY",
        "AWS_ACCESS_KEY_ID",
        "DATABASE_URL",
        "DATABASE_URL_SYNC",
        "REDIS_URL",
        "WC_SERVICE_TOKEN",
        "OWNER_API_TOKEN",
        "DOCKER_HOST",
        "GITLAB_BOT_TOKEN",
        "GITLAB_ROOT_PASSWORD",
        "GITLAB_ROOT_TOKEN",
        "UPRAVA_GITLAB_BOT_TOKEN",
        "PRIVATE_TOKEN",
    }
)

_REPO_ROOT = Path(__file__).resolve().parents[2]
_DEFAULT_PROFILES = _REPO_ROOT / "workers" / "sandbox" / "profiles"


def live_oh_smoke_enabled() -> bool:
    """Opt-in LAN / lab smoke — never required for CI (D-40)."""
    return os.environ.get("UPRAVA_OH_SMOKE", "").strip() == "1"


def build_openhands_job_env(job: dict[str, Any]) -> dict[str, str]:
    """Inject LiteLLM/Core URL + job-scoped credentials only."""
    meta = job.get("meta") if isinstance(job.get("meta"), dict) else {}
    raw_env = job.get("env") if isinstance(job.get("env"), dict) else {}
    combined: dict[str, str] = {str(k): str(v) for k, v in raw_env.items()}

    litellm_base = (
        combined.get("LLM_BASE_URL")
        or combined.get("OPENAI_API_BASE")
        or os.environ.get("UPRAVA_LITELLM_BASE_URL")
        or os.environ.get("LITELLM_API_BASE")
        or (str(meta["litellm_base_url"]) if meta.get("litellm_base_url") else "")
    ).rstrip("/")
    job_llm_token = (
        combined.get("LLM_API_KEY")
        or os.environ.get("UPRAVA_JOB_LLM_TOKEN")
        or (str(meta["job_llm_token"]) if meta.get("job_llm_token") else "")
    )
    model = (
        combined.get("LLM_MODEL")
        or os.environ.get("UPRAVA_OH_MODEL")
        or (str(meta["llm_model"]) if meta.get("llm_model") else "openai/uprava-default")
    )
    task = (
        combined.get("UPRAVA_OH_TASK")
        or (str(meta["task"]) if meta.get("task") else None)
        or (str(job["task"]) if job.get("task") else "noop")
    )
    job_id = str(job.get("id") or job.get("job_id") or "")

    out: dict[str, str] = {
        "UPRAVA_JOB_ID": job_id,
        "UPRAVA_OH_TASK": task,
        "LLM_MODEL": model,
        "LOG_ALL_EVENTS": "true",
    }
    if litellm_base:
        out["LLM_BASE_URL"] = litellm_base
        out["OPENAI_API_BASE"] = litellm_base
    if job_llm_token:
        out["LLM_API_KEY"] = job_llm_token
    core_url = (
        combined.get("UPRAVA_CORE_BASE_URL")
        or os.environ.get("UPRAVA_CORE_BASE_URL")
        or (str(meta["core_base_url"]) if meta.get("core_base_url") else "")
    ).rstrip("/")
    if core_url:
        out["UPRAVA_CORE_BASE_URL"] = core_url

    # Defense in depth: strip then allowlist
    cleaned = sanitize_job_env(out)
    for key in list(cleaned.keys()):
        if key in _PROVIDER_DENY or key.upper() in _PROVIDER_DENY:
            cleaned.pop(key, None)
            continue
        if key not in _OH_ENV_ALLOWLIST:
            cleaned.pop(key, None)
    return cleaned


class OpenHandsRuntime:
    """CodingRuntime adapter launching pinned OpenHands per job."""

    image = OPENHANDS_IMAGE

    def __init__(
        self,
        *,
        core_base_url: str | None = None,
        job_token: str | None = None,
        http: httpx.AsyncClient | None = None,
        container_runtime: Runtime | None = None,
        profiles_dir: Path | None = None,
        profile_name: str = "openhands_default",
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
        self._job_env: dict[str, dict[str, str]] = {}

    def _should_run_live(self) -> bool:
        if self._force_live is not None:
            return self._force_live
        return live_oh_smoke_enabled() and self._container_runtime is not None

    async def start(self, job: dict[str, Any]) -> CodingHandle:
        job_id = str(job.get("id") or job.get("job_id") or "")
        if not job_id:
            raise CodingRuntimeError("job_id_required", "job.id is required")

        env = build_openhands_job_env(job)
        # Ensure no provider keys leaked into final env
        for denied in _PROVIDER_DENY:
            if denied in env:
                raise CodingRuntimeError(
                    "env_deny",
                    f"refusing to start OpenHands with forbidden env key {denied}",
                )
        self._job_env[job_id] = env

        if self._should_run_live():
            assert self._container_runtime is not None
            try:
                profile = load_profile(self._profiles_dir, self._profile_name)
            except ProfileError as exc:
                raise CodingRuntimeError(exc.code, exc.message) from exc
            # Expand shell-ish task placeholder in profile command for podman
            cmd = list(profile.raw.get("command") or [])
            expanded = [
                c.replace("$(UPRAVA_OH_TASK)", env.get("UPRAVA_OH_TASK", "noop")) for c in cmd
            ]
            profile.raw["command"] = expanded
            self._container_runtime.start(
                job_id, profile, env=env, image=profile.raw.get("image") or self.image
            )
            handle = CodingHandle(
                job_id=job_id,
                status="RUNNING",
                branch=f"job/{job_id}",
                message="openhands container started (live smoke)",
                detail={
                    "adapter": "openhands",
                    "image": self.image,
                    "live": True,
                    "env_keys": sorted(env.keys()),
                },
            )
        else:
            # Dry-run / CI path — protocol-compatible without pulling OH (D-40)
            handle = CodingHandle(
                job_id=job_id,
                status="SUCCEEDED",
                branch=f"job/{job_id}",
                mr_iid=None,
                message="openhands dry-run (set UPRAVA_OH_SMOKE=1 for live LAN smoke)",
                detail={
                    "adapter": "openhands",
                    "image": self.image,
                    "live": False,
                    "env_keys": sorted(env.keys()),
                },
            )
        self._jobs[job_id] = handle
        return handle

    async def cancel(self, job_id: str) -> None:
        handle = self._jobs.get(job_id)
        if handle is not None:
            handle.status = "CANCELLED"
        if self._container_runtime is not None:
            self._container_runtime.cancel(job_id)

    async def collect_artifacts(self, job_id: str) -> list[ArtifactRef]:
        """Upload OH result JSON via Core /artifacts/presign (D-14)."""
        if not self._core_base_url:
            return []
        blob = json.dumps(
            {
                "adapter": "openhands",
                "job_id": job_id,
                "image": self.image,
                "live": bool((self._jobs.get(job_id).detail or {}).get("live"))
                if job_id in self._jobs
                else False,
                "env_keys": sorted(self._job_env.get(job_id, {}).keys()),
            },
            indent=2,
        ).encode("utf-8") + b"\n"
        headers: dict[str, str] = {}
        if self._job_token:
            headers["Authorization"] = f"Bearer {self._job_token}"
        owns_client = self._http is None
        client = self._http or httpx.AsyncClient(base_url=self._core_base_url, timeout=30.0)
        try:
            key = "openhands-result.json"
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
