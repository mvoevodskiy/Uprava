"""In-process Tool Gateway pipeline (D-01 / D-05 / Tech Spec §36)."""

from __future__ import annotations

import hashlib
import json
import time
import uuid
from dataclasses import dataclass
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.settings import Settings
from domain.approvals.service import create_action_request_with_approval
from domain.approvals.states import ApprovalStatus
from domain.tools.identity import GatewaySubject
from domain.tools.idempotency import (
    IdempotencyConflictError,
    IdempotencyInProgressError,
    begin as idempotency_begin,
    complete as idempotency_complete,
)
from domain.tools.registry import UnknownToolError, get_registry
from domain.tools.responses import (
    GatewayResult,
    approval_required,
    conflict,
    deny,
    in_progress,
    not_implemented,
    ok,
)
from governance.policy_service import PolicyService
from observability.audit.writer import write_audit
from storage.outbox.service import enqueue_outbox
from storage.repositories import approvals as approvals_repo
from storage.repositories import policies as policies_repo

_SECRET_KEYS = frozenset(
    {
        "password",
        "token",
        "secret",
        "authorization",
        "api_key",
        "apiKey",
        "owner_api_token",
        "access_token",
        "refresh_token",
    }
)


@dataclass(slots=True)
class GatewayContext:
    """Shared execute context for HTTP router and Runtime (no HTTP loopback)."""

    session: AsyncSession
    subject: GatewaySubject
    policy: PolicyService
    settings: Settings
    debug_payload: bool = False


def _redact(value: Any) -> Any:
    """Redact secret-looking keys recursively (D-32 / T-04-05)."""
    if isinstance(value, dict):
        out: dict[str, Any] = {}
        for k, v in value.items():
            if str(k).lower() in _SECRET_KEYS or str(k).lower().endswith("_token"):
                out[k] = "[REDACTED]"
            else:
                out[k] = _redact(v)
        return out
    if isinstance(value, list):
        return [_redact(v) for v in value]
    return value


