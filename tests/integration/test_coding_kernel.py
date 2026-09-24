"""Shared coding kernel (CODE-01/02 / D-04/D-08/D-24/D-40).

Gateway coding.execute wiring lands in 05-08 — that FSM test stays skipped.
Stub adapter + no_direct_task_status unskipped here (05-07).
"""

from __future__ import annotations

import ast
import hashlib
import re
import uuid
from pathlib import Path

import pytest
from httpx import ASGITransport, AsyncClient

_SKIP_GATEWAY = pytest.mark.skip(reason="M4 Wave 0 stub — unskip in later plan")
_REPO = Path(__file__).resolve().parents[2]
_WORKERS = _REPO / "workers"


@_SKIP_GATEWAY
@pytest.mark.asyncio
async def test_coding_kernel_two_types_same_path():
    """OWNER_DIRECTED + CLIENT_DELIVERY share the same coding path (CODE-01 / D-24)."""
    assert False, "unskip in plan 05-08"


@_SKIP_GATEWAY
@pytest.mark.asyncio
async def test_coding_kernel_stub_adapter_gateway_job_fsm():
    """Stub adapter: Gateway→job FSM reaches SUCCEEDED without LLM (CODE-02 / D-08/D-40).

    Gateway coding.execute path is plan 05-08; adapter itself covered below.
    """
    assert False, "unskip in plan 05-08"


@pytest.mark.asyncio
async def test_coding_kernel_stub_adapter():
    """Stub CodingRuntime: start → SUCCEEDED with dummy branch/MR (D-08/D-40)."""
    from workers.adapters.stub import StubCodingRuntime

    runtime = StubCodingRuntime()
    job_id = str(uuid.uuid4())
    handle = await runtime.start({"id": job_id, "profile": "coding_default"})
    assert handle.status == "SUCCEEDED"
    assert handle.branch == f"job/{job_id}"
    assert handle.mr_iid == 1
    assert "SUCCEEDED" in (handle.message or handle.status)


def test_coding_kernel_no_direct_task_status():
    """Worker/adapter never UPDATEs tasks.status (CODE-02 / T-05-SOT)."""
    offenders: list[str] = []
    for path in _WORKERS.rglob("*.py"):
        if "test_" in path.name:
            continue
        text = path.read_text(encoding="utf-8")
        # Strip comments for crude scan
        lines = []
        for line in text.splitlines():
            stripped = line.split("#", 1)[0]
            lines.append(stripped)
        body = "\n".join(lines)
        if re.search(r"tasks\.status", body):
            offenders.append(f"{path}: tasks.status")
        # AST: look for assignment to .status on something named task/Task
        try:
            tree = ast.parse(text)
        except SyntaxError:
            continue
        for node in ast.walk(tree):
            if isinstance(node, ast.Assign):
                for target in node.targets:
                    if isinstance(target, ast.Attribute) and target.attr == "status":
                        # task.status = ... or Task.status =
                        val = target.value
                        if isinstance(val, ast.Name) and val.id.lower() in {"task", "tasks"}:
                            offenders.append(f"{path}:{node.lineno} assign {val.id}.status")
            if isinstance(node, ast.Call):
                # session.execute UPDATE tasks / update(Task)
                pass
        if re.search(r"update\s*\(\s*Task\b|UPDATE\s+core\.tasks|UPDATE\s+tasks\b", body, re.I):
            if re.search(r"status", body, re.I):
                offenders.append(f"{path}: suspicious Task/tasks status update")
    assert not offenders, "workers must not write tasks.status:\n" + "\n".join(offenders)


@pytest.mark.asyncio
async def test_coding_kernel_callback_rejects_missing_job_token(monkeypatch):
    """Workers→Core callback requires job-scoped token (D-04); not Gateway-as-Agent."""
    from apps.api.main import create_app
    from apps.api.settings import get_settings

    get_settings.cache_clear()
    monkeypatch.setenv("OWNER_API_TOKEN", "dev-owner-token")
    app = create_app()
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        job_id = str(uuid.uuid4())
        r = await client.post(
            f"/v1/workers/jobs/{job_id}/status",
            json={"status": "SUCCEEDED"},
        )
        assert r.status_code in {401, 403}


@pytest.mark.asyncio
async def test_wc_client_create_job_uses_bearer():
    """Core WcClient sends Bearer wc_service_token (D-03)."""
    import httpx

    from workers.client import WcClient

    captured: dict = {}

    async def handler(request: httpx.Request) -> httpx.Response:
        captured["authorization"] = request.headers.get("authorization")
        captured["url"] = str(request.url)
        return httpx.Response(
            201,
            json={
                "id": "11111111-1111-4111-8111-111111111111",
                "status": "RUNNING",
                "profile": "coding_default",
                "adapter": "stub",
            },
        )

    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport, base_url="http://wc.test") as http:
        client = WcClient(base_url="http://wc.test", service_token="secret-wc-token", http=http)
        job = await client.create_job(profile="coding_default", adapter="stub")
        assert job["status"] == "RUNNING"
        assert captured["authorization"] == "Bearer secret-wc-token"
        assert "/jobs" in captured["url"]
