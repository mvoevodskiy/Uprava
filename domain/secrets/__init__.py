"""Core-only secret helpers — SecretReference mint receipts + ephemeral inject (D-19/D-20)."""

from domain.secrets.gitlab_tokens import (
    BOT_TOKEN_ENV_KEYS,
    EphemeralTokenVault,
    MissingSecretReferenceError,
    build_job_inject_env,
    create_secret_reference_for_mint,
    resolve_ephemeral_token,
)
from domain.secrets.store import load_gitlab_bot_token

__all__ = [
    "BOT_TOKEN_ENV_KEYS",
    "EphemeralTokenVault",
    "MissingSecretReferenceError",
    "build_job_inject_env",
    "create_secret_reference_for_mint",
    "load_gitlab_bot_token",
    "resolve_ephemeral_token",
]
