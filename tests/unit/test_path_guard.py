"""pathGuard unit tests (CODE-03 / D-17).

Worker-side realpath allowlist must deny escape outside workspacesRoot
and orchHome overlap — independent of orch HTTP (D-17).
"""

from __future__ import annotations

from pathlib import Path

import pytest

from workers.sandbox.path_guard import PathGuardError, assert_safe_project_local_path


def test_path_guard_escape_outside_workspaces_root_deny(tmp_path: Path):
    """Path escape outside workspacesRoot → deny/raise (CODE-03 / D-17)."""
    workspaces = tmp_path / "workspaces"
    workspaces.mkdir()
    outside = tmp_path / "escape" / "evil"
    outside.mkdir(parents=True)

    with pytest.raises(PathGuardError, match="WORKSPACES"):
        assert_safe_project_local_path(str(outside), workspaces_root=str(workspaces))


def test_path_guard_allows_path_under_workspaces(tmp_path: Path):
    workspaces = tmp_path / "workspaces"
    project = workspaces / "proj-a"
    project.mkdir(parents=True)

    assert_safe_project_local_path(str(project), workspaces_root=str(workspaces))


def test_path_guard_orch_home_overlap_deny(tmp_path: Path):
    workspaces = tmp_path / "workspaces"
    orch_home = workspaces / "orch-prod"
    orch_home.mkdir(parents=True)
    nested = orch_home / "overlap"
    nested.mkdir()

    with pytest.raises(PathGuardError, match="ORCH_HOME"):
        assert_safe_project_local_path(
            str(nested),
            workspaces_root=str(workspaces),
            orch_home=str(orch_home),
        )
