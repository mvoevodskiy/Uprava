"""§22 approval matrix seed — repo JSON is bootstrap only; DB is SoT after seed (D-06, D-14)."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from governance.protected_actions.registry import ACTION_TYPES
from storage.repositories import policies as policies_repo

_SEED_JSON = (
    Path(__file__).resolve().parents[2] / "policies" / "opa" / "data" / "approval_matrix.seed.json"
)

# Populated at import from seed file (minus _comment).
SECTION_22_SEED_ROWS: dict[str, dict[str, Any]] = {}


def _load_raw_seed() -> dict[str, Any]:
    raw = json.loads(_SEED_JSON.read_text(encoding="utf-8"))
    return {k: v for k, v in raw.items() if not k.startswith("_")}


def load_seed_definitions() -> dict[str, dict[str, Any]]:
    """Return §22 seed rows keyed by action_type (immutable bootstrap content)."""
    defs = _load_raw_seed()
    missing = ACTION_TYPES - set(defs)
    extra = set(defs) - ACTION_TYPES
    if missing or extra:
        raise ValueError(f"seed/registry mismatch: missing={sorted(missing)} extra={sorted(extra)}")
    return defs


SECTION_22_SEED_ROWS = load_seed_definitions()


async def seed_approval_matrix(session: AsyncSession) -> list[Any]:
    """Insert one row per §22 action_type; idempotent on re-run (D-05).

    Creates a policy_versions trail with source=seed. Does not sync OPA — caller
    should invoke sync_enabled_matrix_to_opa after commit when desired.
    """
    defs = load_seed_definitions()
    return await policies_repo.upsert_seed_matrix(session, definitions=defs, actor_id="system")
