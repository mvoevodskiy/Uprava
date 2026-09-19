"""Wave 0 Nyquist stubs — commercial AI cost aggregate exclusion (COST-02, D-12).

Threat: T-03-03 — OWNER_DIRECTED / INTERNAL_CAPABILITY must not poison commercial totals.
Unskip when domain/initiatives/enums.py COMMERCIAL_TYPES + aggregate exist.
"""

from __future__ import annotations

import pytest

SKIP_REASON = "M2 Wave 0 stub — unskip in later plan"

# D-12 membership (CONTEXT): IN commercial set; OUT excluded from commercial ratio signals.
COMMERCIAL_IN = frozenset(
    {
        "AUTONOMOUS_COMMERCIAL",
        "OWNER_SPONSORED_COMMERCIAL",
        "CLIENT_DELIVERY",
    }
)
COMMERCIAL_OUT = frozenset({"OWNER_DIRECTED", "INTERNAL_CAPABILITY"})


@pytest.mark.skip(reason=SKIP_REASON)
def test_commercial_types_frozenset_matches_d12():
    """COST-02 / D-12: COMMERCIAL_TYPES matches locked membership set."""
    from domain.initiatives.enums import COMMERCIAL_TYPES

    assert COMMERCIAL_TYPES == COMMERCIAL_IN
    assert COMMERCIAL_OUT.isdisjoint(COMMERCIAL_TYPES)


@pytest.mark.skip(reason=SKIP_REASON)
def test_owner_directed_and_internal_excluded_from_aggregate():
    """COST-02 / T-03-03: OWNER_DIRECTED and INTERNAL_CAPABILITY costs excluded."""
    from domain.initiatives.commercial import commercial_ai_cost_aggregate
    from domain.initiatives.enums import COMMERCIAL_TYPES

    # Placeholder shape — real test will seed costs per type and assert totals.
    result = commercial_ai_cost_aggregate.__doc__  # noqa: F841 — wired when implemented
    assert "OWNER_DIRECTED" not in COMMERCIAL_TYPES
    assert "INTERNAL_CAPABILITY" not in COMMERCIAL_TYPES


@pytest.mark.skip(reason=SKIP_REASON)
def test_commercial_types_included_in_aggregate():
    """COST-02 / D-12: AUTONOMOUS / OWNER_SPONSORED / CLIENT_DELIVERY included."""
    from domain.initiatives.enums import COMMERCIAL_TYPES

    for t in COMMERCIAL_IN:
        assert t in COMMERCIAL_TYPES


@pytest.mark.skip(reason=SKIP_REASON)
def test_commercial_ratio_is_null():
    """D-11–D-13: aggregate returns ratio=None (not computed / not stored)."""
    from domain.initiatives.commercial import commercial_ai_cost_aggregate

    # When implemented: result = await commercial_ai_cost_aggregate(session)
    # assert result["ratio"] is None
    assert callable(commercial_ai_cost_aggregate)
