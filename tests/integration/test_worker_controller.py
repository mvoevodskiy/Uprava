"""Worker Controller Wave 0 stubs (PLT-04 / §115 / D-05/D-37).

Unskip lease/sandbox cases when WC lands (plan 05-07). Skip reason locked:
`M4 Wave 0 stub — unskip in later plan`

PLT-04 network isolation (05-03): rule-parse runs in CI; live connect is `@pytest.mark.lan`.
"""

from __future__ import annotations

import re
import subprocess
from pathlib import Path

import pytest

_SKIP = pytest.mark.skip(reason="M4 Wave 0 stub — unskip in later plan")

_REPO_ROOT = Path(__file__).resolve().parents[2]
_FIREWALL_ROLE = _REPO_ROOT / "infra" / "ansible" / "roles" / "uprava_firewall"
_DATA_IP = "192.168.33.211"
_WORKERS_SSH = "vm212"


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
    # DROP (or equivalent deny) for data-plane ports
    deny_hit = re.search(
        r"(drop|reject|deny).{0,80}(5432|6379)|(5432|6379).{0,80}(drop|reject|deny)",
        blob,
        flags=re.IGNORECASE | re.DOTALL,
    )
    assert deny_hit, "expected DROP/deny for 5432/6379 in uprava_firewall templates"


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
    # nc success typically exit 0; we require non-zero (timeout/refused)
    m = re.search(r"EXIT:(\d+)", out)
    assert m, f"missing EXIT marker in: {out!r}"
    exit_code = int(m.group(1))
    assert exit_code != 0, (
        f"workers must NOT reach {_DATA_IP}:{port}; nc succeeded. output={out!r}"
    )
