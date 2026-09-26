"""Commercial LangGraph orchestrator — full Bootstrap §29 stage graph (D-01..D-07).

Stages: opportunity → cheap filter → research (3 TaskRuns + synthesis) → debate →
CEO proposal (structured JSON + hash) → Owner Approval interrupt → investment →
validation → build → sales → payment wait → child-delivery handoff → economics →
scale/pivot/close proposal.

OWNER_SPONSORED_COMMERCIAL uses the same graph with ``skip_opportunity=True`` (D-02).
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import uuid
from typing import Any, Literal, TypedDict

from langgraph.checkpoint.memory import MemorySaver
from langgraph.graph import END, START, StateGraph
from langgraph.types import Command, interrupt

from apps.api.settings import Settings, get_settings
from domain.initiatives.enums import ClientSource, InitiativeType
from domain.payments.models import ProjectPaymentStatus
from domain.tasks.state_machine import TaskStatus
from orchestration.langgraph.checkpointer import get_checkpointer
from orchestration.langgraph.client_delivery import run_client_delivery
from orchestration.langgraph.commercial.debate import run_debate
from orchestration.langgraph.commercial.delivery_gate import evaluate_delivery_gate
from orchestration.langgraph.commercial.dogfood import (
    is_dogfood_objective,
    run_dogfood_coding_mr,
)
from orchestration.langgraph.commercial.economics import (
    recommend_scale_pivot_close,
    run_economics,
)
from orchestration.langgraph.commercial.investment import run_investment, run_validation
from orchestration.langgraph.commercial.opportunity import run_cheap_filter, run_opportunity
from orchestration.langgraph.commercial.payment_wait import run_payment_wait
from orchestration.langgraph.commercial.research import run_research
from orchestration.langgraph.commercial.sales import run_sales
from storage.db.session import get_session_factory

logger = logging.getLogger(__name__)

# Shared MemorySaver so interrupt/resume works across run_commercial_orchestrator
# calls when Postgres checkpointer is unavailable (CI / unit paths).
_MEMORY_SAVER: MemorySaver | None = None


class CommercialState(TypedDict, total=False):
    task_id: str
    task_run_id: str
    agent_id: str
    skip_opportunity: bool
    thesis: str
    opportunity_candidate: str
    opportunity_skipped: bool
    cheap_filter_passed: bool
    research_task_run_ids: list[str]
    research_outputs: list[dict[str, Any]]
    synthesis_task_run_id: str
    synthesis: str
    debate_transcript: list[dict[str, str]]
    debate_complete: bool
    ceo_proposal: dict[str, Any]
    proposal_hash: str
    proposal_approved: bool
    investment_active: bool
    investment_denied: bool
    investment_budget_minor: int
    validation_passed: bool
    build_ready: bool
    sales_messages: list[dict[str, Any]]
    sales_results: list[dict[str, Any]]
    sales_skipped: bool
    payment_status: str
    payment_awaiting: bool
    child_delivery_handoff: dict[str, Any]
    child_initiative_id: str
    child_delivery_result: dict[str, Any]
    enable_coding: bool
    dogfood_gitlab_project_id: str
    dogfood_artifact: dict[str, Any]
    dogfood_result: dict[str, Any]
    economics: dict[str, Any]
    scale_proposal: dict[str, Any]
    stage: str
    error: str
    cancelled: bool
    status: str
    interrupt_payload: dict[str, Any]
    last_gateway_status: str
    project_id: str
    create_payment_invoice: bool
    payment_amount_minor: int
    payment_already_confirmed: bool


def _canonical_proposal_hash(payload: dict[str, Any]) -> str:
    """Immutable SHA-256 over canonical JSON (D-07 / T-07-07-TAMPER)."""
    raw = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _build_ceo_proposal(state: CommercialState) -> dict[str, Any]:
    thesis = (
        (state.get("synthesis") or "").strip()
        or (state.get("opportunity_candidate") or "").strip()
        or (state.get("thesis") or "").strip()
        or "commercial hypothesis"
    )
    debate = state.get("debate_transcript") or []
    risks = [f"{d.get('role')}: {(d.get('output') or '')[:200]}" for d in debate if d.get("role") in {"Critic", "CFO"}]
    return {
        "schema": "uprava.ceo_proposal.v1",
        "thesis": thesis,
        "risks": risks or ["unspecified"],
        "budget_minor": 50000,
        "currency": "RUB",
        "success_criteria": ["validated demand", "payment path live", "stop-loss wired"],
        "stop_criteria": ["AI cost ratio breach", "Owner reject", "cheap filter fail"],
        "research_task_run_ids": list(state.get("research_task_run_ids") or []),
        "debate_complete": bool(state.get("debate_complete")),
    }


def _build_graph(settings: Settings):
    async def opportunity_node(state: CommercialState) -> dict[str, Any]:
        if state.get("status") == TaskStatus.FAILED.value:
            return {}
        return await run_opportunity(
            task_id=state["task_id"],
            agent_id=state["agent_id"],
            thesis=state.get("thesis") or "",
            settings=settings,
        )

    async def cheap_filter_node(state: CommercialState) -> dict[str, Any]:
        if state.get("status") == TaskStatus.FAILED.value:
            return {}
        out = await run_cheap_filter(
            opportunity_candidate=state.get("opportunity_candidate") or "",
        )
        if not out.get("cheap_filter_passed"):
            return {
                **out,
                "status": TaskStatus.FAILED.value,
                "error": out.get("error") or "cheap filter rejected",
            }
        return out

    async def skip_opportunity_node(state: CommercialState) -> dict[str, Any]:
        """Sponsored entry: mark opportunity skipped (D-02)."""
        return {
            "opportunity_skipped": True,
            "cheap_filter_passed": True,
            "opportunity_candidate": state.get("thesis") or "owner-sponsored thesis",
            "stage": "OPPORTUNITY",
        }

    async def research_node(state: CommercialState) -> dict[str, Any]:
        if state.get("status") == TaskStatus.FAILED.value:
            return {}
        thesis = (
            state.get("synthesis")
            or state.get("opportunity_candidate")
            or state.get("thesis")
            or ""
        )
        return await run_research(
            task_id=state["task_id"],
            agent_id=state["agent_id"],
            thesis=str(thesis),
            settings=settings,
        )

    async def debate_node(state: CommercialState) -> dict[str, Any]:
        if state.get("status") == TaskStatus.FAILED.value:
            return {}
        return await run_debate(
            task_id=state["task_id"],
            agent_id=state["agent_id"],
            synthesis=state.get("synthesis") or "",
            settings=settings,
        )

    async def ceo_proposal_node(state: CommercialState) -> dict[str, Any]:
        if state.get("status") == TaskStatus.FAILED.value:
            return {}
        if not state.get("debate_complete"):
            return {
                "status": TaskStatus.FAILED.value,
                "error": "CEO proposal blocked: debate incomplete",
                "stage": "CEO_PROPOSAL",
            }
        proposal = _build_ceo_proposal(state)
        return {
            "stage": "CEO_PROPOSAL",
            "ceo_proposal": proposal,
            "proposal_hash": _canonical_proposal_hash(proposal),
        }

    async def approval_gate_node(state: CommercialState) -> dict[str, Any]:
        """Owner Approval interrupt before investment (D-07 / Pitfall 6).

        Resume must supply ``{approved, proposal_hash}`` matching
        ``state["proposal_hash"]`` — bare truthy values are rejected (IN-02).
        """
        if state.get("status") == TaskStatus.FAILED.value:
            return {}
        expected_hash = state.get("proposal_hash")
        resume = interrupt(
            {
                "kind": "ceo_proposal",
                "tool_id": "commercial.investment",
                "proposal_hash": expected_hash,
                "ceo_proposal": state.get("ceo_proposal"),
            }
        )
        deny: dict[str, Any] = {
            "status": TaskStatus.FAILED.value,
            "proposal_approved": False,
            "investment_denied": True,
            "stage": "OWNER_APPROVAL",
        }
        if not isinstance(resume, dict):
            return {**deny, "error": "approval rejected: resume must be {approved, proposal_hash}"}
        if not resume.get("approved"):
            return {**deny, "error": "approval rejected"}
        resume_hash = resume.get("proposal_hash")
        if not expected_hash or resume_hash != expected_hash:
            return {
                **deny,
                "error": "approval rejected: proposal_hash mismatch",
            }
        return {
            "proposal_approved": True,
            "stage": "OWNER_APPROVAL",
        }

    async def investment_node(state: CommercialState) -> dict[str, Any]:
        if state.get("status") == TaskStatus.FAILED.value:
            return {}
        return await run_investment(
            proposal_approved=bool(state.get("proposal_approved")),
            proposal_hash=state.get("proposal_hash"),
            proposal_payload=state.get("ceo_proposal"),
        )

    async def validation_node(state: CommercialState) -> dict[str, Any]:
        if state.get("status") == TaskStatus.FAILED.value:
            return {}
        return await run_validation(
            investment_active=bool(state.get("investment_active")),
        )

    async def build_node(state: CommercialState) -> dict[str, Any]:
        """Build stage hook; full coding DELIVERY reuse lands in 07-08."""
        if state.get("status") == TaskStatus.FAILED.value:
            return {}
        return {"stage": "BUILD", "build_ready": True}

    async def sales_node(state: CommercialState) -> dict[str, Any]:
        if state.get("status") == TaskStatus.FAILED.value:
            return {}
        return await run_sales(
            agent_id=state["agent_id"],
            task_run_id=state["task_run_id"],
            settings=settings,
            sales_messages=state.get("sales_messages"),
        )

    async def payment_node(state: CommercialState) -> dict[str, Any]:
        if state.get("status") == TaskStatus.FAILED.value:
            return {}
        return await run_payment_wait(
            agent_id=state["agent_id"],
            task_run_id=state["task_run_id"],
            settings=settings,
            project_id=state.get("project_id"),
            amount_minor=state.get("payment_amount_minor"),
            create_invoice=bool(state.get("create_payment_invoice")),
            payment_already_confirmed=bool(state.get("payment_already_confirmed")),
        )

    async def delivery_handoff_node(state: CommercialState) -> dict[str, Any]:
        """Child CLIENT_DELIVERY handoff: payment gate + system create + shared kernel.

        Dogfood (D-28/D-29): when ``dogfood_gitlab_project_id`` is set, also run
        self-mod coding → GitLab MR → Owner merge Approval (no auto-merge).
        """
        if state.get("status") == TaskStatus.FAILED.value:
            return {}

        skip_opportunity = bool(state.get("skip_opportunity"))
        payment_status = state.get("payment_status") or ProjectPaymentStatus.UNPAID.value
        dogfood = is_dogfood_objective(state.get("thesis")) or bool(
            state.get("dogfood_gitlab_project_id")
        )
        # AUTONOMOUS requires paid; OWNER_SPONSORED (skip_opportunity) may proceed unpaid.
        if skip_opportunity:
            gate = evaluate_delivery_gate(
                initiative_type=InitiativeType.OWNER_SPONSORED_COMMERCIAL.value,
                payment_status=payment_status,
            )
        else:
            gate = evaluate_delivery_gate(
                initiative_type=InitiativeType.AUTONOMOUS_COMMERCIAL.value,
                payment_status=payment_status,
            )
        if not gate.allowed:
            return {
                "stage": "DELIVERY",
                "child_delivery_handoff": {
                    "ready": False,
                    "denied": True,
                    "code": gate.code,
                    "message": gate.message,
                    "client_source": ClientSource.AUTONOMOUS_PIPELINE.value,
                    "payment_status": payment_status,
                    "dogfood": dogfood,
                },
            }

        # SPEC-18 dogfood: commercial task → coding kernel → MR → Approval (D-28/D-29).
        # Prefer this over child CLIENT_DELIVERY when gitlab project id is provided.
        dogfood_gitlab = state.get("dogfood_gitlab_project_id")
        if dogfood_gitlab and bool(state.get("enable_coding")):
            try:
                dogfood_out = await run_dogfood_coding_mr(
                    task_id=uuid.UUID(str(state["task_id"])),
                    agent_id=uuid.UUID(str(state["agent_id"])),
                    task_run_id=uuid.UUID(str(state["task_run_id"])),
                    settings=settings,
                    gitlab_project_id=dogfood_gitlab,
                    mr_title=f"dogfood: {state.get('thesis') or 'uprava self-mod'}"[:120],
                )
            except Exception as exc:
                logger.warning("dogfood coding MR path failed: %s", exc)
                dogfood_out = {
                    "ok": False,
                    "error": str(exc),
                    "dogfood_artifact": None,
                    "auto_merge": False,
                }
            artifact = dogfood_out.get("dogfood_artifact") or {}
            return {
                "stage": "DELIVERY",
                "dogfood_artifact": artifact,
                "dogfood_result": dogfood_out,
                "child_delivery_handoff": {
                    "ready": bool(dogfood_out.get("ok")),
                    "denied": False,
                    "dogfood": True,
                    "dogfood_ok": bool(dogfood_out.get("ok")),
                    "auto_merge": False,
                    "merge_requires_owner_approval": True,
                    "shared_kernel": "run_dogfood_coding_mr",
                    "payment_status": payment_status,
                    "mr_iid": artifact.get("mr_iid"),
                    "approval_id": artifact.get("approval_id"),
                    "error": dogfood_out.get("error"),
                },
            }

        child_id: str | None = None
        try:
            from domain.initiatives.service import create_autonomous_pipeline_child
            from storage.db.models import Project

            factory = get_session_factory()
            async with factory() as session:
                parent_id = None
                project_id = state.get("project_id")
                if project_id:
                    project = await session.get(Project, uuid.UUID(str(project_id)))
                    if project is not None and project.initiative_id is not None:
                        parent_id = project.initiative_id
                child = await create_autonomous_pipeline_child(
                    session,
                    name=f"delivery-{str(state.get('task_run_id', uuid.uuid4()))[:8]}",
                    actor_id=state.get("agent_id") or "system",
                    parent_initiative_id=parent_id,
                    mark_project_paid=(
                        payment_status
                        in {ProjectPaymentStatus.PAID.value, "confirmed"}
                        or skip_opportunity
                    ),
                )
                child_id = str(child.id)
        except Exception as exc:
            logger.warning("child CLIENT_DELIVERY create failed: %s", exc)
            return {
                "stage": "DELIVERY",
                "child_delivery_handoff": {
                    "ready": False,
                    "denied": False,
                    "create_error": str(exc),
                    "client_source": ClientSource.AUTONOMOUS_PIPELINE.value,
                    "payment_status": payment_status,
                    "dogfood": dogfood,
                },
            }

        delivery_result: dict[str, Any] | None = None
        if bool(state.get("enable_coding")) and child_id:
            try:
                delivery_result = await run_client_delivery(
                    task_id=uuid.UUID(str(state["task_id"])),
                    task_run_id=uuid.UUID(str(state["task_run_id"])),
                    agent_id=uuid.UUID(str(state["agent_id"])),
                    enable_external_read=False,
                    settings=settings,
                    cancel_flag=asyncio.Event(),
                    enable_coding=True,
                )
            except Exception as exc:
                logger.warning("run_client_delivery failed: %s", exc)
                delivery_result = {"status": TaskStatus.FAILED.value, "error": str(exc)}

        return {
            "stage": "DELIVERY",
            "child_initiative_id": child_id,
            "child_delivery_result": delivery_result,
            "child_delivery_handoff": {
                "ready": True,
                "denied": False,
                "client_source": ClientSource.AUTONOMOUS_PIPELINE.value,
                "child_initiative_id": child_id,
                "payment_status": payment_status,
                "shared_kernel": "run_client_delivery",
                "coding_invoked": bool(delivery_result),
                "dogfood": dogfood,
            },
        }

    async def economics_node(state: CommercialState) -> dict[str, Any]:
        if state.get("status") == TaskStatus.FAILED.value:
            return {}
        try:
            return await run_economics(
                agent_id=state["agent_id"],
                task_run_id=state["task_run_id"],
                settings=settings,
            )
        except Exception as exc:
            logger.warning("economics gateway call failed: %s", exc)
            return {
                "stage": "ECONOMICS",
                "economics": {"ratio": None, "error": str(exc)},
            }

    async def scale_review_node(state: CommercialState) -> dict[str, Any]:
        if state.get("status") == TaskStatus.FAILED.value:
            return {
                "status": TaskStatus.FAILED.value,
                "error": state.get("error") or "failed",
            }
        out = recommend_scale_pivot_close(economics=state.get("economics"))
        return {**out, "status": TaskStatus.SUCCEEDED.value}

    def after_start(
        state: CommercialState,
    ) -> Literal["opportunity", "skip_opportunity"]:
        if state.get("skip_opportunity"):
            return "skip_opportunity"
        return "opportunity"

    def after_investment(
        state: CommercialState,
    ) -> Literal["validation", "failed_end"]:
        if state.get("status") == TaskStatus.FAILED.value or state.get("investment_denied"):
            return "failed_end"
        return "validation"

    async def failed_end_node(state: CommercialState) -> dict[str, Any]:
        return {
            "status": TaskStatus.FAILED.value,
            "error": state.get("error") or "commercial graph failed",
        }

    graph = StateGraph(CommercialState)
    graph.add_node("opportunity", opportunity_node)
    graph.add_node("cheap_filter", cheap_filter_node)
    graph.add_node("skip_opportunity", skip_opportunity_node)
    graph.add_node("research", research_node)
    graph.add_node("debate", debate_node)
    graph.add_node("ceo_proposal", ceo_proposal_node)
    graph.add_node("approval_gate", approval_gate_node)
    graph.add_node("investment", investment_node)
    graph.add_node("validation", validation_node)
    graph.add_node("build", build_node)
    graph.add_node("sales", sales_node)
    graph.add_node("payment", payment_node)
    graph.add_node("delivery_handoff", delivery_handoff_node)
    graph.add_node("economics", economics_node)
    graph.add_node("scale_review", scale_review_node)
    graph.add_node("failed_end", failed_end_node)

    graph.add_conditional_edges(START, after_start)
    graph.add_edge("opportunity", "cheap_filter")
    graph.add_edge("cheap_filter", "research")
    graph.add_edge("skip_opportunity", "research")
    graph.add_edge("research", "debate")
    graph.add_edge("debate", "ceo_proposal")
    graph.add_edge("ceo_proposal", "approval_gate")
    graph.add_edge("approval_gate", "investment")
    graph.add_conditional_edges("investment", after_investment)
    graph.add_edge("failed_end", END)
    graph.add_edge("validation", "build")
    graph.add_edge("build", "sales")
    graph.add_edge("sales", "payment")
    graph.add_edge("payment", "delivery_handoff")
    graph.add_edge("delivery_handoff", "economics")
    graph.add_edge("economics", "scale_review")
    graph.add_edge("scale_review", END)

    global _MEMORY_SAVER
    checkpointer = get_checkpointer()
    if checkpointer is None:
        if _MEMORY_SAVER is None:
            _MEMORY_SAVER = MemorySaver()
            logger.warning(
                "commercial orchestrator using MemorySaver "
                "(Postgres checkpointer unavailable)"
            )
        checkpointer = _MEMORY_SAVER
    return graph.compile(checkpointer=checkpointer)


async def run_commercial_orchestrator(
    *,
    task_id: uuid.UUID,
    task_run_id: uuid.UUID,
    agent_id: uuid.UUID,
    enable_external_read: bool,
    settings: Settings,
    cancel_flag: asyncio.Event,
    resume_value: Any | None = None,
    section22_tool_id: str | None = None,
    section22_payload: dict[str, Any] | None = None,
    enable_coding: bool = False,
    skip_opportunity: bool = False,
    thesis: str | None = None,
    sales_messages: list[dict[str, Any]] | None = None,
    project_id: str | None = None,
    create_payment_invoice: bool = False,
    payment_amount_minor: int | None = None,
    payment_already_confirmed: bool = False,
    dogfood_gitlab_project_id: int | str | None = None,
) -> dict[str, Any]:
    """Execute commercial §29 graph; thread_id = str(task_run_id).

    ``enable_external_read`` / ``enable_coding`` / section22_* accepted for runtime
    signature parity; DELIVERY reuses ``run_client_delivery`` when coding enabled.

    Dogfood (SPEC-18): pass ``dogfood_gitlab_project_id`` + ``enable_coding=True``
    for self-mod → GitLab MR → Owner Approval (no auto-merge; D-28/D-29).
    """
    _ = (enable_external_read, section22_tool_id, section22_payload)
    if cancel_flag.is_set():
        return {"status": TaskStatus.CANCELLED.value, "cancelled": True}

    cfg = settings if settings is not None else get_settings()
    app = _build_graph(cfg)
    config = {"configurable": {"thread_id": str(task_run_id)}}
    initial: CommercialState = {
        "task_id": str(task_id),
        "task_run_id": str(task_run_id),
        "agent_id": str(agent_id),
        "skip_opportunity": bool(skip_opportunity),
        "enable_coding": bool(enable_coding),
    }
    if thesis:
        initial["thesis"] = str(thesis)
    if sales_messages:
        initial["sales_messages"] = list(sales_messages)
    if project_id:
        initial["project_id"] = str(project_id)
    if create_payment_invoice:
        initial["create_payment_invoice"] = True
    if payment_amount_minor is not None:
        initial["payment_amount_minor"] = int(payment_amount_minor)
    if payment_already_confirmed:
        initial["payment_already_confirmed"] = True
    if dogfood_gitlab_project_id is not None:
        initial["dogfood_gitlab_project_id"] = str(dogfood_gitlab_project_id)

    if resume_value is not None:
        out = await app.ainvoke(Command(resume=resume_value), config)
    else:
        out = await app.ainvoke(initial, config)

    if cancel_flag.is_set():
        return {"status": TaskStatus.CANCELLED.value, "cancelled": True}

    interrupts = out.get("__interrupt__") if isinstance(out, dict) else None
    if interrupts:
        first = interrupts[0]
        value = getattr(first, "value", first)
        return {
            "status": TaskStatus.WAITING_APPROVAL.value,
            "cancelled": False,
            "interrupt_payload": value if isinstance(value, dict) else {"value": value},
            "proposal_hash": (value or {}).get("proposal_hash")
            if isinstance(value, dict)
            else out.get("proposal_hash"),
            "ceo_proposal": out.get("ceo_proposal"),
            "research_task_run_ids": out.get("research_task_run_ids"),
            "debate_complete": out.get("debate_complete"),
            "opportunity_skipped": out.get("opportunity_skipped"),
            "skip_opportunity": out.get("skip_opportunity"),
            "synthesis": out.get("synthesis"),
            "stage": out.get("stage") or "OWNER_APPROVAL",
        }

    return {
        "status": out.get("status") or TaskStatus.SUCCEEDED.value,
        "cancelled": False,
        "opportunity_skipped": out.get("opportunity_skipped"),
        "skip_opportunity": out.get("skip_opportunity"),
        "research_task_run_ids": out.get("research_task_run_ids"),
        "synthesis": out.get("synthesis"),
        "debate_complete": out.get("debate_complete"),
        "debate_transcript": out.get("debate_transcript"),
        "ceo_proposal": out.get("ceo_proposal"),
        "proposal_hash": out.get("proposal_hash"),
        "proposal_approved": out.get("proposal_approved"),
        "investment_active": out.get("investment_active"),
        "investment_denied": out.get("investment_denied"),
        "sales_results": out.get("sales_results"),
        "payment_status": out.get("payment_status"),
        "child_delivery_handoff": out.get("child_delivery_handoff"),
        "child_initiative_id": out.get("child_initiative_id"),
        "dogfood_artifact": out.get("dogfood_artifact"),
        "dogfood_result": out.get("dogfood_result"),
        "economics": out.get("economics"),
        "scale_proposal": out.get("scale_proposal"),
        "stage": out.get("stage"),
        "error": out.get("error"),
    }
