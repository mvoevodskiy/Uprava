"""GitLab CE trusted adapter — health + ephemeral tokens + MR ensure (CODE-05).

Bot PAT (``uprava-bot``) is used only on Core for mint / MR / revoke.
Ephemeral Project Access Tokens are injected into job env — never the bot PAT
(D-20 / D-21 / D-42). Merge execute lands in plan 05-12.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

import httpx

DEFAULT_GITLAB_BASE_URL = "http://192.168.33.215"


class GitLabCeError(Exception):
    """GitLab API error with optional HTTP status."""

    def __init__(self, message: str, *, status_code: int | None = None) -> None:
        super().__init__(message)
        self.status_code = status_code


@dataclass(frozen=True, slots=True)
class ProjectAccessToken:
    id: int
    name: str
    token: str
    scopes: list[str] = field(default_factory=list)
    expires_at: str | None = None
    access_level: int = 30


@dataclass(frozen=True, slots=True)
class MergeRequestInfo:
    iid: int
    title: str
    web_url: str
    source_branch: str
    target_branch: str
    state: str
    has_conflicts: bool | None = None
    merge_status: str | None = None


class GitLabCeClient:
    """httpx client for LAN GitLab CE Omnibus.

    Pass ``bot_token`` (uprava-bot PAT from secrets) for mint/MR trusted paths.
    Health/version do not require a token.
    """

    def __init__(
        self,
        base_url: str | None = None,
        *,
        bot_token: str | None = None,
        timeout: float = 10.0,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        self.base_url = (base_url or DEFAULT_GITLAB_BASE_URL).rstrip("/")
        self.bot_token = (bot_token or "").strip() or None
        self._timeout = timeout
        self._client = client

    @classmethod
    def from_settings(cls, settings: Any, **kwargs: Any) -> GitLabCeClient:
        """Build from Settings; bot token from ``gitlab_bot_token`` (Core only)."""
        url = getattr(settings, "gitlab_base_url", None) or DEFAULT_GITLAB_BASE_URL
        token = kwargs.pop("bot_token", None)
        if token is None:
            token = getattr(settings, "gitlab_bot_token", None) or None
        return cls(base_url=str(url), bot_token=token, **kwargs)

    async def _request(
        self,
        method: str,
        path: str,
        *,
        token: str | None = None,
        json_body: dict[str, Any] | None = None,
        params: dict[str, Any] | None = None,
    ) -> httpx.Response:
        url = f"{self.base_url}{path}"
        headers: dict[str, str] = {}
        auth = token if token is not None else self.bot_token
        if auth:
            headers["PRIVATE-TOKEN"] = auth
        if json_body is not None:
            headers["Content-Type"] = "application/json"

        kwargs: dict[str, Any] = {
            "method": method,
            "url": url,
            "headers": headers,
            "timeout": self._timeout,
        }
        if json_body is not None:
            kwargs["json"] = json_body
        if params is not None:
            kwargs["params"] = params

        if self._client is not None:
            return await self._client.request(**kwargs)
        async with httpx.AsyncClient(timeout=self._timeout) as client:
            return await client.request(**kwargs)

    async def health(self) -> dict[str, Any]:
        """Probe Omnibus readiness without a bot token.

        ``/-/health`` is localhost-only by default (GitLab monitoring whitelist).
        From LAN we accept ``/`` with HTTP 200/302 as healthy (OWNER-PREP LAN HTTP).
        """
        response = await self._request("GET", "/-/health")
        if response.status_code == 200:
            body = (response.text or "").strip()
            return {
                "ok": True,
                "status_code": response.status_code,
                "body": body,
                "base_url": self.base_url,
                "probe": "/-/health",
            }
        root = await self._request("GET", "/")
        ok = root.status_code in {200, 302}
        return {
            "ok": ok,
            "status_code": root.status_code,
            "body": (root.text or "").strip()[:200],
            "base_url": self.base_url,
            "probe": "/",
            "health_endpoint_status": response.status_code,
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
            payload["raw"] = (response.text or "")[:200]
        return payload

    def _require_bot(self) -> str:
        if not self.bot_token:
            raise GitLabCeError(
                "gitlab bot token missing on Core — set gitlab_bot_token / GITLAB_BOT_TOKEN",
                status_code=None,
            )
        return self.bot_token

    async def create_project_access_token(
        self,
        *,
        project_id: int | str,
        name: str,
        scopes: list[str],
        expires_at: str,
        access_level: int = 30,
    ) -> ProjectAccessToken:
        """Mint ephemeral Project Access Token using bot PAT (Core only).

        Docs: POST /api/v4/projects/:id/access_tokens
        """
        self._require_bot()
        response = await self._request(
            "POST",
            f"/api/v4/projects/{project_id}/access_tokens",
            json_body={
                "name": name,
                "scopes": scopes,
                "expires_at": expires_at,
                "access_level": access_level,
            },
        )
        if not response.is_success:
            raise GitLabCeError(
                f"create_project_access_token failed: {response.status_code} "
                f"{(response.text or '')[:300]}",
                status_code=response.status_code,
            )
        data = response.json()
        return ProjectAccessToken(
            id=int(data["id"]),
            name=str(data.get("name") or name),
            token=str(data["token"]),
            scopes=list(data.get("scopes") or scopes),
            expires_at=data.get("expires_at") or expires_at,
            access_level=int(data.get("access_level") or access_level),
        )

    # Alias used in plan must_haves
    async def mint_project_token(
        self,
        *,
        project_id: int | str,
        name: str,
        scopes: list[str] | None = None,
        expires_at: str,
        access_level: int = 30,
    ) -> ProjectAccessToken:
        return await self.create_project_access_token(
            project_id=project_id,
            name=name,
            scopes=scopes or ["write_repository", "api"],
            expires_at=expires_at,
            access_level=access_level,
        )

    async def revoke_token(self, *, project_id: int | str, token_id: int) -> None:
        """Revoke Project Access Token (bot PAT). DELETE …/access_tokens/:token_id."""
        self._require_bot()
        response = await self._request(
            "DELETE",
            f"/api/v4/projects/{project_id}/access_tokens/{token_id}",
        )
        if response.status_code not in {204, 200}:
            raise GitLabCeError(
                f"revoke_token failed: {response.status_code} "
                f"{(response.text or '')[:300]}",
                status_code=response.status_code,
            )

    async def probe_token(self, token: str) -> bool:
        """Validate a token via GET /api/v4/user — raises GitLabCeError on 401."""
        response = await self._request("GET", "/api/v4/user", token=token)
        if response.status_code == 401:
            raise GitLabCeError("token unauthorized", status_code=401)
        if not response.is_success:
            raise GitLabCeError(
                f"probe_token failed: {response.status_code}",
                status_code=response.status_code,
            )
        return True

    async def find_open_mr(
        self,
        *,
        project_id: int | str,
        source_branch: str,
        target_branch: str,
    ) -> MergeRequestInfo | None:
        """Find opened MR for source/target branch pair (bot PAT)."""
        self._require_bot()
        response = await self._request(
            "GET",
            f"/api/v4/projects/{project_id}/merge_requests",
            params={
                "state": "opened",
                "source_branch": source_branch,
                "target_branch": target_branch,
                "per_page": 5,
            },
        )
        if not response.is_success:
            raise GitLabCeError(
                f"find_open_mr failed: {response.status_code} "
                f"{(response.text or '')[:300]}",
                status_code=response.status_code,
            )
        data = response.json()
        if not isinstance(data, list) or not data:
            return None
        return self._map_mr(data[0])

    async def ensure_merge_request(
        self,
        *,
        project_id: int | str,
        source_branch: str,
        target_branch: str,
        title: str,
        description: str = "",
    ) -> MergeRequestInfo:
        """Idempotent MR ensure — find open or create; race-safe retry (donor GitLabHost)."""
        existing = await self.find_open_mr(
            project_id=project_id,
            source_branch=source_branch,
            target_branch=target_branch,
        )
        if existing is not None:
            return existing
        try:
            response = await self._request(
                "POST",
                f"/api/v4/projects/{project_id}/merge_requests",
                json_body={
                    "source_branch": source_branch,
                    "target_branch": target_branch,
                    "title": title,
                    "description": description or "",
                    "remove_source_branch": False,
                },
            )
            if not response.is_success:
                raise GitLabCeError(
                    f"ensure_merge_request create failed: {response.status_code} "
                    f"{(response.text or '')[:300]}",
                    status_code=response.status_code,
                )
            return self._map_mr(response.json())
        except GitLabCeError:
            again = await self.find_open_mr(
                project_id=project_id,
                source_branch=source_branch,
                target_branch=target_branch,
            )
            if again is not None:
                return again
            raise

    async def merge(
        self,
        *,
        project_id: int | str,
        mr_iid: int,
        merge_commit_message: str | None = None,
    ) -> MergeRequestInfo:
        """Accept/merge an MR via bot PAT (trusted Core path — coding.merge.execute).

        Docs: PUT /api/v4/projects/:id/merge_requests/:merge_request_iid/merge
        """
        self._require_bot()
        body: dict[str, Any] = {}
        if merge_commit_message:
            body["merge_commit_message"] = merge_commit_message
        response = await self._request(
            "PUT",
            f"/api/v4/projects/{project_id}/merge_requests/{mr_iid}/merge",
            json_body=body or None,
        )
        if not response.is_success:
            raise GitLabCeError(
                f"merge failed: {response.status_code} {(response.text or '')[:300]}",
                status_code=response.status_code,
            )
        return self._map_mr(response.json())

    def _map_mr(self, mr: dict[str, Any]) -> MergeRequestInfo:
        has_conflicts = mr.get("has_conflicts")
        if not isinstance(has_conflicts, bool):
            has_conflicts = None
        return MergeRequestInfo(
            iid=int(mr["iid"]),
            title=str(mr.get("title") or ""),
            web_url=str(mr.get("web_url") or ""),
            source_branch=str(mr.get("source_branch") or ""),
            target_branch=str(mr.get("target_branch") or ""),
            state=str(mr.get("state") or ""),
            has_conflicts=has_conflicts,
            merge_status=(
                str(mr["detailed_merge_status"])
                if mr.get("detailed_merge_status")
                else (str(mr["merge_status"]) if mr.get("merge_status") else None)
            ),
        )
