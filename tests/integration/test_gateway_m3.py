"""Gateway M3 integration tests (PLT-03, COST-01).

Full matrix unskipped across 04-03..04-10. Plan 04-10: allow/deny + gone_410.
"""

from __future__ import annotations

import os
import hashlib
import uuid

import httpx
import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import delete, func, select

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
from storage.db.models import Agent, AgentCredential, Initiative
from storage.db.session import get_session_factory
from tests.conftest import agent_auth_headers, gateway_execute, issue_agent_token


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
async def gateway_client(opa_mock_transport):
    """ASGI client with OPA allow mock for Gateway smoke."""
    settings = _settings()
    get_settings.cache_clear()
    transport = opa_mock_transport("allow")
    http = httpx.AsyncClient(transport=transport, base_url="http://opa.test")
    svc = PolicyService(settings=settings, http_client=http)
    opa = OpaClient(settings=settings, http_client=http)

    app = create_app()
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_policy_service] = lambda: svc
    app.dependency_overrides[get_opa_client] = lambda: opa

    client = AsyncClient(transport=ASGITransport(app=app), base_url="http://test")
    try:
        yield client, app, http
    finally:
        await client.aclose()
        await http.aclose()
        app.dependency_overrides.clear()


async def _count_initiatives_named(name: str) -> int:
    factory = get_session_factory()
    async with factory() as session:
        result = await session.execute(
            select(func.count()).select_from(Initiative).where(Initiative.name == name)
        )
        return int(result.scalar_one())


@pytest.mark.asyncio
async def test_gateway_allow_deny(opa_mock_transport, auth_headers):
    """PLT-03: domain mutate via Gateway+OPA allow changes SoT; deny → no SoT change."""
    suffix = uuid.uuid4().hex[:8]
    allow_name = f"gw-allow-{suffix}"
    deny_name = f"gw-deny-{suffix}"

    # --- allow path ---
    settings = _settings()
    get_settings.cache_clear()
    allow_http = httpx.AsyncClient(
        transport=opa_mock_transport("allow"), base_url="http://opa.test"
    )
    allow_svc = PolicyService(settings=settings, http_client=allow_http)
    allow_opa = OpaClient(settings=settings, http_client=allow_http)
    allow_app = create_app()
    allow_app.dependency_overrides[get_settings] = lambda: settings
    allow_app.dependency_overrides[get_policy_service] = lambda: allow_svc
    allow_app.dependency_overrides[get_opa_client] = lambda: allow_opa

    async with AsyncClient(
        transport=ASGITransport(app=allow_app), base_url="http://test"
    ) as client:
        before = await _count_initiatives_named(allow_name)
        resp = await gateway_execute(
            client,
            "initiative.create",
            {"name": allow_name, "initiative_type": "OWNER_DIRECTED"},
            headers=auth_headers,
        )
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["status"] == "ok"
        assert body["result"]["name"] == allow_name
        after = await _count_initiatives_named(allow_name)
        assert after == before + 1

    await allow_http.aclose()
    allow_app.dependency_overrides.clear()

    # --- deny path ---
    deny_http = httpx.AsyncClient(
        transport=opa_mock_transport("deny"), base_url="http://opa.test"
    )
    deny_svc = PolicyService(settings=settings, http_client=deny_http)
    deny_opa = OpaClient(settings=settings, http_client=deny_http)
    deny_app = create_app()
    deny_app.dependency_overrides[get_settings] = lambda: settings
    deny_app.dependency_overrides[get_policy_service] = lambda: deny_svc
    deny_app.dependency_overrides[get_opa_client] = lambda: deny_opa

    async with AsyncClient(
        transport=ASGITransport(app=deny_app), base_url="http://test"
    ) as client:
        before_deny = await _count_initiatives_named(deny_name)
        resp = await gateway_execute(
            client,
            "initiative.create",
            {"name": deny_name, "initiative_type": "OWNER_DIRECTED"},
            headers=auth_headers,
        )
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["status"] == "deny"
        after_deny = await _count_initiatives_named(deny_name)
        assert after_deny == before_deny

    await deny_http.aclose()
    deny_app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_gone_410(gateway_client, auth_headers):
    """POST /initiatives and POST /actions/request → 410; Gateway create succeeds when allow."""
    client, _app, _http = gateway_client

    init = await client.post(
        "/initiatives",
        headers=auth_headers,
        json={"name": "gone-rest", "initiative_type": "OWNER_DIRECTED"},
    )
    assert init.status_code == 410, init.text

    action = await client.post(
        "/actions/request",
        headers=auth_headers,
        json={
            "action_type": "research_inside_task_budget",
            "resource": {},
            "environment": "dev",
        },
    )
    assert action.status_code == 410, action.text

    approvals = await client.get("/approvals", headers=auth_headers)
    assert approvals.status_code == 410, approvals.text

    live = await client.get("/health/live")
    assert live.status_code == 200
    ver = await client.get("/version")
    assert ver.status_code == 200

    suffix = uuid.uuid4().hex[:8]
    gw = await gateway_execute(
        client,
        "initiative.create",
        {"name": f"gone-gw-{suffix}", "initiative_type": "OWNER_DIRECTED"},
        headers=auth_headers,
    )
    assert gw.status_code == 200, gw.text
    assert gw.json()["status"] == "ok"


