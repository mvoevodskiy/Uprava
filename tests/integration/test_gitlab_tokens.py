"""GitLab ephemeral tokens Wave 0 stubs (CODE-05 / D-20/D-42).

Unskip when forge token minting lands (plan 05-10). Skip reason locked:
`M4 Wave 0 stub — unskip in later plan`
"""

from __future__ import annotations

import pytest

_SKIP = pytest.mark.skip(reason="M4 Wave 0 stub — unskip in later plan")


@_SKIP
@pytest.mark.asyncio
async def test_gitlab_tokens_fail_closed_missing_secret_ref():
    """Missing Secret ref → fail-closed (CODE-05 / D-20)."""
    assert False, "unskip in plan 05-10"


@_SKIP
@pytest.mark.asyncio
async def test_gitlab_tokens_distinct_principals_two_jobs():
    """Two concurrent jobs → distinct tokens (CODE-05 / T-05-TOK)."""
    assert False, "unskip in plan 05-10"


@_SKIP
@pytest.mark.asyncio
async def test_gitlab_tokens_bot_absent_from_job_env():
    """Bot/shared forge token absent from job env (CODE-05 / D-42)."""
    assert False, "unskip in plan 05-10"
