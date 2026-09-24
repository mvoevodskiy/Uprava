"""Worker FS pathGuard — realpath allowlist (D-17 / CODE-03).

Mirrors orch/src/pathGuard.ts semantics. WC/runner MUST call before workspace writes.
"""

from __future__ import annotations

import os
from pathlib import Path


class PathGuardError(ValueError):
    """Path escapes workspacesRoot or overlaps orchHome."""


def _real_or_resolve(p: str | Path) -> Path:
    path = Path(p)
    try:
        return path.resolve(strict=True)
    except (OSError, RuntimeError):
        return path.resolve(strict=False)


def is_path_inside_or_equal(candidate: str | Path, root: str | Path) -> bool:
    """True when candidate is the same path as root or a path inside it."""
    a = _real_or_resolve(candidate)
    b = _real_or_resolve(root)
    if a == b:
        return True
    try:
        a.relative_to(b)
        return True
    except ValueError:
        return False


def assert_safe_project_local_path(
    local_path: str | Path,
    *,
    workspaces_root: str | Path,
    orch_home: str | Path | None = None,
) -> Path:
    """Ensure local_path stays under workspaces_root and never overlaps orch_home."""
    resolved = Path(local_path).resolve(strict=False)
    workspaces = Path(workspaces_root).resolve(strict=False)

    if not is_path_inside_or_equal(resolved, workspaces):
        raise PathGuardError(
            f"localPath «{resolved}» must be under WORKSPACES_DIR («{workspaces}»)"
        )

    home_raw = (str(orch_home).strip() if orch_home else "") or None
    if home_raw:
        home = Path(home_raw).resolve(strict=False)
        if is_path_inside_or_equal(resolved, home) or is_path_inside_or_equal(home, resolved):
            raise PathGuardError(
                f"localPath «{resolved}» overlaps ORCH_HOME («{home}») — refuse to touch prod tree"
            )

    return resolved


def workspaces_root_from_env() -> Path:
    """WC workspace root — WC_WORKSPACES_ROOT or /var/lib/uprava-workers/workspaces."""
    raw = os.environ.get("WC_WORKSPACES_ROOT", "").strip()
    if raw:
        return Path(raw)
    return Path("/var/lib/uprava-workers/workspaces")


def orch_home_from_env() -> Path | None:
    raw = os.environ.get("ORCH_HOME", "").strip()
    return Path(raw) if raw else None
