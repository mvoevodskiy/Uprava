"""Initiatives M2 API integration (INIT-01..04, COST-01..03).

M0 coexistence: full M0 regression remains in tests/integration/test_api_m0.py.
Threats: T-03-01..04 — enum reject, task_id/amount, commercial exclusion, margin not stored.
"""

from __future__ import annotations

import os
import uuid

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text

# Ensure settings load before app import (same harness as test_api_m0.py)
os.environ.setdefault("OWNER_API_TOKEN", "dev-owner-token")
os.environ.setdefault(
    "DATABASE_URL", "postgresql+asyncpg://uprava:uprava@127.0.0.1:5434/uprava"
)
os.environ.setdefault(
    "DATABASE_URL_SYNC",
    "postgresql+psycopg://uprava:uprava@127.0.0.1:5434/uprava",
)
os.environ.setdefault("REDIS_URL", "redis://127.0.0.1:6381/0")

from apps.api.main import create_app
from apps.api.settings import get_settings
from storage.db.session import get_session_factory

INITIATIVE_TYPES = (
    "OWNER_DIRECTED",
    "OWNER_SPONSORED_COMMERCIAL",
    "AUTONOMOUS_COMMERCIAL",
    "CLIENT_DELIVERY",
    "INTERNAL_CAPABILITY",
)


@pytest.fixture
def auth_headers() -> dict[str, str]:
    return {"Authorization": "Bearer dev-owner-token"}


@pytest.fixture
async def client():
    get_settings.cache_clear()
    app = create_app()
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        yield ac


async def _create_linked_task(
    client: AsyncClient,
    headers: dict[str, str],
    *,
    initiative_id: str,
    suffix: str,
) -> str:
    """Create Project linked to initiative + Task (Pitfall 1 for non-CLIENT_DELIVERY)."""
    project = await client.post(
        "/projects", headers=headers, json={"name": f"p-{suffix}"}
    )
    assert project.status_code == 201, project.text
    project_id = project.json()["id"]
    link = await client.patch(
        f"/projects/{project_id}/link-initiative",
        headers=headers,
        json={"initiative_id": initiative_id},
    )
    assert link.status_code == 200, link.text
    task = await client.post(
        "/tasks",
        headers=headers,
        json={"project_id": project_id, "title": f"t-{suffix}"},
    )
    assert task.status_code == 201, task.text
    return task.json()["id"]


@pytest.mark.asyncio
async def test_create_all_five_initiative_types(
    client: AsyncClient, auth_headers: dict[str, str]
):
    """INIT-01/02: create all five initiative_type via API."""
    suffix = uuid.uuid4().hex[:8]
    for initiative_type in INITIATIVE_TYPES:
        body: dict = {
            "name": f"stub-{initiative_type}-{suffix}",
            "initiative_type": initiative_type,
        }
        if initiative_type == "CLIENT_DELIVERY":
            body["client_source"] = "inbound"
        resp = await client.post("/initiatives", headers=auth_headers, json=body)
        assert resp.status_code == 201, resp.text
        assert resp.json()["initiative_type"] == initiative_type


@pytest.mark.asyncio
async def test_client_delivery_client_source_and_auto_project(
    client: AsyncClient, auth_headers: dict[str, str]
):
    """INIT-02/03 / D-15: CLIENT_DELIVERY without source → 4xx; with source → 201 + auto Project."""
    suffix = uuid.uuid4().hex[:8]
    bad = await client.post(
        "/initiatives",
        headers=auth_headers,
        json={"name": f"cd-no-source-{suffix}", "initiative_type": "CLIENT_DELIVERY"},
    )
    assert bad.status_code >= 400

    ok = await client.post(
        "/initiatives",
        headers=auth_headers,
        json={
            "name": f"cd-with-source-{suffix}",
            "initiative_type": "CLIENT_DELIVERY",
            "client_source": "owner_provided",
        },
    )
    assert ok.status_code == 201, ok.text
    body = ok.json()
    assert body.get("linked_project_id") or body.get("project_id")
    assert body["client_source"] == "owner_provided"


@pytest.mark.asyncio
async def test_parent_isolation_child_cost_not_in_parent_sum(
    client: AsyncClient, auth_headers: dict[str, str]
):
    """INIT-04: parent_initiative_id child cost not in parent-only sum."""
    suffix = uuid.uuid4().hex[:8]
    parent = await client.post(
        "/initiatives",
        headers=auth_headers,
        json={"name": f"parent-{suffix}", "initiative_type": "AUTONOMOUS_COMMERCIAL"},
    )
    assert parent.status_code == 201, parent.text
    parent_id = parent.json()["id"]

    child = await client.post(
        "/initiatives",
        headers=auth_headers,
        json={
            "name": f"child-{suffix}",
            "initiative_type": "AUTONOMOUS_COMMERCIAL",
            "parent_initiative_id": parent_id,
        },
    )
    assert child.status_code == 201, child.text
    child_id = child.json()["id"]

    child_task = await _create_linked_task(
        client, auth_headers, initiative_id=child_id, suffix=f"child-{suffix}"
    )
    cost = await client.post(
        f"/initiatives/{child_id}/costs",
        headers=auth_headers,
        json={"task_id": child_task, "kind": "model", "amount_minor": 7777},
    )
    assert cost.status_code == 201, cost.text

    parent_costs = await client.get(
        f"/initiatives/{parent_id}/costs", headers=auth_headers
    )
    assert parent_costs.status_code == 200, parent_costs.text
    assert parent_costs.json() == []

    child_costs = await client.get(
        f"/initiatives/{child_id}/costs", headers=auth_headers
    )
    assert child_costs.status_code == 200
    assert sum(c["amount_minor"] for c in child_costs.json()) == 7777


