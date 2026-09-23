"""pathGuard Wave 0 stubs (CODE-03 / D-17).

Unskip when orch pathGuard lands (plan 05-09). Skip reason locked:
`M4 Wave 0 stub — unskip in later plan`
"""

from __future__ import annotations

import pytest

_SKIP = pytest.mark.skip(reason="M4 Wave 0 stub — unskip in later plan")


@_SKIP
def test_path_guard_escape_outside_workspaces_root_deny():
    """Path escape outside workspacesRoot → deny/raise (CODE-03 / D-17)."""
    assert False, "unskip in plan 05-09"
