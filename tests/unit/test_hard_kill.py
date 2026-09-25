"""Hard-kill short-circuit before OPA (D-04) + kill_flags OPA input wiring.

Threat: T-02 / kill bypass — Settings.disable_* must deny without any OPA HTTP call.
Also asserts kill_flags always present on OPA input when evaluation reaches OPA.
"""

from __future__ import annotations

import json
from typing import Any

import httpx
import pytest

from apps.api.settings import Settings
from governance.permissions.capabilities import capabilities_for_actor
from governance.policy_service import PolicyService
from governance.protected_actions.registry import ACTION_TYPES, is_non_protected_path
from tests.conftest import OPA_DECISION_PATH, build_opa_mock_handler


def _settings(**overrides: Any) -> Settings:
    base = {
        "disable_all_external_writes": False,
        "disable_financial_actions": False,
        "disable_workers": False,
        "disable_self_modification": False,
        "disable_production_deploy": False,
        "disable_outbound_network": False,
    }
    base.update(overrides)
    return Settings(**base)


@pytest.mark.asyncio
async def test_disable_all_external_writes_short_circuits_before_opa():
    """D-04: Settings.disable_all_external_writes=True → deny; mock OPA call count == 0."""
    call_count = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal call_count
        call_count += 1
        return build_opa_mock_handler("allow")(request)

    transport = httpx.MockTransport(handler)
    settings = _settings(disable_all_external_writes=True)
    async with httpx.AsyncClient(transport=transport, base_url="http://opa") as http:
        svc = PolicyService(settings=settings, http_client=http)
        decision = await svc.evaluate(
            actor_id="owner",
            action_type="standard_contract",
            resource={},
            environment="dev",
        )

    assert decision.allow is False
    assert decision.error == "hard_kill"
    assert call_count == 0


@pytest.mark.asyncio
async def test_hard_kill_denies_without_opa_http():
    """D-04: mapped kill flag for action class trips → no httpx request to OPA."""
    call_count = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal call_count
        call_count += 1
        return build_opa_mock_handler("allow")(request)

    transport = httpx.MockTransport(handler)
    settings = _settings(disable_financial_actions=True)
    async with httpx.AsyncClient(transport=transport, base_url="http://opa") as http:
        svc = PolicyService(settings=settings, http_client=http)
        decision = await svc.evaluate(
            actor_id="owner",
            action_type="spend_above_limit",
            resource={},
            environment="dev",
        )

    assert decision.allow is False
    assert decision.error == "hard_kill"
    assert call_count == 0


@pytest.mark.asyncio
async def test_kill_flags_included_in_opa_input_when_opa_reached():
    """D-04 OPA layer: when Core hard-kill does not trip, OPA input includes kill_flags."""
    captured: dict[str, Any] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == OPA_DECISION_PATH and request.method == "POST":
            captured.update(json.loads(request.content.decode()))
            return build_opa_mock_handler("allow")(request)
        return httpx.Response(404)

    transport = httpx.MockTransport(handler)
    settings = _settings(
        disable_all_external_writes=False,
        disable_financial_actions=True,  # flag still mirrored even if class not killed
    )
    async with httpx.AsyncClient(transport=transport, base_url="http://opa") as http:
        svc = PolicyService(settings=settings, http_client=http)
        # research_inside_task_budget is not in external_write / financial kill classes
        decision = await svc.evaluate(
            actor_id="owner",
            action_type="research_inside_task_budget",
            resource={"project_id": "p1"},
            environment="staging",
        )

    assert decision.error is None
    assert decision.allow is True
    assert "input" in captured
    kill_flags = captured["input"]["kill_flags"]
    assert kill_flags["disable_all_external_writes"] is False
    assert kill_flags["disable_financial_actions"] is True
    assert "disable_workers" in kill_flags
    assert "disable_self_modification" in kill_flags
    assert "disable_production_deploy" in kill_flags
    assert "disable_outbound_network" in kill_flags
    assert "disable_telegram" in kill_flags
    assert "disable_vk" in kill_flags
    assert "disable_payments" in kill_flags
    assert captured["input"]["actor"]["capabilities"]
    assert captured["input"]["action"]["tool"] == "research_inside_task_budget"


def test_is_non_protected_path_allowlist():
    """D-09 + Phase 4 Pitfall 1: health/version/ui/ops allow; /agents|/projects protected."""
    assert is_non_protected_path("/") is True
    assert is_non_protected_path("/health/live") is True
    assert is_non_protected_path("/health/ready") is True
    assert is_non_protected_path("/version") is True
    assert is_non_protected_path("/agents") is False
    assert is_non_protected_path("/projects") is False
    assert is_non_protected_path("/audit/events") is True
    assert is_non_protected_path("/ops/retention") is True
    assert is_non_protected_path("/ui/approvals") is True
    assert is_non_protected_path("/actions/request") is False
    assert is_non_protected_path("/v1/gateway/execute") is False


def test_action_types_match_section_22_seed():
    """D-18: ACTION_TYPES frozenset matches §22 seed ids."""
    expected = {
        "research_inside_task_budget",
        "create_temporary_subagent",
        "replace_weak_subordinate",
        "outbound_inside_limit",
        "pricing_test",
        "discount_inside_limit",
        "refund_inside_limit",
        "spend_inside_limit",
        "spend_above_limit",
        "launch_new_commercial_project",
        "close_project",
        "reallocate_capital",
        "material_org_restructuring",
        "constitution_change",
        "protected_deploy",
        "standard_contract",
    }
    assert ACTION_TYPES == frozenset(expected)


def test_capabilities_for_owner_non_empty():
    """D-08: Owner capabilities list non-empty for OPA input.actor.capabilities."""
    caps = capabilities_for_actor("owner")
    assert isinstance(caps, list)
    assert len(caps) > 0
    assert "task.create" in caps


@pytest.mark.asyncio
async def test_disable_payments_hard_kill_short_circuits_before_opa():
    """Phase 7 D-12: Settings.disable_payments → hard_kill for payment.* (no OPA HTTP).

    Analog: test_hard_kill_denies_without_opa_http / channels disable_telegram.
    """
    call_count = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal call_count
        call_count += 1
        return build_opa_mock_handler("allow")(request)

    transport = httpx.MockTransport(handler)
    settings = _settings(disable_payments=True)
    async with httpx.AsyncClient(transport=transport, base_url="http://opa") as http:
        svc = PolicyService(settings=settings, http_client=http)
        decision = await svc.evaluate(
            actor_id="owner",
            action_type="payment.create_invoice",
            resource={},
            environment="dev",
        )

    assert decision.allow is False
    assert decision.error == "hard_kill"
    assert call_count == 0


@pytest.mark.asyncio
async def test_kill_flags_include_disable_payments_when_opa_reached():
    """Phase 7: OPA input.kill_flags.disable_payments mirrored from Settings."""
    captured: dict[str, Any] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == OPA_DECISION_PATH and request.method == "POST":
            captured.update(json.loads(request.content.decode()))
            return build_opa_mock_handler("allow")(request)
        return httpx.Response(404)

    transport = httpx.MockTransport(handler)
    settings = _settings(
        disable_all_external_writes=False,
        disable_payments=True,
    )
    async with httpx.AsyncClient(transport=transport, base_url="http://opa") as http:
        svc = PolicyService(settings=settings, http_client=http)
        decision = await svc.evaluate(
            actor_id="owner",
            action_type="research_inside_task_budget",
            resource={"project_id": "p1"},
            environment="staging",
        )

    assert decision.error is None
    assert decision.allow is True
    kill_flags = captured["input"]["kill_flags"]
    assert kill_flags["disable_payments"] is True