@pytest.mark.asyncio
async def test_cost_attribution_requires_task_id(
    client: AsyncClient, auth_headers: dict[str, str]
):
    """COST-01 / D-09 / T-03-02: POST cost with task_id OK; reject without task_id; amount_minor ≥ 0."""
    suffix = uuid.uuid4().hex[:8]
    init = await client.post(
        "/initiatives",
        headers=auth_headers,
        json={"name": f"cost-{suffix}", "initiative_type": "OWNER_DIRECTED"},
    )
    assert init.status_code == 201, init.text
    initiative_id = init.json()["id"]
    task_id = await _create_linked_task(
        client, auth_headers, initiative_id=initiative_id, suffix=suffix
    )

    missing = await client.post(
        f"/initiatives/{initiative_id}/costs",
        headers=auth_headers,
        json={"kind": "model", "amount_minor": 100},
    )
    assert missing.status_code >= 400

    negative = await client.post(
        f"/initiatives/{initiative_id}/costs",
        headers=auth_headers,
        json={"task_id": task_id, "kind": "model", "amount_minor": -1},
    )
    assert negative.status_code >= 400

    ok = await client.post(
        f"/initiatives/{initiative_id}/costs",
        headers=auth_headers,
        json={"task_id": task_id, "kind": "worker", "amount_minor": 250},
    )
    assert ok.status_code == 201, ok.text
    assert ok.json()["amount_minor"] == 250
    assert ok.json()["kind"] == "worker"

    listed = await client.get(
        f"/initiatives/{initiative_id}/costs", headers=auth_headers
    )
    assert listed.status_code == 200
    assert any(c["id"] == ok.json()["id"] for c in listed.json())


@pytest.mark.asyncio
async def test_commercial_aggregate_exclusion(
    client: AsyncClient, auth_headers: dict[str, str]
):
    """COST-02 / D-12 / T-03-03: commercial aggregate excludes OWNER_DIRECTED / INTERNAL."""
    suffix = uuid.uuid4().hex[:8]
    before = await client.get("/economics/commercial-ai-cost", headers=auth_headers)
    assert before.status_code == 200, before.text
    baseline = before.json()["total_minor"]
    assert before.json()["ratio"] is None

    owner = await client.post(
        "/initiatives",
        headers=auth_headers,
        json={"name": f"owner-{suffix}", "initiative_type": "OWNER_DIRECTED"},
    )
    assert owner.status_code == 201, owner.text
    commercial = await client.post(
        "/initiatives",
        headers=auth_headers,
        json={
            "name": f"comm-{suffix}",
            "initiative_type": "AUTONOMOUS_COMMERCIAL",
        },
    )
    assert commercial.status_code == 201, commercial.text

    owner_task = await _create_linked_task(
        client, auth_headers, initiative_id=owner.json()["id"], suffix=f"o-{suffix}"
    )
    comm_task = await _create_linked_task(
        client, auth_headers, initiative_id=commercial.json()["id"], suffix=f"c-{suffix}"
    )

    owner_cost = await client.post(
        f"/initiatives/{owner.json()['id']}/costs",
        headers=auth_headers,
        json={"task_id": owner_task, "kind": "model", "amount_minor": 1111},
    )
    assert owner_cost.status_code == 201, owner_cost.text
    comm_cost = await client.post(
        f"/initiatives/{commercial.json()['id']}/costs",
        headers=auth_headers,
        json={"task_id": comm_task, "kind": "model", "amount_minor": 3333},
    )
    assert comm_cost.status_code == 201, comm_cost.text

    after = await client.get("/economics/commercial-ai-cost", headers=auth_headers)
    assert after.status_code == 200
    body = after.json()
    assert body["ratio"] is None
    assert body["total_minor"] == baseline + 3333
    assert "OWNER_DIRECTED" not in body.get("by_initiative_type", {})


