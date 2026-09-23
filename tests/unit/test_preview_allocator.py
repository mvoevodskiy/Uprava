"""Preview port allocator Wave 0 stubs (CODE-03 / D-18).

Unskip when orch preview TTL/quota lands (plan 05-09). Skip reason locked:
`M4 Wave 0 stub — unskip in later plan`
"""

from __future__ import annotations

import pytest

_SKIP = pytest.mark.skip(reason="M4 Wave 0 stub — unskip in later plan")


@_SKIP
def test_preview_allocator_ttl_expiry_frees_port():
    """TTL expiry frees allocated preview port (CODE-03 / D-18)."""
    assert False, "unskip in plan 05-09"


@_SKIP
def test_preview_allocator_quota_deny_concurrent_per_initiative():
    """Quota ≈3 concurrent previews per initiative → deny (CODE-03 / D-18)."""
    assert False, "unskip in plan 05-09"