@pytest.mark.asyncio
async def test_agent_deny(opa_mock_transport, auth_headers):
    """Agent cannot Owner-only tools (credential issue / policy revoke); Owner allow.

    D-14: credential is per-Agent FK; after revoke Agent Bearer → 401 (D-16/D-22).
    """
    settings = _settings()
    get_settings.cache_clear()
    http = httpx.AsyncClient(
        transport=opa_mock_transport("capability"), base_url="http://opa.test"
    )
    svc = PolicyService(settings=settings, http_client=http)
    opa = OpaClient(settings=settings, http_client=http)
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_policy_service] = lambda: svc
    app.dependency_overrides[get_opa_client] = lambda: opa

    agent_id, plaintext = await issue_agent_token()
    agent_headers = agent_auth_headers(plaintext)

    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://test"
    ) as client:
        # Agent denied on credential issue (Owner-only)
        denied_issue = await gateway_execute(
            client,
            "agent.credential.issue",
            {"agent_id": str(agent_id)},
            headers=agent_headers,
        )
        assert denied_issue.status_code == 200, denied_issue.text
        assert denied_issue.json()["status"] == "deny"

        # Agent denied on policy.revoke (Owner-only)
        denied_revoke = await gateway_execute(
            client,
            "policy.revoke",
            {"action_type": "outbound_inside_limit"},
            headers=agent_headers,
        )
        assert denied_revoke.status_code == 200, denied_revoke.text
        assert denied_revoke.json()["status"] == "deny"

        # Owner can issue a credential for the same agent
        owner_issue = await gateway_execute(
            client,
            "agent.credential.issue",
            {"agent_id": str(agent_id)},
            headers=auth_headers,
        )
        assert owner_issue.status_code == 200, owner_issue.text
        assert owner_issue.json()["status"] == "ok"
        issued = owner_issue.json()["result"]
        assert "token" in issued
        assert issued["agent_id"] == str(agent_id)
        second_token = issued["token"]
        second_cred_id = issued["credential_id"]

        # Agent allowed on a capability they hold (runtime.inspect stub → ok/not_implemented)
        agent_ok = await gateway_execute(
            client,
            "gateway.echo",
            {"ping": True},
            headers=agent_headers,
        )
        assert agent_ok.status_code == 200, agent_ok.text
        assert agent_ok.json()["status"] == "ok"

        # Owner revokes the first (inserted) credential matching issue_agent_token hash
        factory = get_session_factory()
        async with factory() as session:
            rows = (
                await session.execute(
                    select(AgentCredential).where(AgentCredential.agent_id == agent_id)
                )
            ).scalars().all()
            first_hash = hashlib.sha256(plaintext.encode("utf-8")).hexdigest()
            first_cred = next(r for r in rows if r.token_hash == first_hash)

        rev = await gateway_execute(
            client,
            "agent.credential.revoke",
            {"credential_id": str(first_cred.id), "agent_id": str(agent_id)},
            headers=auth_headers,
        )
        assert rev.status_code == 200, rev.text
        assert rev.json()["status"] == "ok"

        # After revoke: first Agent Bearer → 401
        after = await client.post(
            "/v1/gateway/execute",
            headers=agent_headers,
            json={
                "tool_id": "gateway.echo",
                "payload": {},
                "idempotency_key": str(uuid.uuid4()),
            },
        )
        assert after.status_code == 401, after.text

        # Second issued token still works until revoked
        second_headers = agent_auth_headers(second_token)
        still = await gateway_execute(
            client,
            "gateway.echo",
            {"still": True},
            headers=second_headers,
        )
        assert still.status_code == 200, still.text
        assert still.json()["status"] == "ok"

        # Cleanup second cred + agent
        await gateway_execute(
            client,
            "agent.credential.revoke",
            {"credential_id": second_cred_id, "agent_id": str(agent_id)},
            headers=auth_headers,
        )

    await http.aclose()
    app.dependency_overrides.clear()

    factory = get_session_factory()
    async with factory() as session:
        await session.execute(
            delete(AgentCredential).where(AgentCredential.agent_id == agent_id)
        )
        await session.execute(delete(Agent).where(Agent.id == agent_id))
        await session.commit()