@pytest.mark.asyncio
async def test_client_delivery_economics_margin_not_stored(
    client: AsyncClient, auth_headers: dict[str, str]
):
    """COST-03 / D-01–D-03 / T-03-04: order/acceptance/rework; margin computed, never stored."""
    suffix = uuid.uuid4().hex[:8]
    init = await client.post(
        "/initiatives",
        headers=auth_headers,
        json={
            "name": f"econ-{suffix}",
            "initiative_type": "CLIENT_DELIVERY",
            "client_source": "inbound",
        },
    )
    assert init.status_code == 201, init.text
    initiative = init.json()
    project_id = initiative["linked_project_id"]
    assert project_id

    tasks = await client.get(
        f"/initiatives/{initiative['id']}/tasks", headers=auth_headers
    )
    # Auto project may have no tasks yet — create one
    if not tasks.json():
        task = await client.post(
            "/tasks",
            headers=auth_headers,
            json={"project_id": project_id, "title": f"delivery-{suffix}"},
        )
        assert task.status_code == 201, task.text
        task_id = task.json()["id"]
    else:
        task_id = tasks.json()[0]["id"]

    cost = await client.post(
        f"/initiatives/{initiative['id']}/costs",
        headers=auth_headers,
        json={"task_id": task_id, "kind": "infra", "amount_minor": 4000},
    )
    assert cost.status_code == 201, cost.text

    patched = await client.patch(
        f"/projects/{project_id}/economics",
        headers=auth_headers,
        json={
            "order_value_minor": 10000,
            "acceptance_status": "pending",
            "rework_cost_minor": 500,
        },
    )
    assert patched.status_code == 200, patched.text
    body = patched.json()
    assert body["order_value_minor"] == 10000
    assert body["acceptance_status"] == "pending"
    assert body["rework_cost_minor"] == 500
    assert body["margin_minor"] == 6000  # 10000 - 4000

    # Margin must not be a DB column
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
    assert "margin" not in cols

    # Reject margin in body
    bad = await client.patch(
        f"/projects/{project_id}/economics",
        headers=auth_headers,
        json={"margin_minor": 1},
    )
    assert bad.status_code >= 400


@pytest.mark.asyncio
async def test_patch_link_initiative_for_non_delivery_project(
    client: AsyncClient, auth_headers: dict[str, str]
):
    """Open-question: Owner Bearer PATCH link-initiative for non-CLIENT_DELIVERY Project."""
    suffix = uuid.uuid4().hex[:8]
    init = await client.post(
        "/initiatives",
        headers=auth_headers,
        json={"name": f"od-{suffix}", "initiative_type": "OWNER_DIRECTED"},
    )
    assert init.status_code == 201, init.text
    initiative_id = init.json()["id"]

    project = await client.post(
        "/projects", headers=auth_headers, json={"name": f"legacy-{suffix}"}
    )
    assert project.status_code == 201, project.text
    body = project.json()
    assert body.get("initiative_id") is None

    linked = await client.patch(
        f"/projects/{body['id']}/link-initiative",
        headers=auth_headers,
        json={"initiative_id": initiative_id},
    )
    assert linked.status_code == 200, linked.text
    assert linked.json()["initiative_id"] == initiative_id

    listed = await client.get("/projects", headers=auth_headers)
    assert listed.status_code == 200
    match = next(p for p in listed.json() if p["id"] == body["id"])
    assert match["initiative_id"] == initiative_id


@pytest.mark.asyncio
async def test_link_initiative_replaces_previous_project(
    client: AsyncClient, auth_headers: dict[str, str]
):
    """Owner UI 1:1: linking a new project detaches the previous one."""
    suffix = uuid.uuid4().hex[:8]
    init = await client.post(
        "/initiatives",
        headers=auth_headers,
        json={"name": f"link-swap-{suffix}", "initiative_type": "OWNER_DIRECTED"},
    )
    assert init.status_code == 201, init.text
    initiative_id = init.json()["id"]

    first = await client.post(
        "/projects", headers=auth_headers, json={"name": f"first-{suffix}"}
    )
    second = await client.post(
        "/projects", headers=auth_headers, json={"name": f"second-{suffix}"}
    )
    assert first.status_code == 201 and second.status_code == 201
    first_id = first.json()["id"]
    second_id = second.json()["id"]

    r1 = await client.patch(
        f"/projects/{first_id}/link-initiative",
        headers=auth_headers,
        json={"initiative_id": initiative_id},
    )
    assert r1.status_code == 200, r1.text

    r2 = await client.patch(
        f"/projects/{second_id}/link-initiative",
        headers=auth_headers,
        json={"initiative_id": initiative_id},
    )
    assert r2.status_code == 200, r2.text

    detail = await client.get(f"/initiatives/{initiative_id}", headers=auth_headers)
    assert detail.status_code == 200
    body = detail.json()
    assert body["linked_project_id"] == second_id
    assert len(body["linked_projects"]) == 1
    assert body["linked_projects"][0]["id"] == second_id

    listed = await client.get("/projects", headers=auth_headers)
    by_id = {p["id"]: p for p in listed.json()}
    assert by_id[first_id]["initiative_id"] is None
    assert by_id[second_id]["initiative_id"] == initiative_id


@pytest.mark.asyncio
async def test_m0_coexistence_note():
    """M0 coexistence: full suite remains tests/integration/test_api_m0.py (do not replace)."""
    from pathlib import Path

    m0 = Path(__file__).with_name("test_api_m0.py")
    assert m0.is_file()


@pytest.mark.asyncio
async def test_unauthorized_initiatives(client: AsyncClient):
    resp = await client.post(
        "/initiatives", json={"name": "x", "initiative_type": "OWNER_DIRECTED"}
    )
    assert resp.status_code == 401
