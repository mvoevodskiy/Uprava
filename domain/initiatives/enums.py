"""Initiative domain enums and validators (Bootstrap §15.0 / CONTEXT D-12)."""

from __future__ import annotations

from enum import StrEnum


class InitiativeType(StrEnum):
    OWNER_DIRECTED = "OWNER_DIRECTED"
    OWNER_SPONSORED_COMMERCIAL = "OWNER_SPONSORED_COMMERCIAL"
    AUTONOMOUS_COMMERCIAL = "AUTONOMOUS_COMMERCIAL"
    CLIENT_DELIVERY = "CLIENT_DELIVERY"
    INTERNAL_CAPABILITY = "INTERNAL_CAPABILITY"


class ClientSource(StrEnum):
    OWNER_PROVIDED = "owner_provided"
    TRUSTED_REFERRAL = "trusted_referral"
    INBOUND = "inbound"
    AUTONOMOUS_PIPELINE = "autonomous_pipeline"


class CostKind(StrEnum):
    MODEL = "model"
    WORKER = "worker"
    INFRA = "infra"
    TOOL = "tool"


class AcceptanceStatus(StrEnum):
    NONE = "none"
    PENDING = "pending"
    ACCEPTED = "accepted"
    REJECTED = "rejected"


# D-12: commercial membership by initiative_type (English API/DB values).
COMMERCIAL_TYPES: frozenset[str] = frozenset(
    {
        InitiativeType.AUTONOMOUS_COMMERCIAL.value,
        InitiativeType.OWNER_SPONSORED_COMMERCIAL.value,
        InitiativeType.CLIENT_DELIVERY.value,
    }
)


def validate_initiative_type(value: str) -> str:
    """Accept a known initiative_type; raise ValueError otherwise."""
    try:
        return InitiativeType(value).value
    except ValueError as exc:
        raise ValueError(f"invalid initiative_type: {value!r}") from exc


def validate_client_source(value: str | None) -> str | None:
    """Accept a known client_source or None; raise ValueError otherwise."""
    if value is None:
        return None
    try:
        return ClientSource(value).value
    except ValueError as exc:
        raise ValueError(f"invalid client_source: {value!r}") from exc


def validate_client_source_for_type(
    initiative_type: str, client_source: str | None
) -> str | None:
    """CLIENT_DELIVERY requires client_source (D-18); other types allow None."""
    itype = validate_initiative_type(initiative_type)
    source = validate_client_source(client_source)
    if itype == InitiativeType.CLIENT_DELIVERY.value and source is None:
        raise ValueError("CLIENT_DELIVERY requires client_source")
    return source


def validate_cost_kind(value: str) -> str:
    """Accept a known cost kind; raise ValueError otherwise."""
    try:
        return CostKind(value).value
    except ValueError as exc:
        raise ValueError(f"invalid cost kind: {value!r}") from exc


def validate_acceptance_status(value: str) -> str:
    """Accept a known acceptance_status; raise ValueError otherwise."""
    try:
        return AcceptanceStatus(value).value
    except ValueError as exc:
        raise ValueError(f"invalid acceptance_status: {value!r}") from exc