@pytest.mark.asyncio
async def test_idempotency(gateway_client, auth_headers):
    """04-03 smoke: missing key → 400; stub write execute + replay same key."""
    client, _app, _http = gateway_client

    missing = await client.post(
        "/v1/gateway/execute",
        headers=auth_headers,
        json={"tool_id": "gateway.echo", "payload": {"x": 1}},
    )
    assert missing.status_code == 400, missing.text

    key = str(uuid.uuid4())
    first = await client.post(
        "/v1/gateway/execute",
        headers=auth_headers,
        json={
            "tool_id": "gateway.echo_write",
            "payload": {"hello": "world"},
            "idempotency_key": key,
        },
    )
    assert first.status_code == 200, first.text
    body = first.json()
    assert body["status"] == "ok"
    assert body["result"]["echo"]["hello"] == "world"

    replay = await client.post(
        "/v1/gateway/execute",
        headers=auth_headers,
        json={
            "tool_id": "gateway.echo_write",
            "payload": {"hello": "world"},
            "idempotency_key": key,
        },
    )
    assert replay.status_code == 200, replay.text
    assert replay.json()["status"] == "ok"
    assert replay.json()["result"]["echo"]["hello"] == "world"


@pytest.mark.asyncio
async def test_section22(opa_mock_transport, auth_headers):
    """§22 via Gateway: registry coverage, D-04 no side effect, approve→effect, 410 (D-35/D-37)."""
    import json

    from domain.tools.registry import get_registry, reset_registry_for_tests
    from governance.protected_actions.registry import ACTION_TYPES
    from storage.db.models import Approval, AuditEvent
    from tests.conftest import OPA_DECISION_PATH, OPA_MATRIX_PATH

    reset_registry_for_tests()
    reg = get_registry()
    s22_ids = {tid for tid in reg.ids() if tid in ACTION_TYPES}
    assert len(s22_ids) == len(ACTION_TYPES)
    for tid in ACTION_TYPES:
        spec = reg.require(tid)
        assert spec.is_write is True
        assert spec.risk_class == "R2"

    settings = _settings()
    get_settings.cache_clear()

    def section22_gate_handler(request: httpx.Request) -> httpx.Response:
        """approval_required only for §22 ACTION_TYPES; allow approval.* / other tools."""
        path = request.url.path
        if path == OPA_MATRIX_PATH and request.method == "PUT":
            return httpx.Response(204)
        if path == OPA_DECISION_PATH and request.method == "POST":
            try:
                body = json.loads(request.content.decode("utf-8") or "{}")
            except (json.JSONDecodeError, UnicodeDecodeError):
                body = {}
            tool = ((body.get("input") or {}).get("action") or {}).get("tool")
            if tool in ACTION_TYPES:
                return httpx.Response(
                    200,
                    json={
                        "result": {
                            "allow": True,
                            "approval_required": True,
                            "constraints": {},
                        }
                    },
                )
            return httpx.Response(
                200,
                json={
                    "result": {
                        "allow": True,
                        "approval_required": False,
                        "constraints": {},
                    }
                },
            )
        return httpx.Response(404)

    # --- approval_required: D-04 body, Approval SoT, NO section22.executed ---
    ar_http = httpx.AsyncClient(
        transport=httpx.MockTransport(section22_gate_handler),
        base_url="http://opa.test",
    )
    ar_svc = PolicyService(settings=settings, http_client=ar_http)
    ar_opa = OpaClient(settings=settings, http_client=ar_http)
    ar_app = create_app()
    ar_app.dependency_overrides[get_settings] = lambda: settings
    ar_app.dependency_overrides[get_policy_service] = lambda: ar_svc
    ar_app.dependency_overrides[get_opa_client] = lambda: ar_opa

    marker = uuid.uuid4().hex[:8]
    tool_id = "spend_above_limit"
    async with AsyncClient(
        transport=ASGITransport(app=ar_app), base_url="http://test"
    ) as client:
        # POST /actions/request remains 410
        gone = await client.post(
            "/actions/request",
            headers=auth_headers,
            json={"action_type": tool_id, "resource": {}, "environment": "dev"},
        )
        assert gone.status_code == 410, gone.text

        factory = get_session_factory()
        async with factory() as session:
            before_fx = int(
                (
                    await session.execute(
                        select(func.count())
                        .select_from(AuditEvent)
                        .where(
                            AuditEvent.event_type == "section22.executed",
                            AuditEvent.resource_id == tool_id,
                        )
                    )
                ).scalar_one()
            )

        resp = await gateway_execute(
            client,
            tool_id,
            {"resource": {"marker": marker}, "environment": "dev"},
            headers=auth_headers,
        )
        assert resp.status_code in (200, 202), resp.text
        body = resp.json()
        assert body["status"] == "approval_required"
        assert body.get("approval_id"), body
        approval_id = body["approval_id"]

        async with factory() as session:
            after_fx = int(
                (
                    await session.execute(
                        select(func.count())
                        .select_from(AuditEvent)
                        .where(
                            AuditEvent.event_type == "section22.executed",
                            AuditEvent.resource_id == tool_id,
                        )
                    )
                ).scalar_one()
            )
            assert after_fx == before_fx, "approval_required must not execute side effect"
            approval = await session.get(Approval, uuid.UUID(str(approval_id)))
            assert approval is not None
            assert approval.status == "PENDING"

        # Owner approve via Gateway
        get_ap = await gateway_execute(
            client,
            "approval.get",
            {"approval_id": approval_id},
            headers=auth_headers,
        )
        assert get_ap.status_code == 200, get_ap.text
        assert get_ap.json()["status"] == "ok"
        version = get_ap.json()["result"]["version"]

        approved = await gateway_execute(
            client,
            "approval.approve",
            {"approval_id": approval_id, "version": version},
            headers=auth_headers,
        )
        assert approved.status_code == 200, approved.text
        assert approved.json()["status"] == "ok"
        assert approved.json()["result"]["status"] == "APPROVED"

        # Still no effect until explicit post-approve execute
        async with factory() as session:
            mid_fx = int(
                (
                    await session.execute(
                        select(func.count())
                        .select_from(AuditEvent)
                        .where(
                            AuditEvent.event_type == "section22.executed",
                            AuditEvent.resource_id == tool_id,
                        )
                    )
                ).scalar_one()
            )
            assert mid_fx == before_fx

        # Effect proceeds with approved_approval_id (D-37) even though OPA still
        # reports approval_required.
        effect = await gateway_execute(
            client,
            tool_id,
            {
                "resource": {"marker": marker},
                "environment": "dev",
                "approved_approval_id": approval_id,
            },
            headers=auth_headers,
        )
        assert effect.status_code == 200, effect.text
        assert effect.json()["status"] == "ok"
        assert effect.json()["result"]["executed"] is True

        async with factory() as session:
            after_ok = int(
                (
                    await session.execute(
                        select(func.count())
                        .select_from(AuditEvent)
                        .where(
                            AuditEvent.event_type == "section22.executed",
                            AuditEvent.resource_id == tool_id,
                        )
                    )
                ).scalar_one()
            )
            assert after_ok == before_fx + 1

    await ar_http.aclose()
    ar_app.dependency_overrides.clear()

    # --- allow path: direct side effect without Approval ---
    allow_http = httpx.AsyncClient(
        transport=opa_mock_transport("allow"), base_url="http://opa.test"
    )
    allow_svc = PolicyService(settings=settings, http_client=allow_http)
    allow_opa = OpaClient(settings=settings, http_client=allow_http)
    allow_app = create_app()
    allow_app.dependency_overrides[get_settings] = lambda: settings
    allow_app.dependency_overrides[get_policy_service] = lambda: allow_svc
    allow_app.dependency_overrides[get_opa_client] = lambda: allow_opa

    async with AsyncClient(
        transport=ASGITransport(app=allow_app), base_url="http://test"
    ) as client:
        direct = await gateway_execute(
            client,
            "research_inside_task_budget",
            {"resource": {"q": "ok"}, "environment": "dev"},
            headers=auth_headers,
        )
        assert direct.status_code == 200, direct.text
        assert direct.json()["status"] == "ok"
        assert direct.json()["result"]["executed"] is True

    await allow_http.aclose()
    allow_app.dependency_overrides.clear()
    reset_registry_for_tests()


