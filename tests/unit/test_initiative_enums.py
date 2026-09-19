"""Unit tests — initiative_type / client_source / cost kind (INIT-01..03).

Threat: T-03-01 — invalid enum rejected at validator boundary.
"""

from __future__ import annotations

import pytest

from domain.initiatives.enums import (
    CostKind,
    validate_client_source_for_type,
    validate_initiative_type,
)

# Locked Bootstrap §15.0 / CONTEXT taxonomy (English API values).
INITIATIVE_TYPES = (
    "OWNER_DIRECTED",
    "OWNER_SPONSORED_COMMERCIAL",
    "AUTONOMOUS_COMMERCIAL",
    "CLIENT_DELIVERY",
    "INTERNAL_CAPABILITY",
)
COST_KINDS = ("model", "worker", "infra", "tool")


def test_all_five_initiative_types_accepted():
    """INIT-01/02: domain validator accepts all five initiative_type values."""
    for value in INITIATIVE_TYPES:
        assert validate_initiative_type(value) == value


def test_unknown_initiative_type_rejected():
    """INIT-01 / T-03-01: unknown initiative_type rejected at validator boundary."""
    with pytest.raises(ValueError):
        validate_initiative_type("NOT_A_REAL_TYPE")


def test_client_delivery_requires_client_source():
    """INIT-03 / D-18: CLIENT_DELIVERY requires client_source."""
    with pytest.raises(ValueError):
        validate_client_source_for_type("CLIENT_DELIVERY", None)


def test_owner_directed_allows_null_client_source():
    """INIT-03: OWNER_DIRECTED allows null client_source."""
    assert validate_client_source_for_type("OWNER_DIRECTED", None) is None


def test_cost_kinds_include_model_worker_infra_tool():
    """COST-01 / Bootstrap §15.0: cost kinds include model|worker|infra|tool."""
    values = {m.value for m in CostKind}
    for kind in COST_KINDS:
        assert kind in values