def payload_hash(tool_id: str, payload: dict[str, Any]) -> str:
    """Stable SHA-256 of tool_id+payload for idempotency + audit (D-32)."""
    canonical = json.dumps(
        {"tool_id": tool_id, "payload": payload},
        sort_keys=True,
        separators=(",", ":"),
        default=str,
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _decision_payload(decision: Any) -> dict[str, Any]:
    return {
        "allow": decision.allow,
        "approval_required": decision.approval_required,
        "constraints": decision.constraints,
        "error": decision.error,
    }


def _result_dict(result: GatewayResult) -> dict[str, Any]:
    return result.model_dump(mode="json")


async def _approved_gate_satisfied(
    ctx: GatewayContext, *, tool_id: str, payload: dict[str, Any]
) -> bool:
    """True when payload carries an APPROVED approval for this tool_id (D-37)."""
    raw = payload.get("approved_approval_id")
    if raw is None:
        return False
    try:
        approval_id = uuid.UUID(str(raw))
    except (ValueError, TypeError):
        return False
    approval = await approvals_repo.get_approval(ctx.session, approval_id)
    if approval is None or approval.status != ApprovalStatus.APPROVED.value:
        return False
    ar = await approvals_repo.get_action_request(ctx.session, approval.action_request_id)
    if ar is None or ar.action_type != tool_id:
        return False
    return True


async def _audit(
    ctx: GatewayContext,
    *,
    event_type: str,
    tool_id: str,
    idempotency_key: str,
    req_hash: str,
    decision: dict[str, Any] | None = None,
    result_status: str | None = None,
    latency_ms: float | None = None,
    payload: dict[str, Any] | None = None,
) -> None:
    body: dict[str, Any] = {
        "tool_id": tool_id,
        "idempotency_key": idempotency_key,
        "payload_hash": req_hash,
        "subject": {"type": ctx.subject.type, "id": ctx.subject.id},
    }
    if decision is not None:
        body["decision"] = decision
    if result_status is not None:
        body["result_status"] = result_status
    if latency_ms is not None:
        body["latency_ms"] = round(latency_ms, 3)
    if ctx.debug_payload and payload is not None:
        body["payload"] = _redact(payload)
    await write_audit(
        ctx.session,
        event_type=event_type,
        actor_type=ctx.subject.type,
        actor_id=ctx.subject.id,
        resource_type="tool",
        resource_id=tool_id,
        payload=body,
    )
    await enqueue_outbox(
        ctx.session,
        event_type=event_type,
        payload={
            "tool_id": tool_id,
            "idempotency_key": idempotency_key,
            "payload_hash": req_hash,
            "result_status": result_status,
        },
        actor_type=ctx.subject.type,
        actor_id=ctx.subject.id,
    )


async def gateway_execute(
    ctx: GatewayContext,
    *,
    tool_id: str,
    payload: dict[str, Any] | None,
    idempotency_key: str,
) -> GatewayResult:
    """Ordered PEP: validate → registry → evaluate_tool → idempotency → audit → execute.

    Never path-bypasses OPA (D-21). Shared by HTTP and Runtime (RESEARCH Q2).
    """
    started = time.perf_counter()
    payload = payload or {}
    req_hash = payload_hash(tool_id, payload)
    registry = get_registry()

    try:
        spec = registry.require(tool_id)
    except UnknownToolError:
        result = not_implemented(tool_id)
        await _audit(
            ctx,
            event_type="gateway.execute.post",
            tool_id=tool_id,
            idempotency_key=idempotency_key,
            req_hash=req_hash,
            result_status=result.status,
            latency_ms=(time.perf_counter() - started) * 1000,
            payload=payload,
        )
        await ctx.session.commit()
        return result

    if not spec.enabled:
        result = not_implemented(tool_id, message=f"tool {tool_id} is disabled")
        await _audit(
            ctx,
            event_type="gateway.execute.post",
            tool_id=tool_id,
            idempotency_key=idempotency_key,
            req_hash=req_hash,
            result_status=result.status,
            latency_ms=(time.perf_counter() - started) * 1000,
            payload=payload,
        )
        await ctx.session.commit()
        return result

    resource = payload.get("resource") if isinstance(payload.get("resource"), dict) else payload
    environment = str(payload.get("environment") or "production")

    decision = await ctx.policy.evaluate_tool(
        subject=ctx.subject,
        tool_id=tool_id,
        risk_class=spec.risk_class,
        resource=resource if isinstance(resource, dict) else {},
        environment=environment,
    )
    opa_doc = _decision_payload(decision)

    if decision.error is not None or not decision.allow:
        code = decision.error or "denied"
        result = deny(
            tool_id,
            code=code,
            message=f"action denied ({code})",
            decision=opa_doc,
        )
        await _audit(
            ctx,
            event_type="gateway.execute.post",
            tool_id=tool_id,
            idempotency_key=idempotency_key,
            req_hash=req_hash,
            decision=opa_doc,
            result_status=result.status,
            latency_ms=(time.perf_counter() - started) * 1000,
            payload=payload,
        )
        if decision.error == "opa_unavailable":
            await write_audit(
                ctx.session,
                event_type="opa.unavailable",
                actor_type=ctx.subject.type,
                actor_id=ctx.subject.id,
                resource_type="tool",
                resource_id=tool_id,
                payload={"tool_id": tool_id, "decision": opa_doc},
            )
            await enqueue_outbox(
                ctx.session,
                event_type="opa.unavailable",
                payload={"tool_id": tool_id, "error": decision.error},
                actor_type=ctx.subject.type,
                actor_id=ctx.subject.id,
            )
        await ctx.session.commit()
        return result

    if decision.approval_required:
        # D-37: after Owner approve + Runtime resume, caller may pass the APPROVED
        # approval_id so the §22 (or other gated) side effect runs once without a
        # new Approval — OPA still said approval_required; human gate already done.
        skip_gate = await _approved_gate_satisfied(
            ctx, tool_id=tool_id, payload=payload
        )
        if not skip_gate:
            matrix = await policies_repo.get_matrix_row(ctx.session, tool_id)
            required_actor_type = (
                matrix.required_actor_type if matrix is not None else "owner"
            )
            # Parse task_id from payload for Task FSM (§22 / gated tools).
            task_raw = payload.get("task_id")
            task_id: uuid.UUID | None = None
            if task_raw is not None:
                try:
                    task_id = uuid.UUID(str(task_raw))
                except (ValueError, TypeError):
                    task_id = None
            # CODE-04 / T-05-SOT: coding.merge.* Approvals must not drive Task FSM.
            # Keep task_id only in resource; do not link action_request.task_id.
            merge_tools = {"coding.merge.execute", "coding.merge.request"}
            if tool_id in merge_tools:
                task_id = None
            _ar, approval = await create_action_request_with_approval(
                ctx.session,
                action_type=tool_id,
                actor_id=ctx.subject.id,
                actor_type=ctx.subject.type,
                resource=resource if isinstance(resource, dict) else {},
                constraints=decision.constraints or {},
                required_actor_type=required_actor_type or "owner",
                opa_decision=opa_doc,
                task_id=task_id,
                transition_task=False if tool_id in merge_tools else True,
                settings=ctx.settings,
                policy=ctx.policy,
            )
            result = approval_required(
                tool_id,
                approval.id,
                constraints=decision.constraints or {},
                decision=opa_doc,
            )
            await _audit(
                ctx,
                event_type="gateway.execute.post",
                tool_id=tool_id,
                idempotency_key=idempotency_key,
                req_hash=req_hash,
                decision=opa_doc,
                result_status=result.status,
                latency_ms=(time.perf_counter() - started) * 1000,
                payload=payload,
            )
            await ctx.session.commit()
            return result
        # Fall through to idempotency + executor (side effect after Owner approve).

    # Writes: claim idempotency slot before side effects (D-27..D-29)
    if spec.is_write:
        try:
            slot = await idempotency_begin(
                ctx.session,
                key=idempotency_key,
                request_hash=req_hash,
                subject=ctx.subject,
            )
        except IdempotencyInProgressError:
            result = in_progress(tool_id)
            await _audit(
                ctx,
                event_type="gateway.execute.post",
                tool_id=tool_id,
                idempotency_key=idempotency_key,
                req_hash=req_hash,
                decision=opa_doc,
                result_status=result.status,
                latency_ms=(time.perf_counter() - started) * 1000,
            )
            await ctx.session.commit()
            return result
        except IdempotencyConflictError as exc:
            result = conflict(tool_id, message=str(exc))
            await _audit(
                ctx,
                event_type="gateway.execute.post",
                tool_id=tool_id,
                idempotency_key=idempotency_key,
                req_hash=req_hash,
                decision=opa_doc,
                result_status=result.status,
                latency_ms=(time.perf_counter() - started) * 1000,
            )
            await ctx.session.commit()
            return result

        if slot.replay:
            stored = slot.result or {}
            try:
                result = GatewayResult.model_validate(stored)
            except Exception:
                result = ok(tool_id, stored)
            await _audit(
                ctx,
                event_type="gateway.execute.post",
                tool_id=tool_id,
                idempotency_key=idempotency_key,
                req_hash=req_hash,
                decision=opa_doc,
                result_status=result.status,
                latency_ms=(time.perf_counter() - started) * 1000,
            )
            await ctx.session.commit()
            return result

    await _audit(
        ctx,
        event_type="gateway.execute.pre",
        tool_id=tool_id,
        idempotency_key=idempotency_key,
        req_hash=req_hash,
        decision=opa_doc,
        payload=payload,
    )

    exec_result = await spec.executor(ctx, payload)
    if not isinstance(exec_result, GatewayResult):
        exec_result = ok(tool_id, {"value": exec_result})

    if spec.is_write:
        await idempotency_complete(
            ctx.session,
            key=idempotency_key,
            result=_result_dict(exec_result),
        )

    await _audit(
        ctx,
        event_type="gateway.execute.post",
        tool_id=tool_id,
        idempotency_key=idempotency_key,
        req_hash=req_hash,
        decision=opa_doc,
        result_status=exec_result.status,
        latency_ms=(time.perf_counter() - started) * 1000,
        payload=payload,
    )
    await ctx.session.commit()
    return exec_result
