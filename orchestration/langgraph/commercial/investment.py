"""Investment / validation stage after Owner Approval (D-07)."""

from __future__ import annotations

import logging
from typing import Any

from domain.tasks.state_machine import TaskStatus

logger = logging.getLogger(__name__)


def deny_investment_without_approval(
    *,
    proposal_approved: bool,
    proposal_hash: str | None,
) -> dict[str, Any] | None:
    """Return failure dict if investment attempted without Approval (T-07-07-ELEV)."""
    if proposal_approved and proposal_hash:
        return None
    return {
        "status": TaskStatus.FAILED.value,
        "error": "investment denied: Owner Approval required (D-07)",
        "investment_denied": True,
        "stage": "INVESTMENT",
    }


async def run_investment(
    *,
    proposal_approved: bool,
    proposal_hash: str | None,
    proposal_payload: dict[str, Any] | None,
) -> dict[str, Any]:
    """Activate investment only after CEO proposal Approval."""
    denied = deny_investment_without_approval(
        proposal_approved=proposal_approved,
        proposal_hash=proposal_hash,
    )
    if denied is not None:
        return denied
    budget = (proposal_payload or {}).get("budget_minor")
    return {
        "stage": "INVESTMENT",
        "investment_active": True,
        "investment_budget_minor": budget,
        "investment_denied": False,
    }


async def run_validation(*, investment_active: bool) -> dict[str, Any]:
    """Post-investment validation gate."""
    if not investment_active:
        return {
            "status": TaskStatus.FAILED.value,
            "error": "validation skipped: investment not active",
            "stage": "VALIDATION",
        }
    return {"stage": "VALIDATION", "validation_passed": True}
