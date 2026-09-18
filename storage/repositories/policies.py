"""Repositories for governance.approval_matrix + policy_versions."""

from __future__ import annotations

import hashlib
import json
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from storage.db.models import ApprovalMatrix, PolicyVersion


def _checksum(payload: dict[str, Any]) -> str:
    blob = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(blob).hexdigest()


async def append_policy_version(
    session: AsyncSession,
    *,
    version_label: str,
    source: str,
    payload: dict[str, Any],
    actor_id: str | None = None,
) -> PolicyVersion:
    pv = PolicyVersion(
        version_label=version_label,
        source=source,
        checksum=_checksum(payload),
        payload=payload,
        actor_id=actor_id,
    )
    session.add(pv)
    await session.flush()
    return pv


async def list_matrix_rows(session: AsyncSession) -> list[ApprovalMatrix]:
    result = await session.execute(select(ApprovalMatrix).order_by(ApprovalMatrix.action_type))
    return list(result.scalars().all())


async def get_matrix_row(session: AsyncSession, action_type: str) -> ApprovalMatrix | None:
    result = await session.execute(
        select(ApprovalMatrix).where(ApprovalMatrix.action_type == action_type)
    )
    return result.scalar_one_or_none()


async def upsert_seed_matrix(
    session: AsyncSession,
    *,
    definitions: dict[str, dict[str, Any]],
    actor_id: str = "system",
) -> list[ApprovalMatrix]:
    """Idempotent seed: insert missing rows; leave existing rows unchanged (D-05, D-14)."""
    pv = await append_policy_version(
        session,
        version_label="seed-m1-section-22",
        source="seed",
        payload={"action_types": sorted(definitions.keys()), "count": len(definitions)},
        actor_id=actor_id,
    )
    rows: list[ApprovalMatrix] = []
    for action_type, defn in sorted(definitions.items()):
        existing = await get_matrix_row(session, action_type)
        if existing is not None:
            rows.append(existing)
            continue
        row = ApprovalMatrix(
            action_type=action_type,
            autonomous=bool(defn["autonomous"]),
            approval_required=bool(defn["approval_required"]),
            required_actor_type=defn.get("required_actor_type"),
            scope=dict(defn.get("scope") or {}),
            enabled=bool(defn.get("enabled", True)),
            policy_version_id=pv.id,
        )
        session.add(row)
        rows.append(row)
    await session.flush()
    return rows


async def promote_matrix_row(
    session: AsyncSession,
    *,
    action_type: str,
    scope: dict[str, Any],
    actor_id: str,
    set_autonomous: bool = True,
) -> ApprovalMatrix:
    row = await get_matrix_row(session, action_type)
    if row is None:
        raise LookupError(f"approval_matrix row not found: {action_type}")
    pv = await append_policy_version(
        session,
        version_label=f"promote-{action_type}",
        source="api_promote",
        payload={"action_type": action_type, "scope": scope},
        actor_id=actor_id,
    )
    row.scope = dict(scope)
    row.enabled = True
    if set_autonomous:
        row.autonomous = True
        row.approval_required = False
    row.policy_version_id = pv.id
    await session.flush()
    return row


async def revoke_matrix_row(
    session: AsyncSession,
    *,
    action_type: str,
    actor_id: str,
) -> ApprovalMatrix:
    row = await get_matrix_row(session, action_type)
    if row is None:
        raise LookupError(f"approval_matrix row not found: {action_type}")
    pv = await append_policy_version(
        session,
        version_label=f"revoke-{action_type}",
        source="api_revoke",
        payload={"action_type": action_type, "enabled": False},
        actor_id=actor_id,
    )
    row.enabled = False
    row.policy_version_id = pv.id
    await session.flush()
    return row
