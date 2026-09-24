"""Container runtime for Worker Controller — Podman rootless or mock (CI).

Jobs never receive docker.sock / DATABASE_URL (D-05 / PLT-04).
"""

from __future__ import annotations

import logging
import os
import shutil
import subprocess
from dataclasses import dataclass, field
from typing import Any, Protocol

from workers.controller.profiles import SandboxProfile

logger = logging.getLogger(__name__)

# Env keys never passed into job containers (T-05-ISO / PLT-04 / T-05-11-01 / T-05-TOK).
_STRIP_ENV = frozenset(
    {
        "DATABASE_URL",
        "DATABASE_URL_SYNC",
        "REDIS_URL",
        "WC_SERVICE_TOKEN",
        "OWNER_API_TOKEN",
        "DOCKER_HOST",
        # Cloud provider keys — OH uses LLM_API_KEY = job-scoped LiteLLM token only
        "ANTHROPIC_API_KEY",
        "OPENAI_API_KEY",
        "AZURE_OPENAI_API_KEY",
        "AZURE_API_KEY",
        "GOOGLE_API_KEY",
        "GEMINI_API_KEY",
        "AWS_SECRET_ACCESS_KEY",
        "AWS_ACCESS_KEY_ID",
        # GitLab bot / root — ephemeral GITLAB_TOKEN only in job env (D-20/D-42)
        "GITLAB_BOT_TOKEN",
        "GITLAB_ROOT_PASSWORD",
        "GITLAB_ROOT_TOKEN",
        "UPRAVA_GITLAB_BOT_TOKEN",
        "PRIVATE_TOKEN",
    }
)


@dataclass(slots=True)
class ContainerHandle:
    job_id: str
    container_id: str
    mounts: list[str] = field(default_factory=list)
    env: dict[str, str] = field(default_factory=dict)
    removed: bool = False


class Runtime(Protocol):
    def start(
        self,
        job_id: str,
        profile: SandboxProfile,
        *,
        env: dict[str, str] | None = None,
        image: str | None = None,
    ) -> ContainerHandle: ...

    def cancel(self, job_id: str) -> None: ...

    def cleanup(self, job_id: str) -> None: ...

    def inspect(self, job_id: str) -> dict[str, Any] | None: ...

    def has_docker_sock_mount(self, job_id: str) -> bool: ...


def sanitize_job_env(env: dict[str, str] | None) -> dict[str, str]:
    """Strip secrets / DB URLs from job environment."""
    out: dict[str, str] = {}
    if not env:
        return out
    for key, value in env.items():
        if key.upper() in _STRIP_ENV or key in _STRIP_ENV:
            continue
        if "DATABASE" in key.upper() and "URL" in key.upper():
            continue
        out[str(key)] = str(value)
    return out


class MockRuntime:
    """In-process lifecycle for CI (WC_RUNTIME=mock)."""

    def __init__(self) -> None:
        self._jobs: dict[str, ContainerHandle] = {}

    def start(
        self,
        job_id: str,
        profile: SandboxProfile,
        *,
        env: dict[str, str] | None = None,
        image: str | None = None,
    ) -> ContainerHandle:
        if profile.docker_socket:
            raise RuntimeError("docker_socket must be false")
        clean = sanitize_job_env(env)
        handle = ContainerHandle(
            job_id=job_id,
            container_id=f"mock-{job_id}",
            mounts=[],  # never docker.sock
            env=clean,
            removed=False,
        )
        self._jobs[job_id] = handle
        return handle

    def cancel(self, job_id: str) -> None:
        self.cleanup(job_id)

    def cleanup(self, job_id: str) -> None:
        handle = self._jobs.get(job_id)
        if handle is not None:
            handle.removed = True

    def inspect(self, job_id: str) -> dict[str, Any] | None:
        handle = self._jobs.get(job_id)
        if handle is None:
            return None
        return {
            "container_id": handle.container_id,
            "mounts": list(handle.mounts),
            "env": dict(handle.env),
            "removed": handle.removed,
        }

    def has_docker_sock_mount(self, job_id: str) -> bool:
        handle = self._jobs.get(job_id)
        if handle is None:
            return False
        return any("docker.sock" in m for m in handle.mounts)


class PodmanRuntime:
    """Rootless podman run driven by sandbox profile YAML."""

    def __init__(self, *, podman_bin: str | None = None) -> None:
        self._podman = podman_bin or shutil.which("podman") or "podman"
        self._jobs: dict[str, ContainerHandle] = {}

    def start(
        self,
        job_id: str,
        profile: SandboxProfile,
        *,
        env: dict[str, str] | None = None,
        image: str | None = None,
    ) -> ContainerHandle:
        if profile.docker_socket or profile.privileged:
            raise RuntimeError("refusing privileged/docker_socket profile")
        clean = sanitize_job_env(env)
        img = (
            image
            or (str(profile.raw.get("image")) if profile.raw.get("image") else None)
            or os.environ.get("WC_JOB_IMAGE", "docker.io/library/alpine:3.20")
        )
        name = f"uprava-job-{job_id}"
        cmd = [
            self._podman,
            "run",
            "-d",
            "--name",
            name,
            "--cpus",
            str(profile.cpu_limit),
            "--memory",
            f"{profile.memory_mb}m",
            "--network",
            "slirp4netns",
            "--security-opt",
            "label=disable",
        ]
        for key, value in clean.items():
            cmd.extend(["-e", f"{key}={value}"])
        # No -v docker.sock — ever (D-05 / T-05-SBX)
        entry = profile.raw.get("command")
        if isinstance(entry, list) and entry:
            cmd.append(img)
            cmd.extend(str(x) for x in entry)
        else:
            cmd.extend([img, "sleep", str(max(profile.wall_time_sec, 1))])
        logger.info("podman start job=%s image=%s", job_id, img)
        proc = subprocess.run(cmd, check=False, capture_output=True, text=True)
        if proc.returncode != 0:
            raise RuntimeError(f"podman run failed: {proc.stderr or proc.stdout}")
        cid = (proc.stdout or "").strip() or name
        handle = ContainerHandle(
            job_id=job_id,
            container_id=cid,
            mounts=[],
            env=clean,
            removed=False,
        )
        self._jobs[job_id] = handle
        return handle

    def cancel(self, job_id: str) -> None:
        self.cleanup(job_id)

    def cleanup(self, job_id: str) -> None:
        handle = self._jobs.get(job_id)
        if handle is None:
            return
        for args in (
            [self._podman, "kill", handle.container_id],
            [self._podman, "rm", "-f", handle.container_id],
        ):
            subprocess.run(args, check=False, capture_output=True, text=True)
        handle.removed = True

    def inspect(self, job_id: str) -> dict[str, Any] | None:
        handle = self._jobs.get(job_id)
        if handle is None:
            return None
        return {
            "container_id": handle.container_id,
            "mounts": list(handle.mounts),
            "env": dict(handle.env),
            "removed": handle.removed,
        }

    def has_docker_sock_mount(self, job_id: str) -> bool:
        info = self.inspect(job_id)
        if not info:
            return False
        return any("docker.sock" in str(m) for m in info.get("mounts") or [])


def build_runtime(kind: str | None = None) -> Runtime:
    mode = (kind or os.environ.get("WC_RUNTIME", "mock")).strip().lower()
    if mode == "podman":
        return PodmanRuntime()
    return MockRuntime()
