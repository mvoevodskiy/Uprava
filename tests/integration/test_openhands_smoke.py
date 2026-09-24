"""Opt-in OpenHands LAN smoke (D-40) — skipped unless UPRAVA_OH_SMOKE=1."""

from __future__ import annotations

import os

import pytest

pytestmark = [
    pytest.mark.lan,
    pytest.mark.skipif(
        os.environ.get("UPRAVA_OH_SMOKE", "").strip() != "1",
        reason="OH smoke opt-in only (set UPRAVA_OH_SMOKE=1); CI uses stub (D-40)",
    ),
]


@pytest.mark.asyncio
async def test_openhands_live_smoke_starts_container():
    """Live podman + LiteLLM path — lab workers only (see docs/ops/openhands-m4.md)."""
    from workers.adapters.openhands import OpenHandsRuntime, OPENHANDS_IMAGE
    from workers.controller.podman_runtime import PodmanRuntime

    assert OPENHANDS_IMAGE == "ghcr.io/openhands/openhands:1.16.0"
    runtime = OpenHandsRuntime(
        container_runtime=PodmanRuntime(),
        force_live=True,
    )
    handle = await runtime.start(
        {
            "id": "oh-smoke-job",
            "meta": {
                "task": "Reply with the single word pong and stop.",
                "litellm_base_url": os.environ.get("UPRAVA_LITELLM_BASE_URL", ""),
                "job_llm_token": os.environ.get("UPRAVA_JOB_LLM_TOKEN", "lab-token"),
            },
        }
    )
    assert handle.status in {"RUNNING", "SUCCEEDED"}
    assert handle.detail.get("adapter") == "openhands"
    await runtime.cancel("oh-smoke-job")
