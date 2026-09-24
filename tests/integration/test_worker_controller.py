"""Worker Controller integration (PLT-04 / §115 / D-05/D-06/D-37/D-38).

WC FastAPI + mock runtime in CI (WC_RUNTIME=mock). Live Podman is lab-only.
"""

from __future__ import annotations

import asyncio
import os
import re
import subprocess
from pathlib import Path

import pytest
from httpx import ASGITransport, AsyncClient

_REPO_ROOT = Path(__file__).resolve().parents[2]
_FIREWALL_ROLE = _REPO_ROOT / "infra" / "ansible" / "roles" / "uprava_firewall"
_PROFILES = _REPO_ROOT / "workers" / "sandbox" / "profiles"
_DATA_IP = "192.168.33.211"
_WORKERS_SSH = "vm212"
_TOKEN = "test-wc-service-token-32chars-xx"


@pytest.fixture
def wc_env(monkeypatch: pytest.MonkeyPatch, tmp_path: Path):
    monkeypatch.setenv("WC_SERVICE_TOKEN", _TOKEN)
    monkeypatch.setenv("WC_RUNTIME", "mock")
    monkeypatch.setenv("WC_HEARTBEAT_SEC", "1")
    monkeypatch.setenv("WC_ORPHAN_MISSED", "3")
    monkeypatch.setenv("WC_MAX_CONCURRENT", "3")
    monkeypatch.setenv("WC_PROFILES_DIR", str(_PROFILES))
    # Force re-import with fresh settings
    import workers.controller.api as api_mod

    yield api_mod
    # reset singleton state between tests
    if hasattr(api_mod, "_state"):
        api_mod._state = None


@pytest.fixture
async def wc_client(wc_env):
    from workers.controller.api import create_app

    app = create_app()
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://wc.test") as ac:
        yield ac, app


def _auth() -> dict[str, str]:
    return {"Authorization": f"Bearer {_TOKEN}"}


@pytest.mark.asyncio
async def test_worker_controller_health_ready_auth(wc_client):
    client, _ = wc_client
    denied = await client.get("/health/ready")
    assert denied.status_code == 401
    ok = await client.get("/health/ready", headers=_auth())
    assert ok.status_code == 200
    body = ok.json()
    assert body.get("status") in {"ok", "ready"}


@pytest.mark.asyncio
async def test_worker_controller_lease_heartbeat_orphan(wc_client):
    """Lease/heartbeat; orphan reclaim after ~3 missed heartbeats (D-37)."""
    client, app = wc_client
    create = await client.post(
        "/jobs",
        headers=_auth(),
        json={"profile": "coding_default", "adapter": "stub", "meta": {}},
    )
    assert create.status_code == 201, create.text
    job_id = create.json()["id"]
    assert create.json()["status"] == "RUNNING"

    hb = await client.post(f"/jobs/{job_id}/heartbeat", headers=_auth())
    assert hb.status_code == 200

    # Advance lease clock past orphan threshold without heartbeat
    from workers.controller import leases as leases_mod

    state = app.state.wc_state
    lease = state.leases[job_id]
    lease.last_heartbeat_mono -= leases_mod.orphan_after_sec() + 1
    await state.sweep_orphans()

    got = await client.get(f"/jobs/{job_id}", headers=_auth())
    assert got.status_code == 200
    assert got.json()["status"] == "ORPHANED"
    runtime = state.runtime
    assert runtime.inspect(job_id) is None or runtime.inspect(job_id).get("removed") is True


@pytest.mark.asyncio
async def test_worker_controller_cancel_kills_container(wc_client):
    """Cancel kills the job container (SPEC §115)."""
    client, app = wc_client
    create = await client.post(
        "/jobs",
        headers=_auth(),
        json={"profile": "coding_default", "adapter": "stub"},
    )
    assert create.status_code == 201
    job_id = create.json()["id"]

    cancel = await client.post(f"/jobs/{job_id}/cancel", headers=_auth())
    assert cancel.status_code == 200
    assert cancel.json()["status"] == "CANCELLED"

    runtime = app.state.wc_state.runtime
    info = runtime.inspect(job_id)
    assert info is None or info.get("removed") is True
    assert not runtime.has_docker_sock_mount(job_id)


