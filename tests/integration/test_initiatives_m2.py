"""Initiatives M2 via Tool Gateway (INIT-01..04, COST-01..03) — REST → 410.

Threats: T-03-01..04 — enum reject, task_id/amount, commercial exclusion, margin not stored.
"""

from __future__ import annotations

import os
import uuid

import httpx
import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text

os.environ.setdefault("OWNER_API_TOKEN", "dev-owner-token")
os.environ.setdefault(
    "DATABASE_URL", "postgresql+asyncpg://uprava:uprava@127.0.0.1:5434/uprava"
)
os.environ.setdefault(
    "DATABASE_URL_SYNC",
    "postgresql+psycopg://uprava:uprava@127.0.0.1:5434/uprava",
)
os.environ.setdefault("REDIS_URL", "redis://127.0.0.1:6381/0")
os.environ["DISABLE_ALL_EXTERNAL_WRITES"] = "false"
os.environ["DISABLE_FINANCIAL_ACTIONS"] = "false"
os.environ["DISABLE_WORKERS"] = "false"
os.environ["DISABLE_SELF_MODIFICATION"] = "false"
os.environ["DISABLE_PRODUCTION_DEPLOY"] = "false"
os.environ["DISABLE_OUTBOUND_NETWORK"] = "false"

from apps.api.deps import get_opa_client, get_policy_service
from apps.api.main import create_app
from apps.api.settings import Settings, get_settings
from governance.policy_client import OpaClient
from governance.policy_service import PolicyService
from storage.db.session import SessionLocal, get_session_factory
from storage.repositories import commands
from tests.conftest import gateway_execute

INITIATIVE_TYPES = (
    "OWNER_DIRECTED",
    "OWNER_SPONSORED_COMMERCIAL",
    "AUTONOMOUS_COMMERCIAL",
    "CLIENT_DELIVERY",
    "INTERNAL_CAPABILITY",
)


def _settings() -> Settings:
    get_settings.cache_clear()
    return Settings(
        disable_all_external_writes=False,
        disable_financial_actions=False,
        disable_workers=False,
        disable_self_modification=False,
        disable_production_deploy=False,
        disable_outbound_network=False,
        owner_api_token="dev-owner-token",
        opa_url="http://opa.test",
    )


@pytest.fixture
def auth_headers() -> dict[str, str]:
    return {"Authorization": "Bearer dev-owner-token"}


@pytest.fixture
async def client(opa_mock_transport):
    settings = _settings()
    get_settings.cache_clear()
    http = httpx.AsyncClient(
        transport=opa_mock_transport("allow"), base_url="http://opa.test"
    )
    svc = PolicyService(settings=settings, http_client=http)
    opa = OpaClient(settings=settings, http_client=http)
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_policy_service] = lambda: svc
    app.dependency_overrides[get_opa_client] = lambda: opa
    ac = AsyncClient(transport=ASGITransport(app=app), base_url="http://test")
    try:
        yield ac
    finally:
        await ac.aclose()
        await http.aclose()
        app.dependency_overrides.clear()


async def _db_create_project(name: str) -> str:
    """project.create is not a Gateway tool yet — seed via Core commands."""
    async with SessionLocal() as session:
        project = await commands.create_project(session, name=name, actor_id="owner")
        await session.commit()
        return str(project.id)


