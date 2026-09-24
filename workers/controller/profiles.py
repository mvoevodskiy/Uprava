"""Sandbox profile loader with D-06 allowlist enforcement."""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import yaml

# GitLab CE LAN (D-06) — required for coding profiles.
_REQUIRED_GIT_HOSTS = frozenset({"uprava-git", "192.168.33.215"})


class ProfileError(Exception):
    """Invalid or missing sandbox profile."""

    def __init__(self, code: str, message: str) -> None:
        self.code = code
        self.message = message
        super().__init__(message)


@dataclass(slots=True)
class NetworkAllowEntry:
    host: str
    ip: str | None = None
    ports: list[int] = field(default_factory=list)


@dataclass(slots=True)
class SandboxProfile:
    name: str
    cpu_limit: float
    memory_mb: int
    wall_time_sec: int
    network_profile: str
    docker_socket: bool
    privileged: bool
    network_allowlist: list[NetworkAllowEntry] = field(default_factory=list)
    raw: dict[str, Any] = field(default_factory=dict)


def _parse_allowlist(raw: Any) -> list[NetworkAllowEntry]:
    out: list[NetworkAllowEntry] = []
    if not isinstance(raw, list):
        return out
    for item in raw:
        if not isinstance(item, dict):
            continue
        host = str(item.get("host") or item.get("hostname") or "")
        ip = item.get("ip")
        ports_raw = item.get("ports") or []
        ports = [int(p) for p in ports_raw] if isinstance(ports_raw, list) else []
        out.append(NetworkAllowEntry(host=host, ip=str(ip) if ip else None, ports=ports))
    return out


def validate_coding_profile(profile: SandboxProfile) -> None:
    """Refuse coding start when D-05/D-06 invariants are violated."""
    if profile.docker_socket:
        raise ProfileError("docker_socket_forbidden", "docker_socket must be false (D-05)")
    if profile.privileged:
        raise ProfileError("privileged_forbidden", "privileged must be false (D-05)")
    if profile.network_profile != "package_registry":
        raise ProfileError(
            "network_profile_invalid",
            f"network_profile must be package_registry, got {profile.network_profile!r} (D-06)",
        )
    tokens: set[str] = set()
    for entry in profile.network_allowlist:
        if entry.host:
            tokens.add(entry.host)
        if entry.ip:
            tokens.add(entry.ip)
    if not (_REQUIRED_GIT_HOSTS & tokens):
        raise ProfileError(
            "gitlab_allowlist_missing",
            "network_allowlist must include uprava-git / 192.168.33.215 (D-06)",
        )


def load_profile(profiles_dir: Path, name: str) -> SandboxProfile:
    path = profiles_dir / f"{name}.yaml"
    if not path.is_file():
        alt = profiles_dir / f"{name}.yml"
        if alt.is_file():
            path = alt
        else:
            raise ProfileError("profile_not_found", f"profile {name!r} not found in {profiles_dir}")
    data = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    if not isinstance(data, dict):
        raise ProfileError("profile_invalid", f"profile {name!r} is not a mapping")
    profile = SandboxProfile(
        name=name,
        cpu_limit=float(data.get("cpu_limit", 1)),
        memory_mb=int(data.get("memory_mb", 512)),
        wall_time_sec=int(data.get("wall_time_sec", 1800)),
        network_profile=str(data.get("network_profile", "")),
        docker_socket=bool(data.get("docker_socket", False)),
        privileged=bool(data.get("privileged", False)),
        network_allowlist=_parse_allowlist(data.get("network_allowlist")),
        raw=data,
    )
    validate_coding_profile(profile)
    return profile
