from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Literal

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
    initiative_id: uuid.UUID | None = None
    order_value_minor: int | None = None
    acceptance_status: str | None = None
    acceptance_at: datetime | None = None
    rework_cost_minor: int | None = None
    margin_minor: int | None = None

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


# --- M2 Initiative domain (03-04) ---

InitiativeTypeLiteral = Literal[
    "OWNER_DIRECTED",
    "OWNER_SPONSORED_COMMERCIAL",
    "AUTONOMOUS_COMMERCIAL",
    "CLIENT_DELIVERY",
    "INTERNAL_CAPABILITY",
]
ClientSourceLiteral = Literal[
    "owner_provided",
    "trusted_referral",
    "inbound",
    "autonomous_pipeline",
]
CostKindLiteral = Literal["model", "worker", "infra", "tool"]
AcceptanceStatusLiteral = Literal["none", "pending", "accepted", "rejected"]


class InitiativeCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    initiative_type: InitiativeTypeLiteral
    client_source: ClientSourceLiteral | None = None
    parent_initiative_id: uuid.UUID | None = None
    pipeline_profile_id: uuid.UUID | None = None
    approved_budget_minor: int | None = Field(default=None, ge=0)


class InitiativeUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    status: str | None = Field(default=None, min_length=1, max_length=40)
    client_source: ClientSourceLiteral | None = None
    parent_initiative_id: uuid.UUID | None = None
    approved_budget_minor: int | None = Field(default=None, ge=0)

    model_config = {"extra": "forbid"}


class InitiativeStageOut(BaseModel):
    id: uuid.UUID
    stage_code: str
    sort_order: int
    enabled: bool

    model_config = {"from_attributes": True}


class LinkedProjectSummary(BaseModel):
    id: uuid.UUID
    name: str
    status: str
    order_value_minor: int | None = None
    acceptance_status: str | None = None
    rework_cost_minor: int | None = None
    margin_minor: int | None = None


class InitiativeOut(BaseModel):
    id: uuid.UUID
    name: str
    initiative_type: str
    client_source: str | None
    status: str
    parent_initiative_id: uuid.UUID | None
    pipeline_profile_id: uuid.UUID | None
    approved_budget_minor: int | None
    spent_minor: int
    linked_project_id: uuid.UUID | None = None
    linked_projects: list[LinkedProjectSummary] = Field(default_factory=list)
    stages: list[InitiativeStageOut] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


class PipelineProfileOut(BaseModel):
    id: uuid.UUID
    code: str
    name: str

    model_config = {"from_attributes": True}


class ProfileAssign(BaseModel):
    pipeline_profile_id: uuid.UUID


class StagePatch(BaseModel):
    enabled: bool

    model_config = {"extra": "forbid"}


class CostAttributionCreate(BaseModel):
    task_id: uuid.UUID
    kind: CostKindLiteral
    amount_minor: int = Field(ge=0)
    currency: str = Field(default="RUB", min_length=3, max_length=3)

    model_config = {"extra": "forbid"}


class CostAttributionOut(BaseModel):
    id: uuid.UUID
    initiative_id: uuid.UUID
    task_id: uuid.UUID
    project_id: uuid.UUID | None
    kind: str
    amount_minor: int
    currency: str
    created_at: datetime
    actor_id: str | None = None

    model_config = {"from_attributes": True}


class CommercialAiCostOut(BaseModel):
    currency: str
    total_minor: int
    by_kind: dict[str, int]
    by_initiative_type: dict[str, int]
    ratio: None = None


class LinkInitiativePatch(BaseModel):
    initiative_id: uuid.UUID | None = None

    model_config = {"extra": "forbid"}


class ProjectEconomicsPatch(BaseModel):
    order_value_minor: int | None = Field(default=None, ge=0)
    acceptance_status: AcceptanceStatusLiteral | None = None
    acceptance_at: datetime | None = None
    rework_cost_minor: int | None = Field(default=None, ge=0)

    model_config = {"extra": "forbid"}


class ProjectEconomicsOut(BaseModel):
    id: uuid.UUID
    name: str
    status: str
    initiative_id: uuid.UUID | None
    order_value_minor: int | None
    acceptance_status: str
    acceptance_at: datetime | None
    rework_cost_minor: int | None
    margin_minor: int | None
    created_at: datetime

