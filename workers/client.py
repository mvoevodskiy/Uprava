"""Core → Worker Controller thin HTTP client (D-01 / D-03).

Core never holds Podman/docker socket — only Bearer-authenticated JSON calls.
"""

from __future__ import annotations

from typing import Any

import httpx


class WcClientError(Exception):
    def __init__(self, code: str, message: str, status_code: int | None = None) -> None:
        self.code = code
        self.message = message
        self.status_code = status_code
        super().__init__(message)


class WcClient:
    """httpx client for WC /jobs /cancel /heartbeat /health."""

    def __init__(
        self,
        *,
        base_url: str,
        service_token: str,
        http: httpx.AsyncClient | None = None,
        timeout: float = 30.0,
    ) -> None:
        self._base_url = base_url.rstrip("/")
        self._token = service_token
        self._http = http
        self._timeout = timeout
        self._owns = http is None

    def _headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self._token}"}

    async def _client(self) -> httpx.AsyncClient:
        if self._http is not None:
            return self._http
        self._http = httpx.AsyncClient(base_url=self._base_url, timeout=self._timeout)
        return self._http

    async def aclose(self) -> None:
        if self._owns and self._http is not None:
            await self._http.aclose()
            self._http = None

    async def health_ready(self) -> dict[str, Any]:
        client = await self._client()
        r = await client.get("/health/ready", headers=self._headers())
        if r.status_code >= 400:
            raise WcClientError("health_failed", r.text, r.status_code)
        return r.json()

    async def create_job(
        self,
        *,
        profile: str = "coding_default",
        adapter: str = "stub",
        env: dict[str, str] | None = None,
        meta: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        client = await self._client()
        r = await client.post(
            "/jobs",
            headers=self._headers(),
            json={
                "profile": profile,
                "adapter": adapter,
                "env": env or {},
                "meta": meta or {},
            },
        )
        if r.status_code >= 400:
            raise WcClientError("create_failed", r.text, r.status_code)
        return r.json()

    async def get_job(self, job_id: str) -> dict[str, Any]:
        client = await self._client()
        r = await client.get(f"/jobs/{job_id}", headers=self._headers())
        if r.status_code >= 400:
            raise WcClientError("get_failed", r.text, r.status_code)
        return r.json()

    async def cancel(self, job_id: str) -> dict[str, Any]:
        client = await self._client()
        r = await client.post(f"/jobs/{job_id}/cancel", headers=self._headers())
        if r.status_code >= 400:
            raise WcClientError("cancel_failed", r.text, r.status_code)
        return r.json()

    async def heartbeat(self, job_id: str) -> dict[str, Any]:
        client = await self._client()
        r = await client.post(f"/jobs/{job_id}/heartbeat", headers=self._headers())
        if r.status_code >= 400:
            raise WcClientError("heartbeat_failed", r.text, r.status_code)
        return r.json()
