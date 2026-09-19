"""Wave 0 Nyquist stubs — initiative_type / client_source / cost kind (INIT-01..03).

Threat: T-03-01 — invalid enum rejected at validator boundary.
Unskip in later Wave when domain/initiatives/enums.py + validators exist.
"""

from __future__ import annotations

import pytest

SKIP_REASON = "M2 Wave 0 stub — unskip in later plan"

# Locked Bootstrap §15.0 / CONTEXT taxonomy (English API values).
INITIATIVE_TYPES = (
    "OWNER_DIRECTED",
    "OWNER_SPONSORED_COMMERCIAL",
    "AUTONOMOUS_COMMERCIAL",
    "CLIENT_DELIVERY",
    "INTERNAL_CAPABILITY",
)
CLIENT_SOURCES = (
    "owner_provided",
    "trusted_referral",
    "inbound",
    "autonomous_pipeline",
)
COST_KINDS = ("model", "worker", "infra", "tool")


@pytest.mark.skip(reason=SKIP_REASON)
def test_all_five_initiative_types_accepted():
    """INIT-01/02: domain validator accepts all five initiative_type values."""
    from domain.initiatives.enums import InitiativeType  # noqa: F401
    from domain.initiatives.validators import validate_initiative_type

    for value in INITIATIVE_TYPES:
        assert validate_initiative_type(value) == value


@pytest.mark.skip(reason=SKIP_REASON)
def test_unknown_initiative_type_rejected():
    """INIT-01 / T-03-01: unknown initiative_type rejected at validator boundary."""
    from domain.initiatives.validators import validate_initiative_type

    with pytest.raises((ValueError, TypeError)):
        validate_initiative_type("NOT_A_REAL_TYPE")


@pytest.mark.skip(reason=SKIP_REASON)
def test_client_delivery_requires_client_source():
    """INIT-03 / D-18: CLIENT_DELIVERY requires client_source."""
    from domain.initiatives.validators import validate_client_source_for_type

    with pytest.raises((ValueError, TypeError)):
        validate_client_source_for_type("CLIENT_DELIVERY", None)


@pytest.mark.skip(reason=SKIP_REASON)
def test_owner_directed_allows_null_client_source():
    """INIT-03: OWNER_DIRECTED allows null client_source."""
    from domain.initiatives.validators import validate_client_source_for_type

    assert validate_client_source_for_type("OWNER_DIRECTED", None) is None


@pytest.mark.skip(reason=SKIP_REASON)
def test_cost_kinds_include_model_worker_infra_tool():
    """COST-01 / Bootstrap §15.0: cost kinds include model|worker|infra|tool."""
    from domain.initiatives.enums import CostKind

    values = {m.value if hasattr(m, "value") else m for m in CostKind}
    for kind in COST_KINDS:
        assert kind in values