@pytest.mark.asyncio
async def test_cost_live():
    """COST-01: N priced completions → N kind=model attributions."""
    import os

    os.environ.setdefault("LITELLM_LOCAL_MODEL_COST_MAP", "True")

    from domain.initiatives.enums import InitiativeType
    from domain.initiatives.service import create_initiative
    from llm.accounting.writer import reset_cost_metrics
    from llm.gateway import client as llm_client
    from llm.pricing.loader import load_price_table
    from storage.db.models import AuditEvent, CostAttribution, Project, Task

    reset_cost_metrics()
    table = load_price_table()
    suffix = uuid.uuid4().hex[:8]
    factory = get_session_factory()

    async with factory() as session:
        init = await create_initiative(
            session,
            name=f"cost-live-{suffix}",
            initiative_type=InitiativeType.OWNER_DIRECTED.value,
            actor_id="owner",
        )
        project = Project(name=f"p-cost-live-{suffix}", initiative_id=init.id)
        session.add(project)
        await session.flush()
        task = Task(project_id=project.id, title="cost-live-task", status="CREATED")
        session.add(task)
        await session.commit()
        await session.refresh(task)
        initiative_id = init.id
        task_id = task.id

    n = 3
    async with factory() as session:
        for _ in range(n):
            resp = await llm_client.acompletion(
                model="research-cheap",
                messages=[{"role": "user", "content": "ping"}],
                mock_response="pong",
                session=session,
                initiative_id=initiative_id,
                task_id=task_id,
                actor_id="agent-cost-live",
                actor_type="agent",
                price_table=table,
            )
            assert resp is not None
            assert getattr(resp, "choices", None)

    async with factory() as session:
        result = await session.execute(
            select(func.count())
            .select_from(CostAttribution)
            .where(
                CostAttribution.initiative_id == initiative_id,
                CostAttribution.task_id == task_id,
                CostAttribution.kind == "model",
            )
        )
        assert int(result.scalar_one()) == n

        audit = await session.execute(
            select(func.count())
            .select_from(AuditEvent)
            .where(
                AuditEvent.event_type == "cost.created",
                AuditEvent.actor_type == "agent",
                AuditEvent.actor_id == "agent-cost-live",
            )
        )
        assert int(audit.scalar_one()) >= n


