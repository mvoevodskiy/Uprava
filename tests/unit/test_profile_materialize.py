"""Wave 0 Nyquist stubs — pipeline profile materialize / replace (D-06).

Unskip when profile assign service inserts stages[] and replaces on re-assign.
"""

from __future__ import annotations

import pytest

SKIP_REASON = "M2 Wave 0 stub — unskip in later plan"


@pytest.mark.skip(reason=SKIP_REASON)
def test_assign_profile_inserts_stages_from_config():
    """D-06: assigning a profile inserts stages from config stages[]."""
    from domain.initiatives.profile import materialize_profile_stages

    # When implemented: materialize creates one Stage row per stages[] entry.
    assert callable(materialize_profile_stages)


@pytest.mark.skip(reason=SKIP_REASON)
def test_reassign_profile_deletes_prior_stages_then_inserts():
    """D-06 replace semantics: re-assign deletes prior stage rows then inserts."""
    from domain.initiatives.profile import materialize_profile_stages

    # When implemented: second assign with different profile_id replaces all stages.
    assert callable(materialize_profile_stages)
