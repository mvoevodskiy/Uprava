"""Worker Controller Wave 0 stubs (PLT-04 / §115 / D-05/D-37).

Unskip when WC leases + Podman sandbox land (plan 05-07). Skip reason locked:
`M4 Wave 0 stub — unskip in later plan`
"""

from __future__ import annotations

import pytest

_SKIP = pytest.mark.skip(reason="M4 Wave 0 stub — unskip in later plan")


@_SKIP
@pytest.mark.asyncio
async def test_worker_controller_lease_heartbeat_orphan():
    """Lease/heartbeat; orphan reclaim ~90s (SPEC §115 / D-05)."""
    assert False, "unskip in plan 05-07"


@_SKIP
@pytest.mark.asyncio
async def test_worker_controller_cancel_kills_container():
    """Cancel kills the job container (SPEC §115)."""
    assert False, "unskip in plan 05-07"


@_SKIP
@pytest.mark.asyncio
async def test_worker_controller_no_sock_in_job():
    """Job container has no docker.sock / DinD (T-05-SBX / D-37)."""
    assert False, "unskip in plan 05-07"


@_SKIP
@pytest.mark.asyncio
async def test_worker_controller_isolation_no_database_url():
    """Job env without DATABASE_URL; workers↛data (PLT-04 / T-05-ISO)."""
    assert False, "unskip in plan 05-07"
