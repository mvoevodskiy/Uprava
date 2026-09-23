"""Shared coding kernel Wave 0 stubs (CODE-01/02 / D-08/D-24/D-40).

Unskip when WC + stub adapter + Gateway coding path land (plans 05-07/05-08).
Skip reason locked: `M4 Wave 0 stub — unskip in later plan`
"""

from __future__ import annotations

import pytest

_SKIP = pytest.mark.skip(reason="M4 Wave 0 stub — unskip in later plan")


@_SKIP
@pytest.mark.asyncio
async def test_coding_kernel_two_types_same_path():
    """OWNER_DIRECTED + CLIENT_DELIVERY share the same coding path (CODE-01 / D-24)."""
    assert False, "unskip in plan 05-08"


@_SKIP
@pytest.mark.asyncio
async def test_coding_kernel_stub_adapter_gateway_job_fsm():
    """Stub adapter: Gateway→job FSM reaches SUCCEEDED without LLM (CODE-02 / D-08/D-40)."""
    assert False, "unskip in plan 05-08"


@_SKIP
@pytest.mark.asyncio
async def test_coding_kernel_no_direct_task_status():
    """Worker/adapter never UPDATEs tasks.status (CODE-02 / T-05-SOT)."""
    assert False, "unskip in plan 05-07"