async def _gw_create_initiative(
    client: AsyncClient,
    headers: dict[str, str],
    *,
    name: str,
    initiative_type: str,
    **extra: object,
) -> dict:
    payload: dict = {"name": name, "initiative_type": initiative_type, **extra}
    resp = await gateway_execute(
        client, "initiative.create", payload, headers=headers
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["status"] == "ok", body
    return body["result"]


async def _create_linked_task(
    client: AsyncClient,
    headers: dict[str, str],
    *,
    initiative_id: str,
    suffix: str,
) -> str:
    project_id = await _db_create_project(f"p-{suffix}")
    link = await gateway_execute(
        client,
        "project.link_initiative",
        {"project_id": project_id, "initiative_id": initiative_id},
        headers=headers,
    )
    assert link.status_code == 200, link.text
    assert link.json()["status"] == "ok", link.text
    task = await gateway_execute(
        client,
        "task.create",
        {"project_id": project_id, "title": f"t-{suffix}"},
        headers=headers,
    )
    assert task.status_code == 200, task.text
    assert task.json()["status"] == "ok", task.text
    return task.json()["result"]["id"]


@pytest.mark.asyncio
async def test_retired_initiatives_rest_gone(
    client: AsyncClient, auth_headers: dict[str, str]
):
    resp = await client.post(
        "/initiatives",
        headers=auth_headers,
        json={"name": "x", "initiative_type": "OWNER_DIRECTED"},
    )
    assert resp.status_code == 410, resp.text


@pytest.mark.asyncio
async def test_create_all_five_initiative_types(
    client: AsyncClient, auth_headers: dict[str, str]
):
    """INIT-01/02: create all five initiative_type via Gateway."""
    suffix = uuid.uuid4().hex[:8]
    for initiative_type in INITIATIVE_TYPES:
        extra: dict = {}
        if initiative_type == "CLIENT_DELIVERY":
            extra["client_source"] = "inbound"
        result = await _gw_create_initiative(
            client,
            auth_headers,
            name=f"stub-{initiative_type}-{suffix}",
            initiative_type=initiative_type,
            **extra,
        )
        assert result["initiative_type"] == initiative_type


@pytest.mark.asyncio
async def test_client_delivery_client_source_and_auto_project(
    client: AsyncClient, auth_headers: dict[str, str]
):
    """INIT-02/03 / D-15: CLIENT_DELIVERY without source → deny; with source → ok + auto Project."""
    suffix = uuid.uuid4().hex[:8]
    bad = await gateway_execute(
        client,
        "initiative.create",
        {"name": f"cd-no-source-{suffix}", "initiative_type": "CLIENT_DELIVERY"},
        headers=auth_headers,
    )
    assert bad.status_code == 200
    assert bad.json()["status"] == "deny"

    ok = await _gw_create_initiative(
        client,
        auth_headers,
        name=f"cd-with-source-{suffix}",
        initiative_type="CLIENT_DELIVERY",
        client_source="owner_provided",
    )
    assert ok.get("linked_project_id") or ok.get("project_id")
    assert ok["client_source"] == "owner_provided"


@pytest.mark.asyncio
async def test_parent_isolation_child_cost_not_in_parent_sum(
    client: AsyncClient, auth_headers: dict[str, str]
):
    """INIT-04: parent_initiative_id child cost not in parent-only sum."""
    suffix = uuid.uuid4().hex[:8]
    parent = await _gw_create_initiative(
        client,
        auth_headers,
        name=f"parent-{suffix}",
        initiative_type="AUTONOMOUS_COMMERCIAL",
    )
    child = await _gw_create_initiative(
        client,
        auth_headers,
        name=f"child-{suffix}",
        initiative_type="AUTONOMOUS_COMMERCIAL",
        parent_initiative_id=parent["id"],
    )
    child_task = await _create_linked_task(
        client, auth_headers, initiative_id=child["id"], suffix=f"child-{suffix}"
    )
    cost = await gateway_execute(
        client,
        "cost.create",
        {
            "initiative_id": child["id"],
            "task_id": child_task,
            "kind": "model",
            "amount_minor": 7777,
        },
        headers=auth_headers,
    )
    assert cost.status_code == 200, cost.text
    assert cost.json()["status"] == "ok"

    parent_costs = await gateway_execute(
        client,
        "cost.list",
        {"initiative_id": parent["id"]},
        headers=auth_headers,
    )
    assert parent_costs.status_code == 200
    assert parent_costs.json()["result"]["items"] == []

    child_costs = await gateway_execute(
        client,
        "cost.list",
        {"initiative_id": child["id"]},
        headers=auth_headers,
    )
    assert child_costs.status_code == 200
    items = child_costs.json()["result"]["items"]
    assert sum(c["amount_minor"] for c in items) == 7777


@pytest.mark.asyncio
async def test_cost_attribution_requires_task_id(
    client: AsyncClient, auth_headers: dict[str, str]
):
    """COST-01 / D-09 / T-03-02: cost with task_id OK; reject without; amount_minor ≥ 0."""
    suffix = uuid.uuid4().hex[:8]
    initiative = await _gw_create_initiative(
        client,
        auth_headers,
        name=f"cost-{suffix}",
        initiative_type="OWNER_DIRECTED",
    )
    task_id = await _create_linked_task(
        client, auth_headers, initiative_id=initiative["id"], suffix=suffix
    )

    missing = await gateway_execute(
        client,
        "cost.create",
        {"initiative_id": initiative["id"], "kind": "model", "amount_minor": 100},
        headers=auth_headers,
    )
    assert missing.status_code == 200
    assert missing.json()["status"] == "deny"

    negative = await gateway_execute(
        client,
        "cost.create",
        {
            "initiative_id": initiative["id"],
            "task_id": task_id,
            "kind": "model",
            "amount_minor": -1,
        },
        headers=auth_headers,
    )
    assert negative.status_code == 200
    assert negative.json()["status"] == "deny"

    ok = await gateway_execute(
        client,
        "cost.create",
        {
            "initiative_id": initiative["id"],
            "task_id": task_id,
            "kind": "worker",
            "amount_minor": 250,
        },
        headers=auth_headers,
    )
    assert ok.status_code == 200, ok.text
    assert ok.json()["status"] == "ok"
    assert ok.json()["result"]["amount_minor"] == 250

    listed = await gateway_execute(
        client,
        "cost.list",
        {"initiative_id": initiative["id"]},
        headers=auth_headers,
    )
    assert listed.status_code == 200
    assert any(
        c["id"] == ok.json()["result"]["id"] for c in listed.json()["result"]["items"]
    )


@pytest.mark.asyncio
async def test_commercial_aggregate_exclusion(
    client: AsyncClient, auth_headers: dict[str, str]
):
    """COST-02 / D-12 / T-03-03: commercial aggregate excludes OWNER_DIRECTED / INTERNAL."""
    suffix = uuid.uuid4().hex[:8]
    before = await gateway_execute(
        client, "economics.commercial_ai_cost.get", {}, headers=auth_headers
    )
    assert before.status_code == 200, before.text
    baseline = before.json()["result"]["total_minor"]

    owner = await _gw_create_initiative(
        client,
        auth_headers,
        name=f"owner-{suffix}",
        initiative_type="OWNER_DIRECTED",
    )
    commercial = await _gw_create_initiative(
        client,
        auth_headers,
        name=f"comm-{suffix}",
        initiative_type="AUTONOMOUS_COMMERCIAL",
    )
    owner_task = await _create_linked_task(
        client, auth_headers, initiative_id=owner["id"], suffix=f"o-{suffix}"
    )
    comm_task = await _create_linked_task(
        client, auth_headers, initiative_id=commercial["id"], suffix=f"c-{suffix}"
    )
    await gateway_execute(
        client,
        "cost.create",
        {
            "initiative_id": owner["id"],
            "task_id": owner_task,
            "kind": "model",
            "amount_minor": 1111,
        },
        headers=auth_headers,
    )
    await gateway_execute(
        client,
        "cost.create",
        {
            "initiative_id": commercial["id"],
            "task_id": comm_task,
            "kind": "model",
            "amount_minor": 3333,
        },
        headers=auth_headers,
    )

    after = await gateway_execute(
        client, "economics.commercial_ai_cost.get", {}, headers=auth_headers
    )
    assert after.status_code == 200
    body = after.json()["result"]
    assert body["total_minor"] == baseline + 3333
    assert "OWNER_DIRECTED" not in body.get("by_initiative_type", {})


@pytest.mark.asyncio
async def test_client_delivery_economics_margin_not_stored(
    client: AsyncClient, auth_headers: dict[str, str]
):
    """COST-03 / D-01–D-03 / T-03-04: order/acceptance/rework; margin computed, never stored."""
    suffix = uuid.uuid4().hex[:8]
    initiative = await _gw_create_initiative(
        client,
        auth_headers,
        name=f"econ-{suffix}",
        initiative_type="CLIENT_DELIVERY",
        client_source="inbound",
    )
    project_id = initiative["linked_project_id"]
    assert project_id

    tasks = await gateway_execute(
        client,
        "task.list",
        {"initiative_id": initiative["id"]},
        headers=auth_headers,
    )
    assert tasks.status_code == 200
    items = tasks.json()["result"]["items"]
    if not items:
        created = await gateway_execute(
            client,
            "task.create",
            {"project_id": project_id, "title": f"delivery-{suffix}"},
            headers=auth_headers,
        )
        assert created.status_code == 200
        task_id = created.json()["result"]["id"]
    else:
        task_id = items[0]["id"]

    cost = await gateway_execute(
        client,
        "cost.create",
        {
            "initiative_id": initiative["id"],
            "task_id": task_id,
            "kind": "infra",
            "amount_minor": 4000,
        },
        headers=auth_headers,
    )
    assert cost.status_code == 200, cost.text
    assert cost.json()["status"] == "ok"

    patched = await gateway_execute(
        client,
        "project.economics.update",
        {
            "project_id": project_id,
            "order_value_minor": 10000,
            "acceptance_status": "pending",
            "rework_cost_minor": 500,
        },
        headers=auth_headers,
    )
    assert patched.status_code == 200, patched.text
    body = patched.json()["result"]
    assert body["order_value_minor"] == 10000
    assert body["margin_minor"] == 6000

    factory = get_session_factory()
    async with factory() as session:
        cols = (
            await session.execute(
                text(
                    "SELECT column_name FROM information_schema.columns "
                    "WHERE table_schema='core' AND table_name='projects'"
                )
            )
        ).scalars().all()
    assert "margin_minor" not in cols

    bad = await gateway_execute(
        client,
        "project.economics.update",
        {"project_id": project_id, "margin_minor": 1},
        headers=auth_headers,
    )
    assert bad.status_code == 200
    assert bad.json()["status"] == "deny"


@pytest.mark.asyncio
async def test_patch_link_initiative_for_non_delivery_project(
    client: AsyncClient, auth_headers: dict[str, str]
):
    """Owner Bearer link-initiative for non-CLIENT_DELIVERY Project via Gateway."""
    suffix = uuid.uuid4().hex[:8]
    initiative = await _gw_create_initiative(
        client,
        auth_headers,
        name=f"od-{suffix}",
        initiative_type="OWNER_DIRECTED",
    )
    project_id = await _db_create_project(f"legacy-{suffix}")
    linked = await gateway_execute(
        client,
        "project.link_initiative",
        {"project_id": project_id, "initiative_id": initiative["id"]},
        headers=auth_headers,
    )
    assert linked.status_code == 200, linked.text
    assert linked.json()["result"]["initiative_id"] == initiative["id"]

    listed = await gateway_execute(client, "project.list", {}, headers=auth_headers)
    assert listed.status_code == 200
    match = next(p for p in listed.json()["result"]["items"] if p["id"] == project_id)
    assert match["initiative_id"] == initiative["id"]


@pytest.mark.asyncio
async def test_link_initiative_replaces_previous_project(
    client: AsyncClient, auth_headers: dict[str, str]
):
    """Owner UI 1:1: linking a new project detaches the previous one."""
    suffix = uuid.uuid4().hex[:8]
    initiative = await _gw_create_initiative(
        client,
        auth_headers,
        name=f"link-swap-{suffix}",
        initiative_type="OWNER_DIRECTED",
    )
    first_id = await _db_create_project(f"first-{suffix}")
    second_id = await _db_create_project(f"second-{suffix}")

    r1 = await gateway_execute(
        client,
        "project.link_initiative",
        {"project_id": first_id, "initiative_id": initiative["id"]},
        headers=auth_headers,
    )
    assert r1.status_code == 200, r1.text

    r2 = await gateway_execute(
        client,
        "project.link_initiative",
        {"project_id": second_id, "initiative_id": initiative["id"]},
        headers=auth_headers,
    )
    assert r2.status_code == 200, r2.text

    detail = await gateway_execute(
        client,
        "initiative.get",
        {"initiative_id": initiative["id"]},
        headers=auth_headers,
    )
    assert detail.status_code == 200
    body = detail.json()["result"]
    assert body["linked_project_id"] == second_id
    assert len(body["linked_projects"]) == 1

    listed = await gateway_execute(client, "project.list", {}, headers=auth_headers)
    by_id = {p["id"]: p for p in listed.json()["result"]["items"]}
    assert by_id[first_id]["initiative_id"] is None
    assert by_id[second_id]["initiative_id"] == initiative["id"]


@pytest.mark.asyncio
async def test_unauthorized_gateway(client: AsyncClient):
    resp = await gateway_execute(
        client,
        "initiative.create",
        {"name": "x", "initiative_type": "OWNER_DIRECTED"},
        headers={},
    )
    assert resp.status_code == 401
