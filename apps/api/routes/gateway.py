"""POST /v1/gateway/execute — thin Tool Gateway router (D-01 / D-03 / D-05)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.deps import get_policy_service
from apps.api.settings import Settings, get_settings
from domain.tools.identity import GatewaySubject, resolve_gateway_subject
from domain.tools.pipeline import GatewayContext, gateway_execute
from domain.tools.responses import GatewayExecuteIn, GatewayResult
from governance.policy_service import PolicyService
from storage.db.session import get_session

router = APIRouter(prefix="/v1/gateway", tags=["gateway"])


@router.post("/execute", response_model=GatewayResult)
async def post_gateway_execute(
    body: GatewayExecuteIn,
    response: Response,
    session: AsyncSession = Depends(get_session),
    subject: GatewaySubject = Depends(resolve_gateway_subject),
    policy: PolicyService = Depends(get_policy_service),
    settings: Settings = Depends(get_settings),
) -> GatewayResult:
    """Unified Tool Gateway entrypoint — identity from Bearer, never body subject."""
    if not body.idempotency_key or not str(body.idempotency_key).strip():
        # D-27 / D-30: key required for writes and reads
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            detail={
                "status": "conflict",
                "code": "missing_idempotency_key",
                "message": "idempotency_key is required",
            },
        )

    ctx = GatewayContext(
        session=session,
        subject=subject,
        policy=policy,
        settings=settings,
    )
    result = await gateway_execute(
        ctx,
        tool_id=body.tool_id,
        payload=body.payload,
        idempotency_key=str(body.idempotency_key).strip(),
    )

    if result.status == "in_progress":
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            detail=result.model_dump(mode="json"),
        )
    if result.status == "conflict":
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            detail=result.model_dump(mode="json"),
        )
    if result.status == "approval_required":
        response.status_code = status.HTTP_202_ACCEPTED
    else:
        response.status_code = status.HTTP_200_OK
    return result