@pytest.mark.asyncio
async def test_cost_skip(monkeypatch):
    """COST-01: no price → completion OK + skip signal; writer fail ≠ model fail."""
    import os

    os.environ.setdefault("LITELLM_LOCAL_MODEL_COST_MAP", "True")

    from domain.initiatives.enums import InitiativeType
    from domain.initiatives.service import create_initiative
    from llm.accounting import writer as cost_writer
    from llm.gateway import client as llm_client
    from llm.pricing.loader import load_price_table
    from storage.db.models import CostAttribution, Project, Task

    cost_writer.reset_cost_metrics()
    table = load_price_table()
    suffix = uuid.uuid4().hex[:8]
    factory = get_session_factory()

    async with factory() as session:
        init = await create_initiative(
            session,
            name=f"cost-skip-{suffix}",
            initiative_type=InitiativeType.OWNER_DIRECTED.value,
            actor_id="owner",
        )
        project = Project(name=f"p-cost-skip-{suffix}", initiative_id=init.id)
        session.add(project)
        await session.flush()
        task = Task(project_id=project.id, title="cost-skip-task", status="CREATED")
        session.add(task)
        await session.commit()
        await session.refresh(task)
        initiative_id = init.id
        task_id = task.id

    skip_before = cost_writer.uprava_cost_skip_no_price_total
    async with factory() as session:
        resp = await llm_client.acompletion(
            model="no-such-priced-model",
            messages=[{"role": "user", "content": "ping"}],
            mock_response="pong",
            session=session,
            initiative_id=initiative_id,
            task_id=task_id,
            actor_id="agent-cost-skip",
            actor_type="agent",
            price_table=table,
        )
        assert resp is not None
        assert getattr(resp.choices[0].message, "content", None) == "pong"

    assert cost_writer.uprava_cost_skip_no_price_total == skip_before + 1

    async with factory() as session:
        result = await session.execute(
            select(func.count())
            .select_from(CostAttribution)
            .where(
                CostAttribution.initiative_id == initiative_id,
                CostAttribution.task_id == task_id,
                CostAttribution.kind == "model",
            )
        )
        assert int(result.scalar_one()) == 0

    # Writer failure must not fail successful completion (D-26 / T-04-07).
    fail_before = cost_writer.uprava_cost_write_failed_total

    async def _boom(*_a, **_k):
        raise RuntimeError("injected writer failure")

    monkeypatch.setattr(cost_writer, "create_cost_attribution", _boom)

    async with factory() as session:
        resp2 = await llm_client.acompletion(
            model="research-cheap",
            messages=[{"role": "user", "content": "ping"}],
            mock_response="still-ok",
            session=session,
            initiative_id=initiative_id,
            task_id=task_id,
            actor_id="agent-cost-skip",
            actor_type="agent",
            price_table=table,
        )
        assert resp2 is not None
        assert getattr(resp2.choices[0].message, "content", None) == "still-ok"

    assert cost_writer.uprava_cost_write_failed_total == fail_before + 1


