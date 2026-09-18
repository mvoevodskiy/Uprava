from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from pydantic import BaseModel, Field

from domain.tasks.state_machine import TaskStatus


class AgentCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    role: str = Field(default="generic", max_length=100)


class AgentOut(BaseModel):
    id: uuid.UUID
    name: str
    role: str
    status: str
    active_version_id: uuid.UUID | None
    created_at: datetime

    model_config = {"from_attributes": True}


class AgentVersionCreate(BaseModel):
    version: str = Field(min_length=1, max_length=64)
    instruction_bundle: dict[str, Any] = Field(default_factory=dict)


class AgentVersionOut(BaseModel):
    id: uuid.UUID
    agent_id: uuid.UUID
    version: str
    status: str
    runtime_type: str
    created_at: datetime

    model_config = {"from_attributes": True}


class ProjectCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)


class ProjectOut(BaseModel):
    id: uuid.UUID
    name: str
    status: str
    created_at: datetime

    model_config = {"from_attributes": True}


class TaskCreate(BaseModel):
    project_id: uuid.UUID
    title: str = Field(min_length=1, max_length=300)
    assigned_agent_id: uuid.UUID | None = None


class TaskOut(BaseModel):
    id: uuid.UUID
    project_id: uuid.UUID
    title: str
    status: str
    assigned_agent_id: uuid.UUID | None
    correlation_id: uuid.UUID
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class TransitionIn(BaseModel):
    target: TaskStatus


class TaskRunCreate(BaseModel):
    agent_version_id: uuid.UUID | None = None


class TaskRunTransitionIn(BaseModel):
    target: TaskStatus
    error_message: str | None = None


class TaskRunOut(BaseModel):
    id: uuid.UUID
    task_id: uuid.UUID
    attempt: int
    status: str
    agent_version_id: uuid.UUID | None
    error_message: str | None
    correlation_id: uuid.UUID
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class ArtifactCreate(BaseModel):
    task_run_id: uuid.UUID | None = None
    kind: str = "blob"
    uri: str
    checksum: str | None = None


class ArtifactOut(BaseModel):
    id: uuid.UUID
    task_run_id: uuid.UUID | None
    kind: str
    uri: str
    checksum: str | None
    created_at: datetime

    model_config = {"from_attributes": True}


class VersionOut(BaseModel):
    service: str
    release_id: str
    git_sha: str
    build_time: str
    schema_version: str


# --- M1 governance / PEP (02-06) ---


class ActionRequestIn(BaseModel):
    action_type: str = Field(min_length=1, max_length=200)
    resource: dict[str, Any] = Field(default_factory=dict)
    task_id: uuid.UUID | None = None
    environment: str = Field(default="dev", min_length=1, max_length=64)


class ActionRequestOut(BaseModel):
    decision: str  # allow | approval_required | deny
    approval_id: uuid.UUID | None = None
    constraints: dict[str, Any] = Field(default_factory=dict)
    code: str | None = None
    message: str | None = None


class ApprovalOut(BaseModel):
    id: uuid.UUID
    action_request_id: uuid.UUID
    action_type: str
    resource: dict[str, Any]
    constraints: dict[str, Any]
    status: str
    required_actor_type: str | None
    required_actor_id: str | None
    expires_at: datetime
    version: int
    resolution: dict[str, Any] | None = None
    created_at: datetime


class ApproveIn(BaseModel):
    version: int = Field(ge=1)


class RejectIn(BaseModel):
    version: int = Field(ge=1)
    reason: str = Field(min_length=1, max_length=2000)


class PromoteScopeIn(BaseModel):
    action_type: str = Field(min_length=1, max_length=200)
    scope: dict[str, Any]


class MatrixRowOut(BaseModel):
    action_type: str
    autonomous: bool
    approval_required: bool
    required_actor_type: str | None
    scope: dict[str, Any]
    enabled: bool

    model_config = {"from_attributes": True}
