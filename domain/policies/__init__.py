"""Domain policy matrix seed + promote/revoke."""

from domain.policies.matrix import (
    build_opa_matrix_document,
    can_owner_resolve,
    promote_scoped,
    reject_global_wildcard_scope,
    revoke_matrix_row,
    sync_enabled_matrix_to_opa,
)
from domain.policies.seed import SECTION_22_SEED_ROWS, load_seed_definitions, seed_approval_matrix

__all__ = [
    "SECTION_22_SEED_ROWS",
    "build_opa_matrix_document",
    "can_owner_resolve",
    "load_seed_definitions",
    "promote_scoped",
    "reject_global_wildcard_scope",
    "revoke_matrix_row",
    "seed_approval_matrix",
    "sync_enabled_matrix_to_opa",
]
