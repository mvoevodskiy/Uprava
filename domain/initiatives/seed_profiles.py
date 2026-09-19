"""PipelineProfile seed — Bootstrap §15A/§15B + explicit stages[] (D-04, D-05)."""

from __future__ import annotations

from typing import Any
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from storage.db.models import PipelineProfile

# Bootstrap §15A shape + RESEARCH suggested stages for OWNER_DIRECTED.
_OWNER_DIRECTED_CONFIG: dict[str, Any] = {
    "pipeline": "OWNER_DIRECTED",
    "objective": {
        "source": "OWNER",
        "immutable_without_owner": True,
    },
    "research": {"solution_depth": "LIGHT"},
    "market_validation": {"enabled": False},
    "external_sales": {"enabled": False},
    "architecture": {"enabled": True},
    "implementation": {"enabled": True},
    "qa": {"enabled": True},
    "security_review": {"mode": "CONDITIONAL"},
    "deployment": {"enabled": True},
    "maintenance": {"enabled": True},
    "budget": {"amount_rub": 15000, "hard_limit": True},
    "stages": [
        {"code": "SOLUTION_RESEARCH", "sort_order": 10, "enabled": True},
        {"code": "ARCHITECTURE", "sort_order": 20, "enabled": True},
        {"code": "IMPLEMENTATION", "sort_order": 30, "enabled": True},
        {"code": "QA", "sort_order": 40, "enabled": True},
        {"code": "SECURITY", "sort_order": 50, "enabled": True},
        {"code": "DEPLOYMENT", "sort_order": 60, "enabled": True},
        {"code": "MEASUREMENT", "sort_order": 70, "enabled": True},
    ],
}

# Bootstrap §15B shape + RESEARCH suggested stages for CLIENT_DELIVERY.
_CLIENT_DELIVERY_CONFIG: dict[str, Any] = {
    "pipeline": "CLIENT_DELIVERY",
    "client_source": "owner_provided",
    "objective": {
        "source": "CLIENT_CONTRACT",
        "immutable_without_owner_or_contract_change": True,
    },
    "market_validation": {"enabled": False},
    "external_sales": {"enabled": False},
    "opportunity_search": {"enabled": False},
    "architecture": {"enabled": True},
    "implementation": {"enabled": True, "coding_kernel": "shared"},
    "qa": {"enabled": True},
    "preview": {"enabled": True, "ttl_hours": 24},
    "delivery": {"enabled": True},
    "acceptance": {"enabled": True},
    "support": {"enabled": True},
    "budget": {
        "hard_limit": True,
        "track_development_cost": True,
        "track_delivery_margin": True,
    },
    "stages": [
        {"code": "ARCHITECTURE", "sort_order": 10, "enabled": True},
        {"code": "IMPLEMENTATION", "sort_order": 20, "enabled": True},
        {"code": "QA", "sort_order": 30, "enabled": True},
        {"code": "PREVIEW", "sort_order": 40, "enabled": True},
        {"code": "DELIVERY", "sort_order": 50, "enabled": True},
        {"code": "SUPPORT", "sort_order": 60, "enabled": True},
    ],
}

SEED_PIPELINE_PROFILES: dict[str, dict[str, Any]] = {
    "OWNER_DIRECTED": {
        "name": "Owner Directed",
        "config": _OWNER_DIRECTED_CONFIG,
    },
    "CLIENT_DELIVERY": {
        "name": "Client Delivery",
        "config": _CLIENT_DELIVERY_CONFIG,
    },
}


def load_seed_profile_definitions() -> dict[str, dict[str, Any]]:
    """Return bootstrap profile definitions keyed by code (immutable seed content)."""
    return {
        code: {"name": row["name"], "config": dict(row["config"])}
        for code, row in SEED_PIPELINE_PROFILES.items()
    }


async def seed_profiles(session: AsyncSession) -> list[PipelineProfile]:
    """Insert missing PipelineProfile rows by code; do not overwrite existing config (D-05)."""
    defs = load_seed_profile_definitions()
    rows: list[PipelineProfile] = []
    for code, defn in sorted(defs.items()):
        result = await session.execute(
            select(PipelineProfile).where(PipelineProfile.code == code)
        )
        existing = result.scalar_one_or_none()
        if existing is not None:
            rows.append(existing)
            continue
        row = PipelineProfile(
            id=uuid4(),
            code=code,
            name=str(defn["name"]),
            config=dict(defn["config"]),
        )
        session.add(row)
        rows.append(row)
    await session.flush()
    return rows
