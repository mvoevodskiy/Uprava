#!/usr/bin/env python3
"""Seed stub coding job + preview + pending Approval for Owner UI UAT (no secrets printed)."""

from __future__ import annotations

import asyncio
import os
import sys
import uuid
from datetime import UTC, datetime, timedelta

import httpx


async def main() -> int:
    # Avoid importing domain.approvals (pulls policies seed path quirks in installed pkg).
    from storage.db.models import (
        ActionRequest,
        Approval,
        Initiative,
        Job,
        Project,
        Task,
    )
    from storage.db.session import get_session_factory

    token = os.environ.get("OWNER_API_TOKEN") or ""
    if not token:
        print("OWNER_API_TOKEN missing", file=sys.stderr)
        return 1

    factory = get_session_factory()
    suffix = uuid.uuid4().hex[:8]

    async with factory() as session:
        init = Initiative(
            name=f"demo-coding-{suffix}",
            initiative_type="OWNER_DIRECTED",
            status="active",
        )
        session.add(init)
        await session.flush()

        project = Project(name=f"demo-coding-proj-{suffix}", initiative_id=init.id)
        session.add(project)
        await session.flush()

        task = Task(
            project_id=project.id,
            title=f"Демо coding job {suffix}",
            status="CREATED",
        )
        session.add(task)
        await session.commit()
        task_id = str(task.id)
        initiative_id = str(init.id)

    headers = {
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
    }

    async with httpx.AsyncClient(base_url="http://127.0.0.1:8000", timeout=60.0) as client:
        exec_resp = await client.post(
            "/v1/gateway/execute",
            headers=headers,
            json={
                "tool_id": "coding.execute",
                "idempotency_key": f"demo-coding-exec-{suffix}",
                "payload": {
                    "task_id": task_id,
                    "adapter": "stub",
                    "profile": "coding_default",
                },
            },
        )
        print("coding.execute", exec_resp.status_code, exec_resp.text[:800])
        exec_body = exec_resp.json()
        if exec_body.get("status") != "ok":
            return 2
        job_id = exec_body["result"]["job_id"]

        prev_resp = await client.post(
            "/v1/gateway/execute",
            headers=headers,
            json={
                "tool_id": "preview.create",
                "idempotency_key": f"demo-preview-{suffix}",
                "payload": {
                    "initiative_id": initiative_id,
                    "job_id": job_id,
                    "ttl_sec": 3600,
                },
            },
        )
        print("preview.create", prev_resp.status_code, prev_resp.text[:800])
        prev_body = prev_resp.json()
        if prev_body.get("status") != "ok":
            return 3
        lan_url = prev_body["result"].get("lan_url")
        preview_id = prev_body["result"].get("id")

    async with factory() as session:
        job = await session.get(Job, uuid.UUID(job_id))
        assert job is not None
        ar = ActionRequest(
            action_type="coding.merge.execute",
            status="PENDING_APPROVAL",
            actor_type="owner",
            actor_id="owner",
            resource={"job_id": job_id, "demo": True},
            constraints={"stage": "ACCEPTANCE"},
            task_id=uuid.UUID(task_id),
            correlation_id=uuid.uuid4(),
        )
        session.add(ar)
        await session.flush()
        approval = Approval(
            action_request_id=ar.id,
            status="PENDING",
            required_actor_type="owner",
            expires_at=datetime.now(UTC) + timedelta(hours=24),
        )
        session.add(approval)
        await session.flush()
        meta = dict(job.meta or {})
        meta["approval_id"] = str(approval.id)
        meta["preview_id"] = str(preview_id)
        job.meta = meta
        await session.commit()
        approval_id = str(approval.id)

    print("DEMO_OK")
    print(f"job_id={job_id}")
    print(f"preview_id={preview_id}")
    print(f"lan_url={lan_url}")
    print(f"approval_id={approval_id}")
    print("Open http://192.168.33.210:8000/ui/coding.html → Обновить → клик по заданию")
    return 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