@pytest.mark.asyncio
async def test_worker_controller_no_sock_in_job(wc_client):
    """Job container has no docker.sock / DinD (T-05-SBX / D-05)."""
    client, app = wc_client
    create = await client.post(
        "/jobs",
        headers=_auth(),
        json={"profile": "coding_default", "adapter": "stub"},
    )
    assert create.status_code == 201
    job_id = create.json()["id"]
    runtime = app.state.wc_state.runtime
    assert runtime.has_docker_sock_mount(job_id) is False
    mounts = runtime.inspect(job_id).get("mounts") or []
    assert not any("docker.sock" in str(m) for m in mounts)


@pytest.mark.asyncio
async def test_worker_controller_isolation_no_database_url(wc_client):
    """Job env without DATABASE_URL (PLT-04 / T-05-ISO)."""
    client, app = wc_client
    create = await client.post(
        "/jobs",
        headers=_auth(),
        json={
            "profile": "coding_default",
            "adapter": "stub",
            "env": {"DATABASE_URL": "postgresql://should-not-pass", "FOO": "bar"},
        },
    )
    assert create.status_code == 201
    job_id = create.json()["id"]
    env = app.state.wc_state.runtime.inspect(job_id).get("env") or {}
    assert "DATABASE_URL" not in env
    assert env.get("FOO") == "bar"


@pytest.mark.asyncio
async def test_worker_controller_concurrent_cap(wc_client):
    """D-38: max concurrent coding jobs hard-capped at 3 → 429."""
    client, _ = wc_client
    ids = []
    for _ in range(3):
        r = await client.post(
            "/jobs",
            headers=_auth(),
            json={"profile": "coding_default", "adapter": "stub"},
        )
        assert r.status_code == 201
        ids.append(r.json()["id"])
    over = await client.post(
        "/jobs",
        headers=_auth(),
        json={"profile": "coding_default", "adapter": "stub"},
    )
    assert over.status_code == 429


def test_coding_default_profile_d06_allowlist_and_no_sock():
    """Profile YAML: docker_socket false + package_registry + uprava-git (D-06)."""
    path = _PROFILES / "coding_default.yaml"
    assert path.is_file(), f"missing profile: {path}"
    text = path.read_text(encoding="utf-8")
    assert re.search(r"docker_socket\s*:\s*false", text)
    assert "package_registry" in text
    assert "192.168.33.215" in text or "uprava-git" in text


def test_worker_controller_isolation_firewall_rules_drop_data_ports():
    """CI: committed nftables templates DROP TCP 5432/6379 toward data plane IP."""
    assert _FIREWALL_ROLE.is_dir(), f"missing firewall role: {_FIREWALL_ROLE}"
    texts: list[str] = []
    for path in _FIREWALL_ROLE.rglob("*"):
        if path.suffix.lower() not in {".nft", ".yml", ".yaml", ".j2", ".conf"}:
            continue
        if not path.is_file():
            continue
        texts.append(path.read_text(encoding="utf-8"))
    blob = "\n".join(texts)
    assert "5432" in blob, "firewall role must mention Postgres port 5432"
    assert "6379" in blob, "firewall role must mention Redis port 6379"
    assert (
        "uprava_data_ip" in blob or _DATA_IP in blob
    ), "firewall role must target uprava_data_ip / 192.168.33.211"
    deny_hit = re.search(
        r"(drop|reject|deny).{0,80}(5432|6379)|(5432|6379).{0,80}(drop|reject|deny)",
        blob,
        flags=re.IGNORECASE | re.DOTALL,
    )
    assert deny_hit, "expected DROP/deny for 5432/6379 in uprava_firewall templates"


