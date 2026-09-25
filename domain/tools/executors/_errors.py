"""Map domain / HTTP-style errors to GatewayResult (validation / not_found / conflict)."""

from __future__ import annotations

from typing import Any

from fastapi import HTTPException
from pydantic import ValidationError as PydanticValidationError

from domain.tools.responses import GatewayResult, conflict, deny


def validation_error(tool_id: str, message: str) -> GatewayResult:
    """Client validation failure — unified body (maps to 4xx semantics)."""
    return deny(tool_id, code="validation", message=message)


def not_found(tool_id: str, message: str) -> GatewayResult:
    return deny(tool_id, code="not_found", message=message)


def map_exc(tool_id: str, exc: BaseException) -> GatewayResult | None:
    """Return GatewayResult for known domain errors; None if not mapped."""
    # Local imports keep this module free of domain package cycles at import time.
    from domain.approvals.service import (
        ApprovalExpiredError,
        ApprovalNotFoundError,
        ConflictError as ApprovalConflictError,
    )
    from domain.initiatives.service import (
        ConflictError as InitiativeConflictError,
        NotFoundError as InitiativeNotFoundError,
        ValidationError as InitiativeValidationError,
    )
    from domain.payments.service import (
        ConflictError as PaymentConflictError,
        NotFoundError as PaymentNotFoundError,
        ValidationError as PaymentValidationError,
    )
    from domain.proposals.service import (
        ConflictError as ProposalConflictError,
        NotFoundError as ProposalNotFoundError,
        ValidationError as ProposalValidationError,
    )
    from domain.tasks.state_machine import IllegalTransitionError

    if isinstance(exc, PydanticValidationError):
        return validation_error(tool_id, str(exc))
    if isinstance(
        exc,
        (InitiativeValidationError, PaymentValidationError, ProposalValidationError),
    ):
        return validation_error(tool_id, str(exc))
    if isinstance(exc, ValueError) and not isinstance(
        exc,
        (InitiativeValidationError, PaymentValidationError, ProposalValidationError),
    ):
        # policy reject_global_wildcard / reject reason length, etc.
        return validation_error(tool_id, str(exc))
    if isinstance(
        exc,
        (
            InitiativeNotFoundError,
            PaymentNotFoundError,
            ProposalNotFoundError,
            ApprovalNotFoundError,
            LookupError,
        ),
    ):
        return not_found(tool_id, str(exc) or "not found")
    if isinstance(
        exc,
        (
            InitiativeConflictError,
            PaymentConflictError,
            ProposalConflictError,
            ApprovalConflictError,
            ApprovalExpiredError,
            IllegalTransitionError,
        ),
    ):
        return conflict(tool_id, message=str(exc))
    if isinstance(exc, HTTPException):
        detail = exc.detail
        msg = detail if isinstance(detail, str) else str(detail)
        if exc.status_code == 404:
            return not_found(tool_id, msg)
        if exc.status_code in {400, 422}:
            return validation_error(tool_id, msg)
        if exc.status_code == 409:
            return conflict(tool_id, message=msg)
        return deny(tool_id, code=f"http_{exc.status_code}", message=msg)
    return None


def require_uuid(tool_id: str, value: Any, *, field: str) -> tuple[Any, GatewayResult | None]:
    """Parse UUID from payload field; return (uuid, None) or (None, error result)."""
    import uuid as uuid_mod

    if value is None:
        return None, validation_error(tool_id, f"{field} is required")
    try:
        return uuid_mod.UUID(str(value)), None
    except (ValueError, TypeError):
        return None, validation_error(tool_id, f"{field} must be a UUID")
