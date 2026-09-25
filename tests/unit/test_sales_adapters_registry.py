"""Sales adapters registry Wave 0 stubs (SPEC-09).

§16 channel adapters registered for commercial outbound (TG/VK/Avito/web/…).
Unskip when sales adapter registry lands (plan 07-06).
Skip reason locked: `M7 Wave 0 stub — unskip in later plan`
"""

from __future__ import annotations

import pytest

_SKIP = pytest.mark.skip(reason="M7 Wave 0 stub — unskip in later plan")


@_SKIP
def test_sales_adapters_registry_lists_section16():
    """Registry exposes §16 sales adapters (SPEC-09)."""
    assert False, "unskip in plan 07-06"


@_SKIP
def test_sales_adapters_registry_unknown_denied():
    """Unknown adapter id is rejected (SPEC-09)."""
    assert False, "unskip in plan 07-06"
