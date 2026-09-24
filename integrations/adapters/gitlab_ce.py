"""GitLab CE trusted adapter — health/version skeleton (CODE-05 / 05-04).

Full Project Access Token mint + MR ensure land in plan 05-10.
Health checks do not require a bot PAT (D-20/D-42).
"""

from __future__ import annotations

from typing import Any

import httpx

DEFAULT_GITLAB_BASE_URL = "http://192.168.33.215"


class GitLabCeClient:
    """Minimal httpx client for LAN GitLab CE Omnibus.

    Token/MR APIs are intentionally absent here — mint in 05-10 with
    ``uprava-bot`` credentials from secrets only (never job env).
    """

    def __init__(
        self,
        base_url: str | None = None,
        *,
        timeout: float = 10.0,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        self.base_url = (base_url or DEFAULT_GITLAB_BASE_URL).rstrip("/")
        self._timeout = timeout
        self._client = client

    @classmethod
    def from_settings(cls, settings: Any, **kwargs: Any) -> GitLabCeClient:
        """Build from Settings; default LAN EXTERNAL_URL if unset."""
        url = getattr(settings, "gitlab_base_url", None) or DEFAULT_GITLAB_BASE_URL
        return cls(base_url=str(url), **kwargs)

    async def _request(self, method: str, path: str) -> httpx.Response:
        url = f"{self.base_url}{path}"
        if self._client is not None:
            return await self._client.request(method, url, timeout=self._timeout)
        async with httpx.AsyncClient(timeout=self._timeout) as client:
            return await client.request(method, url)

    async def health(self) -> dict[str, Any]:
        """Probe Omnibus readiness. No auth required for ``/-/health``."""
        response = await self._request("GET", "/-/health")
        ok = response.status_code == 200
        body = (response.text or "").strip()
        return {
            "ok": ok,
            "status_code": response.status_code,
            "body": body,
            "base_url": self.base_url,
        }

    async def version(self) -> dict[str, Any]:
        """Return GitLab version metadata when publicly readable; else status only."""
        response = await self._request("GET", "/api/v4/version")
        payload: dict[str, Any] = {
            "ok": response.is_success,
            "status_code": response.status_code,
            "base_url": self.base_url,
        }
        if response.is_success:
            try:
                payload["version"] = response.json()
            except ValueError:
                payload["raw"] = (response.text or "")[:500]
        else:
            # Unauthenticated version may 401 on locked-down instances — still useful signal.
            payload["raw"] = (response.text or "")[:200]
        return payload
