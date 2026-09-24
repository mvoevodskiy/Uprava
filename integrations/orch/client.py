"""Core → staging orch sidecar HTTP client (D-09 / D-10).

Orch lives on uprava-staging (LAN); Core never uses orch SQLite as SoT.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Protocol

import httpx

from domain.preview.allocator import (
    DEFAULT_TTL_SEC,
    PortAllocator,
    PreviewSlot,
    QuotaExceededError,
)


class OrchClientError(Exception):
    def __init__(self, code: str, message: str, status_code: int | None = None) -> None:
        self.code = code
        self.message = message
        self.status_code = status_code
        super().__init__(message)


@dataclass(slots=True)
class OrchAllocation:
    id: str
    initiative_id: str
    port: int
    expires_at: datetime
    lan_url: str
    status: str


class OrchBackend(Protocol):
    async def allocate(
        self, initiative_id: str, *, ttl_sec: float = DEFAULT_TTL_SEC
    ) -> OrchAllocation: ...

    async def destroy(self, preview_id: str) -> OrchAllocation | None: ...

    async def get(self, preview_id: str) -> OrchAllocation | None: ...

    def free_count(self) -> int: ...


class InMemoryOrchBackend:
    """Unit-test / local twin of orch PortAllocator (no HTTP)."""

    def __init__(
        self,
        allocator: PortAllocator | None = None,
        *,
        lan_base: str = "http://192.168.33.213",
    ) -> None:
        self._alloc = allocator or PortAllocator()
        self._lan_base = lan_base.rstrip("/")

    def _slot_to_alloc(self, slot: PreviewSlot) -> OrchAllocation:
        return OrchAllocation(
            id=slot.id,
            initiative_id=slot.initiative_id,
            port=slot.port,
            expires_at=datetime.fromtimestamp(slot.expires_at, tz=UTC),
            lan_url=f"{self._lan_base}:{slot.port}/",
            status=slot.status,
        )

    async def allocate(
        self, initiative_id: str, *, ttl_sec: float = DEFAULT_TTL_SEC
    ) -> OrchAllocation:
        try:
            slot = self._alloc.allocate(initiative_id=initiative_id, ttl_sec=ttl_sec)
        except QuotaExceededError as exc:
            raise OrchClientError("quota_exceeded", str(exc), 429) from exc
        return self._slot_to_alloc(slot)

    async def destroy(self, preview_id: str) -> OrchAllocation | None:
        slot = self._alloc.release(preview_id)
        return self._slot_to_alloc(slot) if slot else None

    async def get(self, preview_id: str) -> OrchAllocation | None:
        self._alloc.sweep()
        slot = self._alloc.get(preview_id)
        return self._slot_to_alloc(slot) if slot else None

    def free_count(self) -> int:
        return self._alloc.free_count()

    @property
    def allocator(self) -> PortAllocator:
        return self._alloc


class HttpOrchBackend:
    """HTTP client to staging orch (default http://192.168.33.213:9090)."""

    def __init__(
        self,
        *,
        base_url: str,
        http: httpx.AsyncClient | None = None,
        timeout: float = 30.0,
    ) -> None:
        self._base_url = base_url.rstrip("/")
        self._http = http
        self._timeout = timeout
        self._owns = http is None
        self._last_free: int | None = None

    async def _client(self) -> httpx.AsyncClient:
        if self._http is not None:
            return self._http
        self._http = httpx.AsyncClient(base_url=self._base_url, timeout=self._timeout)
        return self._http

    async def aclose(self) -> None:
        if self._owns and self._http is not None:
            await self._http.aclose()
            self._http = None

    def _parse(self, data: dict[str, Any]) -> OrchAllocation:
        exp = data.get("expiresAt") or data.get("expires_at")
        if isinstance(exp, str):
            expires = datetime.fromisoformat(exp.replace("Z", "+00:00"))
        else:
            expires = datetime.now(UTC)
        return OrchAllocation(
            id=str(data["id"]),
            initiative_id=str(data.get("initiativeId") or data.get("initiative_id") or ""),
            port=int(data["port"]),
            expires_at=expires,
            lan_url=str(data.get("lanUrl") or data.get("lan_url") or ""),
            status=str(data.get("status") or "active"),
        )

    async def allocate(
        self, initiative_id: str, *, ttl_sec: float = DEFAULT_TTL_SEC
    ) -> OrchAllocation:
        client = await self._client()
        r = await client.post(
            "/v1/ports/allocate",
            json={"initiativeId": initiative_id, "ttlMs": int(ttl_sec * 1000)},
        )
        if r.status_code == 429:
            raise OrchClientError("quota_exceeded", r.text, 429)
        if r.status_code >= 400:
            raise OrchClientError("allocate_failed", r.text, r.status_code)
        return self._parse(r.json())

    async def destroy(self, preview_id: str) -> OrchAllocation | None:
        client = await self._client()
        r = await client.post("/v1/ports/destroy", json={"id": preview_id})
        if r.status_code == 404:
            return None
        if r.status_code >= 400:
            raise OrchClientError("destroy_failed", r.text, r.status_code)
        data = r.json()
        return OrchAllocation(
            id=str(data["id"]),
            initiative_id="",
            port=int(data["port"]),
            expires_at=datetime.now(UTC),
            lan_url="",
            status=str(data.get("status") or "released"),
        )

    async def get(self, preview_id: str) -> OrchAllocation | None:
        client = await self._client()
        r = await client.get(f"/v1/ports/{preview_id}")
        if r.status_code == 404:
            return None
        if r.status_code >= 400:
            raise OrchClientError("get_failed", r.text, r.status_code)
        return self._parse(r.json())

    def free_count(self) -> int:
        return self._last_free if self._last_free is not None else -1


class OrchClient:
    """Facade used by Gateway preview.* executors."""

    def __init__(self, backend: OrchBackend) -> None:
        self._backend = backend

    async def allocate(
        self, initiative_id: str, *, ttl_sec: float = DEFAULT_TTL_SEC
    ) -> OrchAllocation:
        return await self._backend.allocate(initiative_id, ttl_sec=ttl_sec)

    async def destroy(self, preview_id: str) -> OrchAllocation | None:
        return await self._backend.destroy(preview_id)

    async def get(self, preview_id: str) -> OrchAllocation | None:
        return await self._backend.get(preview_id)

    def free_count(self) -> int:
        return self._backend.free_count()


def orch_client_from_settings(settings: Any) -> OrchClient:
    """Build HTTP orch client pointing at staging (D-09), not core localhost SoT."""
    base = str(getattr(settings, "orch_base_url", "") or "").strip()
    if not base:
        base = "http://192.168.33.213:9090"
    return OrchClient(HttpOrchBackend(base_url=base))
