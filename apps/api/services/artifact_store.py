"""Core local-volume artifact store (D-14 / OWNER-PREP §8 lock 1).

Interface: put / get / presign. Phase 5 backend is a filesystem under
ARTIFACTS_ROOT (default /var/lib/uprava/artifacts). Later MinIO/S3 swap
is config + copy behind the same methods.
"""

from __future__ import annotations

import json
import re
import secrets
import time
from dataclasses import dataclass
from pathlib import Path
from uuid import uuid4

_SAFE_KEY = re.compile(r"^[A-Za-z0-9._/-]+$")


class ArtifactStoreError(Exception):
    def __init__(self, code: str, message: str) -> None:
        self.code = code
        self.message = message
        super().__init__(message)


@dataclass(slots=True)
class PresignResult:
    artifact_id: str
    upload_token: str
    upload_url: str
    expires_at: float
    job_id: str
    key: str


@dataclass(slots=True)
class ArtifactMeta:
    artifact_id: str
    job_id: str
    key: str
    size_bytes: int
    sha256: str | None = None


def sanitize_artifact_key(key: str) -> str:
    """Reject absolute paths, ``..`` segments, and empty keys."""
    if not key or not isinstance(key, str):
        raise ArtifactStoreError("invalid_key", "key is required")
    if key.startswith("/") or key.startswith("\\"):
        raise ArtifactStoreError("invalid_key", "absolute paths are forbidden")
    parts = key.replace("\\", "/").split("/")
    if any(p in {"", ".", ".."} for p in parts):
        raise ArtifactStoreError("invalid_key", "path traversal is forbidden")
    if not _SAFE_KEY.match(key.replace("\\", "/")):
        raise ArtifactStoreError("invalid_key", "key has illegal characters")
    return "/".join(parts)


class LocalVolumeArtifactStore:
    """Filesystem blob store under ``root/{job_id}/{key}``."""

    def __init__(self, root: Path, *, presign_ttl_sec: int = 300) -> None:
        self.root = Path(root)
        self.presign_ttl_sec = presign_ttl_sec
        self.root.mkdir(parents=True, exist_ok=True)
        (self.root / ".pending").mkdir(parents=True, exist_ok=True)
        (self.root / ".meta").mkdir(parents=True, exist_ok=True)

    def _blob_path(self, job_id: str, key: str) -> Path:
        safe = sanitize_artifact_key(key)
        path = (self.root / job_id / safe).resolve()
        root_resolved = self.root.resolve()
        if not str(path).startswith(str(root_resolved) + "/") and path != root_resolved:
            # Ensure containment after resolve
            try:
                path.relative_to(root_resolved)
            except ValueError as exc:
                raise ArtifactStoreError("invalid_key", "path escapes artifacts root") from exc
        return path

    def _pending_path(self, token: str) -> Path:
        return self.root / ".pending" / f"{token}.json"

    def _meta_path(self, artifact_id: str) -> Path:
        return self.root / ".meta" / f"{artifact_id}.json"

    def presign(self, *, job_id: str, key: str) -> PresignResult:
        sanitize_artifact_key(key)
        artifact_id = str(uuid4())
        upload_token = secrets.token_urlsafe(32)
        expires_at = time.time() + self.presign_ttl_sec
        pending = {
            "artifact_id": artifact_id,
            "job_id": job_id,
            "key": key,
            "expires_at": expires_at,
        }
        self._pending_path(upload_token).write_text(json.dumps(pending), encoding="utf-8")
        return PresignResult(
            artifact_id=artifact_id,
            upload_token=upload_token,
            upload_url=f"/v1/artifacts/upload/{upload_token}",
            expires_at=expires_at,
            job_id=job_id,
            key=key,
        )

    def put_via_token(self, upload_token: str, data: bytes) -> ArtifactMeta:
        path = self._pending_path(upload_token)
        if not path.is_file():
            raise ArtifactStoreError("invalid_token", "upload token not found or expired")
        pending = json.loads(path.read_text(encoding="utf-8"))
        if float(pending.get("expires_at", 0)) < time.time():
            path.unlink(missing_ok=True)
            raise ArtifactStoreError("token_expired", "upload token expired")
        job_id = str(pending["job_id"])
        key = str(pending["key"])
        artifact_id = str(pending["artifact_id"])
        blob = self._blob_path(job_id, key)
        blob.parent.mkdir(parents=True, exist_ok=True)
        blob.write_bytes(data)
        import hashlib

        digest = hashlib.sha256(data).hexdigest()
        meta = ArtifactMeta(
            artifact_id=artifact_id,
            job_id=job_id,
            key=key,
            size_bytes=len(data),
            sha256=digest,
        )
        self._meta_path(artifact_id).write_text(
            json.dumps(
                {
                    "artifact_id": artifact_id,
                    "job_id": job_id,
                    "key": key,
                    "size_bytes": len(data),
                    "sha256": digest,
                    "path": str(blob.relative_to(self.root)),
                }
            ),
            encoding="utf-8",
        )
        path.unlink(missing_ok=True)
        return meta

    def get(self, artifact_id: str) -> tuple[bytes, ArtifactMeta]:
        meta_path = self._meta_path(artifact_id)
        if not meta_path.is_file():
            raise ArtifactStoreError("not_found", "artifact not found")
        raw = json.loads(meta_path.read_text(encoding="utf-8"))
        rel = raw.get("path")
        if not rel:
            raise ArtifactStoreError("corrupt", "artifact metadata missing path")
        blob = (self.root / rel).resolve()
        try:
            blob.relative_to(self.root.resolve())
        except ValueError as exc:
            raise ArtifactStoreError("corrupt", "artifact path escapes root") from exc
        if not blob.is_file():
            raise ArtifactStoreError("not_found", "artifact blob missing")
        data = blob.read_bytes()
        meta = ArtifactMeta(
            artifact_id=str(raw["artifact_id"]),
            job_id=str(raw["job_id"]),
            key=str(raw["key"]),
            size_bytes=int(raw.get("size_bytes") or len(data)),
            sha256=raw.get("sha256"),
        )
        return data, meta

    def job_id_for_artifact(self, artifact_id: str) -> str | None:
        meta_path = self._meta_path(artifact_id)
        if not meta_path.is_file():
            return None
        raw = json.loads(meta_path.read_text(encoding="utf-8"))
        return str(raw.get("job_id") or "") or None