@pytest.mark.asyncio
async def test_browser_job_profile_start_cleanup_and_upload(wc_client, monkeypatch):
    """browser.execute path: browser_default job → report artifact → cleanup (D-15).

    CI uses MockRuntime + BrowserRuntime; still asserts no docker.sock and Core upload.
    """
    from workers.adapters.browser import BrowserRuntime
    from workers.controller.podman_runtime import MockRuntime

    client, app = wc_client
    create = await client.post(
        "/jobs",
        headers=_auth(),
        json={"profile": "browser_default", "adapter": "browser"},
    )
    assert create.status_code == 201, create.text
    job_id = create.json()["id"]
    assert create.json()["adapter"] == "browser"
    assert create.json()["profile"] == "browser_default"

    runtime = app.state.wc_state.runtime
    assert runtime.has_docker_sock_mount(job_id) is False
    mounts = (runtime.inspect(job_id) or {}).get("mounts") or []
    assert not any("docker.sock" in str(m) for m in mounts)

    uploaded: list[dict] = []

    class _FakeHttp:
        async def post(self, url, headers=None, json=None):
            class _Resp:
                status_code = 200
                text = "{}"

                def json(self_inner):
                    if url.endswith("/presign") or "/presign" in url:
                        return {
                            "upload_url": "/v1/artifacts/upload/fake",
                            "artifact_id": "art-browser-1",
                        }
                    return {}

            if "/artifacts" in url and not url.endswith("/presign"):
                uploaded.append({"url": url, "json": json})
            return _Resp()

        async def put(self, url, headers=None, content=None):
            class _Resp:
                status_code = 200
                text = ""

            uploaded.append({"url": url, "content": content})
            return _Resp()

        async def aclose(self):
            return None

    browser = BrowserRuntime(
        core_base_url="http://core.test",
        job_token="job-token",
        http=_FakeHttp(),  # type: ignore[arg-type]
        container_runtime=MockRuntime(),
    )
    handle = await browser.start(
        {"id": job_id, "profile": "browser_default", "adapter": "browser"}
    )
    assert handle.status == "SUCCEEDED"
    assert handle.detail.get("adapter") == "browser"
    refs = await browser.collect_artifacts(job_id)
    assert len(refs) == 1
    assert refs[0].key == "browser-report.json"
    assert any(u.get("content") for u in uploaded if "content" in u)

    cancel = await client.post(f"/jobs/{job_id}/cancel", headers=_auth())
    assert cancel.status_code == 200
    assert cancel.json()["status"] == "CANCELLED"
    info = runtime.inspect(job_id)
    assert info is None or info.get("removed") is True


def test_browser_job_default_profile_playwright_pin_no_sock():
    """browser_default YAML: Playwright image pin + docker_socket false (D-15)."""
    path = _PROFILES / "browser_default.yaml"
    assert path.is_file(), f"missing profile: {path}"
    text = path.read_text(encoding="utf-8")
    assert re.search(r"docker_socket\s*:\s*false", text)
    assert "package_registry" in text
    assert "playwright" in text.lower()
    assert "192.168.33.215" in text or "uprava-git" in text


@pytest.mark.lan
@pytest.mark.parametrize("port", [5432, 6379])
def test_worker_controller_isolation_workers_cannot_reach_data(port: int):
    """LAN: from uprava-workers, connect to data Postgres/Redis must fail (PLT-04)."""
    remote = (
        f"nc -zv -w 2 {_DATA_IP} {port} >/tmp/uprava-iso-nc.out 2>&1; "
        f"echo EXIT:$?; cat /tmp/uprava-iso-nc.out"
    )
    proc = subprocess.run(
        ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=8", _WORKERS_SSH, remote],
        check=False,
        capture_output=True,
        text=True,
        timeout=30,
    )
    assert proc.returncode == 0, f"ssh to workers failed: {proc.stderr or proc.stdout}"
    out = proc.stdout
    m = re.search(r"EXIT:(\d+)", out)
    assert m, f"missing EXIT marker in: {out!r}"
    exit_code = int(m.group(1))
    assert exit_code != 0, (
        f"workers must NOT reach {_DATA_IP}:{port}; nc succeeded. output={out!r}"
    )
