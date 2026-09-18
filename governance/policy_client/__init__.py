"""OPA policy client package — fail-closed Decision API."""

from governance.policy_client.client import OpaClient, decide, sync_matrix
from governance.policy_client.types import Decision, deny

__all__ = [
    "Decision",
    "OpaClient",
    "decide",
    "deny",
    "sync_matrix",
]
