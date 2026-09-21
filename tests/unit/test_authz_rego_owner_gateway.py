"""Real Rego coverage for owner_gateway_domain_allow (UAT Gap A / DEBUG-04).

Evaluates policies/opa via `opa eval` or docker openpolicyagent/opa:1.20.2.
Must NOT use opa_mock_transport — that gap left CI green while live OPA denied.
"""

from __future__ import annotations

import json
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Any

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
POLICIES_OPA = REPO_ROOT / "policies" / "opa"
OPA_IMAGE = "openpolicyagent/opa:1.20.2"
DECISION_QUERY = "data.uprava.authz.decision"


def _opa_available() -> bool:
    return shutil.which("opa") is not None or shutil.which("docker") is not None


def _run_opa_eval(input_path: Path) -> subprocess.CompletedProcess[str]:
    """Run opa eval against policies/opa; prefer local binary, else docker pin."""
    query = DECISION_QUERY
    if shutil.which("opa"):
        return subprocess.run(
            [
                "opa",
                "eval",
                "-f",
                "json",
                "-d",
                str(POLICIES_OPA),
                "-i",
                str(input_path),
                query,
            ],
            capture_output=True,
            text=True,
            timeout=60,
            check=False,
        )

    # docker openpolicyagent/opa:1.20.2 (compose.prod.core.yml pin)
    policies_abs = str(POLICIES_OPA.resolve())
    input_abs = str(input_path.resolve())
    return subprocess.run(
        [
            "docker",
            "run",
            "--rm",
            "-v",
            f"{policies_abs}:/policies:ro",
            "-v",
            f"{input_abs}:/input.json:ro",
            OPA_IMAGE,
            "eval",
            "-f",
            "json",
            "-d",
            "/policies",
            "-i",
            "/input.json",
            query,
        ],
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )


def _eval_decision(input_doc: dict[str, Any]) -> dict[str, Any]:
    """Evaluate real policies/opa Rego; return decision object.

    Prefer local `opa` binary; else docker pin matching compose.prod.core.yml.
    """
    if not POLICIES_OPA.is_dir():
        pytest.fail(f"policies/opa missing at {POLICIES_OPA}")
    if not _opa_available():
        pytest.skip("neither opa binary nor docker available for real Rego eval")

    with tempfile.NamedTemporaryFile(
        mode="w", suffix=".json", delete=False, encoding="utf-8"
    ) as tmp:
        json.dump(input_doc, tmp)
        tmp_path = Path(tmp.name)

    try:
        proc = _run_opa_eval(tmp_path)
    finally:
        tmp_path.unlink(missing_ok=True)

    if proc.returncode != 0:
        pytest.fail(
            f"opa eval failed (rc={proc.returncode}): stderr={proc.stderr!r} "
            f"stdout={proc.stdout!r}"
        )

    try:
        payload = json.loads(proc.stdout)
    except json.JSONDecodeError:
        pytest.fail(f"opa eval returned non-JSON: {proc.stdout!r}")

    # opa eval -f json → {"result":[{"expressions":[{"value": {...decision...}}]}]}
    try:
        value = payload["result"][0]["expressions"][0]["value"]
    except (KeyError, IndexError, TypeError):
        pytest.fail(f"unexpected opa eval shape: {payload!r}")

    if not isinstance(value, dict):
        pytest.fail(f"decision is not an object: {value!r}")
    return value


def _owner_input(tool: str) -> dict[str, Any]:
    return {
        "subject": {"type": "owner", "id": "owner"},
        "actor": {"id": "owner", "capabilities": [tool]},
        "action": {"tool": tool, "risk": "R0"},
        "resource": {},
        "environment": "dev",
        "kill_flags": {},
    }


def _agent_no_cap_input(tool: str) -> dict[str, Any]:
    return {
        "subject": {"type": "agent", "id": "agent-1"},
        "actor": {"id": "agent-1", "capabilities": []},
        "action": {"tool": tool, "risk": "R0"},
        "resource": {},
        "environment": "dev",
        "kill_flags": {},
    }


def test_owner_agent_list_allowed_by_real_rego():
    decision = _eval_decision(_owner_input("agent.list"))
    assert decision.get("allow") is True


def test_owner_approval_list_allowed_by_real_rego():
    decision = _eval_decision(_owner_input("approval.list"))
    assert decision.get("allow") is True


def test_agent_without_capability_denied_for_agent_list():
    decision = _eval_decision(_agent_no_cap_input("agent.list"))
    assert decision.get("allow") is not True
