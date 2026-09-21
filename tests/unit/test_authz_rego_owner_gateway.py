"""Real Rego coverage for owner_gateway_domain_allow (UAT Gap A / DEBUG-04).

Evaluates policies/opa via `opa eval` or docker openpolicyagent/opa:1.20.2.
Must NOT use opa_mock_transport — that gap left CI green while live OPA denied.
"""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path
from typing import Any

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
POLICIES_OPA = REPO_ROOT / "policies" / "opa"
OPA_IMAGE = "openpolicyagent/opa:1.20.2"
DECISION_QUERY = "data.uprava.authz.decision"


def _eval_decision(input_doc: dict[str, Any]) -> dict[str, Any]:
    """Evaluate real policies/opa Rego; return decision object.

    Prefer local `opa` binary; else docker pin matching compose.prod.core.yml.
    """
    raise NotImplementedError("RED: real opa eval not wired yet")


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