@pytest.mark.asyncio
async def test_external_read(opa_mock_transport, auth_headers):
    """allow → result; deny → no outbound; simulated break → UNKNOWN (not silent SUCCESS)."""
    from domain.tools.registry import reset_registry_for_tests

    reset_registry_for_tests()
    settings = _settings()
    settings.external_read_mode = "fixture"
    settings.external_read_allowlist = "example.com"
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

    outbound_calls: list[str] = []

    import domain.tools.executors.external_read as er_mod

    real_async_client = er_mod.httpx.AsyncClient

    class _TrackingClient(real_async_client):
        async def get(self, url, *args, **kwargs):  # type: ignore[no-untyped-def]
            outbound_calls.append(str(url))
            return await super().get(url, *args, **kwargs)

    er_mod.httpx.AsyncClient = _TrackingClient  # type: ignore[assignment]

    try:
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test"
        ) as client:
            # allowlisted fixture → SUCCESS
            ok_resp = await gateway_execute(
                client,
                "http.get_allowlisted",
                {"url": "https://example.com/data"},
                headers=auth_headers,
            )
            assert ok_resp.status_code == 200, ok_resp.text
            ok_body = ok_resp.json()
            assert ok_body["status"] == "ok"
            assert ok_body["result"]["outcome"] == "SUCCESS"
            assert ok_body["result"]["mode"] == "fixture"
            assert outbound_calls == []

            # deny host → no outbound
            deny_resp = await gateway_execute(
                client,
                "http.get_allowlisted",
                {"url": "https://evil.example.net/secret"},
                headers=auth_headers,
            )
            assert deny_resp.status_code == 200, deny_resp.text
            deny_body = deny_resp.json()
            assert deny_body["status"] == "deny"
            assert deny_body.get("code") == "host_not_allowlisted"
            assert outbound_calls == []

            # simulated break → UNKNOWN (not SUCCESS)
            unk = await gateway_execute(
                client,
                "http.get_allowlisted",
                {"url": "https://example.com/x", "simulate_break": True},
                headers=auth_headers,
            )
            assert unk.status_code == 200, unk.text
            unk_body = unk.json()
            assert unk_body["status"] == "ok"
            assert unk_body["result"]["outcome"] == "UNKNOWN"
            assert unk_body["result"]["outcome"] != "SUCCESS"
            assert outbound_calls == []
    finally:
        er_mod.httpx.AsyncClient = real_async_client  # type: ignore[assignment]
        await http.aclose()
        app.dependency_overrides.clear()
        reset_registry_for_tests()
