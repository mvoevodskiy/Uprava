"""Ephemeral GitLab Project Access Token mint receipts + job inject (CODE-05).

DB ``SecretReference.meta`` stores token_id + SHA-256 hash only — never plaintext.
Plaintext lives in Core process vault until inject / revoke (D-19/D-20/D-42).
"""

from __future__ import annotations

import hashlib
import threading
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any
from uuid import UUID, uuid4

from integrations.adapters.gitlab_ce import ProjectAccessToken

# Keys that must never appear in sandbox job env (bot / long-lived forge).
BOT_TOKEN_ENV_KEYS = frozenset(
    {
        "GITLAB_BOT_TOKEN",
        "GITLAB_ROOT_PASSWORD",
        "GITLAB_ROOT_TOKEN",
        "UPRAVA_GITLAB_BOT_TOKEN",
        "PRIVATE_TOKEN",
    }
)

# Ephemeral job identity keys allowed after inject.
JOB_TOKEN_ENV_KEY = "GITLAB_TOKEN"


class MissingSecretReferenceError(LookupError):
    """Fail closed when SecretReference / vault entry is absent (CODE-05)."""


@dataclass
class SecretReferenceDraft:
    """In-memory draft mirroring ``core.secret_references`` columns (no session)."""

    id: UUID
    provider: str
    uri: str
    scope: str
    expires_at: datetime | None
    job_id: UUID | None
    meta: dict[str, Any] = field(default_factory=dict)


class EphemeralTokenVault:
    """Process-local map secret_ref_id → plaintext token (Core only)."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._tokens: dict[UUID, str] = {}

    def put(self, secret_ref_id: UUID, token: str) -> None:
        with self._lock:
            self._tokens[secret_ref_id] = token

    def get(self, secret_ref_id: UUID) -> str | None:
        with self._lock:
            return self._tokens.get(secret_ref_id)

    def pop(self, secret_ref_id: UUID) -> str | None:
        with self._lock:
            return self._tokens.pop(secret_ref_id, None)

    def clear(self) -> None:
        with self._lock:
            self._tokens.clear()


# Default vault for Core process (tests inject their own).
_DEFAULT_VAULT = EphemeralTokenVault()


def default_vault() -> EphemeralTokenVault:
    return _DEFAULT_VAULT


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def create_secret_reference_for_mint(
    *,
    job_id: UUID | None,
    mint: ProjectAccessToken,
    project_id: int | str,
    vault: EphemeralTokenVault,
    scope: str,
    secret_ref_id: UUID | None = None,
) -> SecretReferenceDraft:
    """Build mint-receipt SecretReference + stash plaintext in vault."""
    ref_id = secret_ref_id or uuid4()
    expires_at: datetime | None = None
    if mint.expires_at:
        try:
            # GitLab returns YYYY-MM-DD
            expires_at = datetime.strptime(mint.expires_at, "%Y-%m-%d").replace(
                tzinfo=UTC
            )
        except ValueError:
            expires_at = None

    uri = f"secret_store://gitlab_ce/project/{project_id}/access_tokens/{mint.id}"
    meta = {
        "token_id": mint.id,
        "token_name": mint.name,
        "token_hash": token_hash(mint.token),
        "project_id": int(project_id) if str(project_id).isdigit() else project_id,
        "scopes": list(mint.scopes),
        "access_level": mint.access_level,
    }
    vault.put(ref_id, mint.token)
    return SecretReferenceDraft(
        id=ref_id,
        provider="gitlab_ce",
        uri=uri,
        scope=scope,
        expires_at=expires_at,
        job_id=job_id,
        meta=meta,
    )


def resolve_ephemeral_token(
    *,
    secret_ref_id: UUID,
    vault: EphemeralTokenVault,
) -> str:
    """Return short-lived token for WC inject — fail closed if missing."""
    token = vault.get(secret_ref_id)
    if not token:
        raise MissingSecretReferenceError(
            f"secret reference {secret_ref_id} missing or expired"
        )
    return token


def build_job_inject_env(
    *,
    secret_ref_id: UUID,
    vault: EphemeralTokenVault,
    bot_token: str | None = None,
    extra: dict[str, str] | None = None,
) -> dict[str, str]:
    """Build job env with ephemeral GITLAB_TOKEN only — strip bot keys.

    Callers should still run ``sanitize_job_env`` before container start.
    """
    token = resolve_ephemeral_token(secret_ref_id=secret_ref_id, vault=vault)
    out: dict[str, str] = dict(extra or {})
    # Drop any bot / long-lived forge keys before inject
    for key in list(out.keys()):
        if key in BOT_TOKEN_ENV_KEYS or key.upper() in BOT_TOKEN_ENV_KEYS:
            out.pop(key, None)
        if bot_token and out.get(key) == bot_token:
            out.pop(key, None)
    out[JOB_TOKEN_ENV_KEY] = token
    # Defense: never reintroduce bot
    if bot_token:
        for key in list(out.keys()):
            if out.get(key) == bot_token:
                out.pop(key, None)
    return out


def persist_secret_reference(session: Any, draft: SecretReferenceDraft) -> Any:
    """Insert ORM SecretReference from draft (Core trusted path)."""
    from storage.db.models import SecretReference

    row = SecretReference(
        id=draft.id,
        provider=draft.provider,
        uri=draft.uri,
        scope=draft.scope,
        expires_at=draft.expires_at,
        job_id=draft.job_id,
        meta=dict(draft.meta),
    )
    session.add(row)
    return row
