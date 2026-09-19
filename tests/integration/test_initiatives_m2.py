"""Wave 0 Nyquist stubs — Initiatives M2 API (INIT-01..04, COST-01..03).

M0 coexistence: full M0 regression remains in tests/integration/test_api_m0.py.
Threats: T-03-01..04 — enum reject, task_id/amount, commercial exclusion, margin not stored.
Unskip in later waves when routes/domain exist.
"""

from __future__ import annotations

import os

import pytest
from httpx import ASGITransport, AsyncClient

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

SKIP_REASON = "M2 Wave 0 stub — unskip in later plan"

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


@pytest.mark.asyncio
@pytest.mark.skip(reason=SKIP_REASON)
async def test_create_all_five_initiative_types(client: AsyncClient, auth_headers: dict[str, str]):
    """INIT-01/02: create all five initiative_type via API."""
    for initiative_type in INITIATIVE_TYPES:
        body: dict = {"name": f"stub-{initiative_type}", "initiative_type": initiative_type}
        if initiative_type == "CLIENT_DELIVERY":
            body["client_source"] = "inbound"
        resp = await client.post("/initiatives", headers=auth_headers, json=body)
        assert resp.status_code == 201, resp.text
        assert resp.json()["initiative_type"] == initiative_type


@pytest.mark.asyncio
@pytest.mark.skip(reason=SKIP_REASON)
async def test_client_delivery_client_source_and_auto_project(
    client: AsyncClient, auth_headers: dict[str, str]
):
    """INIT-02/03 / D-15: CLIENT_DELIVERY without source → 4xx; with source → 201 + auto Project."""
    bad = await client.post(
        "/initiatives",
        headers=auth_headers,
        json={"name": "cd-no-source", "initiative_type": "CLIENT_DELIVERY"},
    )
    assert bad.status_code >= 400

    ok = await client.post(
        "/initiatives",
        headers=auth_headers,
        json={
            "name": "cd-with-source",
            "initiative_type": "CLIENT_DELIVERY",
            "client_source": "owner_provided",
        },
    )
    assert ok.status_code == 201, ok.text
    body = ok.json()
    assert body.get("linked_project_id") or body.get("project_id")


@pytest.mark.asyncio
@pytest.mark.skip(reason=SKIP_REASON)
async def test_parent_isolation_child_cost_not_in_parent_sum(
    client: AsyncClient, auth_headers: dict[str, str]
):
    """INIT-04: parent_initiative_id child cost not in parent-only sum."""
    # When implemented: create parent + child; POST cost on child; parent costs sum excludes child.
    assert client is not None
    assert auth_headers is not None


@pytest.mark.asyncio
@pytest.mark.skip(reason=SKIP_REASON)
async def test_cost_attribution_requires_task_id(client: AsyncClient, auth_headers: dict[str, str]):
    """COST-01 / D-09 / T-03-02: POST cost with task_id OK; reject without task_id; amount_minor ≥ 0."""
    # When implemented: create initiative + project + task; POST /initiatives/{id}/costs
    assert client is not None
    assert auth_headers is not None


@pytest.mark.asyncio
@pytest.mark.skip(reason=SKIP_REASON)
async def test_commercial_aggregate_exclusion(client: AsyncClient, auth_headers: dict[str, str]):
    """COST-02 / D-12 / T-03-03: commercial aggregate excludes OWNER_DIRECTED / INTERNAL."""
    resp = await client.get("/economics/commercial-ai-cost", headers=auth_headers)
    assert resp.status_code == 200
    # Assert totals omit non-commercial types when unskipped.


@pytest.mark.asyncio
@pytest.mark.skip(reason=SKIP_REASON)
async def test_client_delivery_economics_margin_not_stored(
    client: AsyncClient, auth_headers: dict[str, str]
):
    """COST-03 / D-01–D-03 / T-03-04: order/acceptance/rework; margin computed, never stored."""
    # When implemented: PATCH economics; GET shows margin; DB has no margin column.
    assert client is not None
    assert auth_headers is not None


@pytest.mark.asyncio
@pytest.mark.skip(reason=SKIP_REASON)
async def test_patch_link_initiative_for_non_delivery_project(
    client: AsyncClient, auth_headers: dict[str, str]
):
    """Open-question: Owner Bearer PATCH link-initiative for non-CLIENT_DELIVERY Project."""
    # When implemented: create Project (M0) + OWNER_DIRECTED Initiative; PATCH /projects/{id}/link-initiative
    assert client is not None
    assert auth_headers is not None


@pytest.mark.asyncio
@pytest.mark.skip(reason=SKIP_REASON)
async def test_m0_coexistence_note():
    """M0 coexistence: full suite remains tests/integration/test_api_m0.py (do not replace)."""
    from pathlib import Path

    m0 = Path(__file__).with_name("test_api_m0.py")
    assert m0.is_file()
