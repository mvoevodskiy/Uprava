"""Owner Bearer matrix promote / revoke APIs (D-16, D-17)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.auth import require_owner
from apps.api.deps import get_opa_client
from apps.api.schemas import MatrixRowOut, PromoteScopeIn
from domain.policies.matrix import promote_scoped, reject_global_wildcard_scope, revoke_matrix_row
from governance.policy_client import OpaClient
from storage.db.session import get_session
from storage.repositories import policies as policies_repo

router = APIRouter(prefix="/policies", tags=["policies"])


@router.get("/matrix", response_model=list[MatrixRowOut])
async def list_matrix(
    session: AsyncSession = Depends(get_session),
    _: str = Depends(require_owner),
) -> list[MatrixRowOut]:
    rows = await policies_repo.list_matrix_rows(session)
    return [MatrixRowOut.model_validate(r) for r in rows]


@router.post("/matrix/promote", response_model=MatrixRowOut)
async def promote_matrix(
    body: PromoteScopeIn,
    session: AsyncSession = Depends(get_session),
    actor_id: str = Depends(require_owner),
    opa: OpaClient = Depends(get_opa_client),
) -> MatrixRowOut:
    """Always-allow action_type for a non-wildcard scope (D-16 / T-02-04)."""
    try:
        reject_global_wildcard_scope(body.scope)
    except ValueError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from exc
    try:
        row = await promote_scoped(
            session,
            action_type=body.action_type,
            scope=body.scope,
            actor_id=actor_id,
            opa_client=opa,
        )
    except LookupError as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from exc
    return MatrixRowOut.model_validate(row)


@router.post("/matrix/{action_type}/revoke", response_model=MatrixRowOut)
async def revoke_matrix(
    action_type: str,
    session: AsyncSession = Depends(get_session),
    actor_id: str = Depends(require_owner),
    opa: OpaClient = Depends(get_opa_client),
) -> MatrixRowOut:
    """Disable matrix row + policy_versions trail (D-17)."""
    try:
        row = await revoke_matrix_row(
            session,
            action_type=action_type,
            actor_id=actor_id,
            opa_client=opa,
        )
    except LookupError as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, str(exc)) from exc
    return MatrixRowOut.model_validate(row)
