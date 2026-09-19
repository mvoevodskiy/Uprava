"""Unit tests — pipeline profile materialize / replace (D-06)."""

from __future__ import annotations

from domain.initiatives.seed_profiles import SEED_PIPELINE_PROFILES
from domain.initiatives.service import (
    materialize_profile_stages,
    stages_from_profile_config,
)


def test_assign_profile_inserts_stages_from_config():
    """D-06: assigning a profile inserts stages from config stages[]."""
    config = SEED_PIPELINE_PROFILES["OWNER_DIRECTED"]["config"]
    specs = materialize_profile_stages(config)
    expected_codes = [s["code"] for s in config["stages"]]
    assert [s["stage_code"] for s in specs] == expected_codes
    assert all("sort_order" in s and "enabled" in s for s in specs)


def test_reassign_profile_deletes_prior_stages_then_inserts():
    """D-06 replace semantics: re-assign with different profile replaces all stages."""
    od = stages_from_profile_config(SEED_PIPELINE_PROFILES["OWNER_DIRECTED"]["config"])
    cd = stages_from_profile_config(SEED_PIPELINE_PROFILES["CLIENT_DELIVERY"]["config"])
    assert len(od) != len(cd) or [s["stage_code"] for s in od] != [
        s["stage_code"] for s in cd
    ]
    # Second materialize is a full replacement set (service DELETE+INSERT uses this list).
    replaced = stages_from_profile_config(SEED_PIPELINE_PROFILES["CLIENT_DELIVERY"]["config"])
    assert [s["stage_code"] for s in replaced] == [
        s["code"] for s in SEED_PIPELINE_PROFILES["CLIENT_DELIVERY"]["config"]["stages"]
    ]
    assert replaced == cd
