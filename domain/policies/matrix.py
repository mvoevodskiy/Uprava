"""Approval matrix promote/revoke + OPA document builder (D-07, D-16, D-17)."""

from __future__ import annotations

from typing import Any, Mapping, Protocol

import httpx
from sqlalchemy.ext.asyncio import AsyncSession

from governance.policy_client.client import OpaClient
from observability.audit.writer import write_audit
from storage.outbox.service import enqueue_outbox
from storage.repositories import policies as policies_repo


class _MatrixRow(Protocol):
    action_type: str
    enabled: bool
    autonomous: bool
    approval_required: bool
    required_actor_type: str | None
    scope: Mapping[str, Any]


def can_owner_resolve(required_actor_type: str | None) -> bool:
    """M1: Owner may resolve rows that require owner|manager|cfo (D-07)."""
    if required_actor_type is None:
        return False
    return required_actor_type.strip().lower() in {"owner", "manager", "cfo"}


def reject_global_wildcard_scope(scope: Any) -> None:
    """Raise ValueError if scope is a global wildcard / empty universal allow (D-16, T-02-01)."""
    if scope is None:
        raise ValueError("promote scope must be a non-empty scoped object (no global wildcard)")
    if isinstance(scope, str):
        if scope.strip() == "*" or scope.strip() == "":
            raise ValueError("promote scope rejects global wildcard '*'")
        raise ValueError("promote scope must be a non-empty scoped object (no global wildcard)")
    if not isinstance(scope, Mapping):
        raise ValueError("promote scope must be a non-empty scoped object (no global wildcard)")
    if len(scope) == 0:
        raise ValueError("promote scope rejects empty universal scope")
    # Explicit wildcard keys / values
    for key, value in scope.items():
        if key == "*" or value == "*" or value is True and key in {"all", "any", "*"}:
            raise ValueError("promote scope rejects global wildcard keys/values")
        if isinstance(value, str) and value.strip() == "*":
            raise ValueError("promote scope rejects global wildcard '*'")


def build_opa_matrix_document(rows: list[_MatrixRow] | list[Any]) -> dict[str, dict[str, Any]]:
    """Shape Rego expects at data.uprava.approval_matrix[action_type]."""
    doc: dict[str, dict[str, Any]] = {}
    for row in rows:
        doc[row.action_type] = {
            "enabled": bool(row.enabled),
            "autonomous": bool(row.autonomous),
            "approval_required": bool(row.approval_required),
            "required_actor_type": row.required_actor_type,
            "scope": dict(row.scope) if row.scope is not None else {},
        }
    return doc


async def sync_enabled_matrix_to_opa(client: OpaClient, session: AsyncSession) -> None:
    """PUT enabled (and all) matrix rows to OPA Data API. Raises on failure (Pitfall 4)."""
    rows = await policies_repo.list_matrix_rows(session)
    doc = build_opa_matrix_document(rows)
    await client.sync_matrix(doc)


async def promote_scoped(
    session: AsyncSession,
    *,
    action_type: str,
    scope: dict[str, Any],
    actor_id: str,
    opa_client: OpaClient | None = None,
    set_autonomous: bool = True,
) -> Any:
    """Always-allow this action type for a non-wildcard scope (D-16).

    DB is SoT (D-14): after a successful promote commit, OPA Data API sync is
    best-effort. Sync failure is audited + outboxed but does not roll back or
    fail the Owner request (startup/redeploy re-sync covers eventual consistency).
    """
    reject_global_wildcard_scope(scope)
    row = await policies_repo.promote_matrix_row(
        session,
        action_type=action_type,
        scope=scope,
        actor_id=actor_id,
        set_autonomous=set_autonomous,
    )
    await write_audit(
        session,
        event_type="policy.promoted",
        actor_type="owner",
        actor_id=actor_id,
        resource_type="approval_matrix",
        resource_id=action_type,
        payload={"action_type": action_type, "scope": scope},
    )
    await session.commit()
    if opa_client is not None:
        try:
            await sync_enabled_matrix_to_opa(opa_client, session)
        except httpx.HTTPError as exc:
            await write_audit(
                session,
                event_type="opa.sync_failed",
                actor_type="system",
                actor_id=actor_id,
                resource_type="approval_matrix",
                resource_id=action_type,
                payload={"error": str(exc), "action": "promote"},
            )
            await enqueue_outbox(
                session,
                event_type="opa.sync_failed",
                payload={"action": "promote", "action_type": action_type, "error": str(exc)},
                actor_type="system",
                actor_id=actor_id,
            )
            await session.commit()
            # Do not re-raise: matrix row is already persisted (DB SoT).
    return row


async def revoke_matrix_row(
    session: AsyncSession,
    *,
    action_type: str,
    actor_id: str,
    opa_client: OpaClient | None = None,
) -> Any:
    """Disable matrix row + policy_versions trail (D-17).

    Same post-commit OPA sync policy as promote_scoped — DB SoT, sync best-effort.
    """
    row = await policies_repo.revoke_matrix_row(
        session,
        action_type=action_type,
        actor_id=actor_id,
    )
    await write_audit(
        session,
        event_type="policy.revoked",
        actor_type="owner",
        actor_id=actor_id,
        resource_type="approval_matrix",
        resource_id=action_type,
        payload={"action_type": action_type},
    )
    await session.commit()
    if opa_client is not None:
        try:
            await sync_enabled_matrix_to_opa(opa_client, session)
        except httpx.HTTPError as exc:
            await write_audit(
                session,
                event_type="opa.sync_failed",
                actor_type="system",
                actor_id=actor_id,
                resource_type="approval_matrix",
                resource_id=action_type,
                payload={"error": str(exc), "action": "revoke"},
            )
            await enqueue_outbox(
                session,
                event_type="opa.sync_failed",
                payload={"action": "revoke", "action_type": action_type, "error": str(exc)},
                actor_type="system",
                actor_id=actor_id,
            )
            await session.commit()
            # Do not re-raise: revoke already persisted (DB SoT).
    return row
