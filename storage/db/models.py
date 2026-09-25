from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


class Base(DeclarativeBase):
    pass


def _uuid() -> uuid.UUID:
    return uuid.uuid4()


class Agent(Base):
    __tablename__ = "agents"
    __table_args__ = {"schema": "core"}

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    name: Mapped[str] = mapped_column(String(200), nullable=False, unique=True)
    role: Mapped[str] = mapped_column(String(100), nullable=False, default="generic")
    status: Mapped[str] = mapped_column(String(40), nullable=False, default="active")
    active_version_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    metadata_json: Mapped[dict[str, Any]] = mapped_column(
        "metadata", JSONB, nullable=False, server_default=text("'{}'::jsonb")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )

    versions: Mapped[list[AgentVersion]] = relationship(back_populates="agent")
    credentials: Mapped[list[AgentCredential]] = relationship(back_populates="agent")


class AgentCredential(Base):
    """Agent Bearer token at rest — token_hash only (D-13); never plaintext."""

    __tablename__ = "agent_credentials"
    __table_args__ = (
        CheckConstraint(
            "status IN ('active','revoked')",
            name="ck_agent_credentials_status",
        ),
        UniqueConstraint("token_hash", name="uq_agent_credentials_token_hash"),
        Index("ix_core_agent_credentials_created_at", "created_at"),
        Index("ix_core_agent_credentials_agent_id", "agent_id"),
        {"schema": "core"},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    agent_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("core.agents.id"), nullable=False
    )
    token_hash: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(Text, nullable=False, default="active")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    agent: Mapped[Agent] = relationship(back_populates="credentials")


class GatewayIdempotency(Base):
    """Gateway write idempotency store (D-27..D-29); retention via Settings."""

    __tablename__ = "gateway_idempotency"
    __table_args__ = (
        CheckConstraint(
            "status IN ('in_progress','completed','failed')",
            name="ck_gateway_idempotency_status",
        ),
        UniqueConstraint("idempotency_key", name="uq_gateway_idempotency_key"),
        Index("ix_core_gateway_idempotency_created_at", "created_at"),
        {"schema": "core"},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    idempotency_key: Mapped[str] = mapped_column(Text, nullable=False)
    request_hash: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(Text, nullable=False)
    result: Mapped[dict[str, Any] | None] = mapped_column(JSONB, nullable=True)
    subject_type: Mapped[str | None] = mapped_column(Text, nullable=True)
    subject_id: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class AgentVersion(Base):
    __tablename__ = "agent_versions"
    __table_args__ = {"schema": "core"}

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    agent_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("core.agents.id"), nullable=False
    )
    version: Mapped[str] = mapped_column(String(64), nullable=False)
    status: Mapped[str] = mapped_column(String(40), nullable=False, default="draft")
    instruction_bundle: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, server_default=text("'{}'::jsonb")
    )
    runtime_type: Mapped[str] = mapped_column(String(64), nullable=False, default="none")
    checksum: Mapped[str | None] = mapped_column(String(128), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    agent: Mapped[Agent] = relationship(back_populates="versions")


class Project(Base):
    __tablename__ = "projects"
    __table_args__ = (
        CheckConstraint(
            "acceptance_status IN ('none','pending','accepted','rejected')",
            name="ck_projects_acceptance_status",
        ),
        {"schema": "core"},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    status: Mapped[str] = mapped_column(String(40), nullable=False, default="active")
    metadata_json: Mapped[dict[str, Any]] = mapped_column(
        "metadata", JSONB, nullable=False, server_default=text("'{}'::jsonb")
    )
    initiative_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("core.initiatives.id"), nullable=True
    )
    order_value_minor: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    acceptance_status: Mapped[str] = mapped_column(
        Text, nullable=False, server_default=text("'none'"), default="none"
    )
    acceptance_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    rework_cost_minor: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    # Phase 7 D-10 — order payment SoT alongside ledger (Alembic 0007)
    payment_status: Mapped[str] = mapped_column(
        Text,
        nullable=False,
        server_default=text("'unpaid'"),
        default="unpaid",
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )

    tasks: Mapped[list[Task]] = relationship(back_populates="project")
    initiative: Mapped[Initiative | None] = relationship(
        back_populates="projects", foreign_keys=[initiative_id]
    )


class Task(Base):
    __tablename__ = "tasks"
    __table_args__ = {"schema": "core"}

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    project_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("core.projects.id"), nullable=False
    )
    title: Mapped[str] = mapped_column(String(300), nullable=False)
    status: Mapped[str] = mapped_column(String(40), nullable=False, default="CREATED")
    assigned_agent_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("core.agents.id"), nullable=True
    )
    correlation_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), nullable=False, default=_uuid
    )
    metadata_json: Mapped[dict[str, Any]] = mapped_column(
        "metadata", JSONB, nullable=False, server_default=text("'{}'::jsonb")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )

    project: Mapped[Project] = relationship(back_populates="tasks")
    runs: Mapped[list[TaskRun]] = relationship(back_populates="task")


class TaskRun(Base):
    __tablename__ = "task_runs"
    __table_args__ = {"schema": "core"}

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    task_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("core.tasks.id"), nullable=False
    )
    attempt: Mapped[int] = mapped_column(nullable=False, default=1)
    status: Mapped[str] = mapped_column(String(40), nullable=False, default="CREATED")
    agent_version_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("core.agent_versions.id"), nullable=True
    )
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    correlation_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), nullable=False, default=_uuid
    )
    metadata_json: Mapped[dict[str, Any]] = mapped_column(
        "metadata", JSONB, nullable=False, server_default=text("'{}'::jsonb")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )

    task: Mapped[Task] = relationship(back_populates="runs")


class Artifact(Base):
    __tablename__ = "artifacts"
    __table_args__ = {"schema": "core"}

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    task_run_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("core.task_runs.id"), nullable=True
    )
    kind: Mapped[str] = mapped_column(String(64), nullable=False, default="blob")
    uri: Mapped[str] = mapped_column(Text, nullable=False)
    checksum: Mapped[str | None] = mapped_column(String(128), nullable=True)
    metadata_json: Mapped[dict[str, Any]] = mapped_column(
        "metadata", JSONB, nullable=False, server_default=text("'{}'::jsonb")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class OutboxEvent(Base):
    __tablename__ = "outbox"
    __table_args__ = (
        Index("ix_runtime_outbox_unpublished", "published_at", postgresql_where=text("published_at IS NULL")),
        {"schema": "runtime"},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    event_type: Mapped[str] = mapped_column(String(120), nullable=False)
    version: Mapped[int] = mapped_column(nullable=False, default=1)
    occurred_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    correlation_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    causation_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    actor_type: Mapped[str] = mapped_column(String(40), nullable=False, default="system")
    actor_id: Mapped[str | None] = mapped_column(String(120), nullable=True)
    payload: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, server_default=text("'{}'::jsonb")
    )
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class AuditEvent(Base):
    __tablename__ = "events"
    __table_args__ = {"schema": "audit"}

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    event_type: Mapped[str] = mapped_column(String(120), nullable=False)
    occurred_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    actor_type: Mapped[str] = mapped_column(String(40), nullable=False, default="system")
    actor_id: Mapped[str | None] = mapped_column(String(120), nullable=True)
    correlation_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    resource_type: Mapped[str | None] = mapped_column(String(64), nullable=True)
    resource_id: Mapped[str | None] = mapped_column(String(120), nullable=True)
    payload: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, server_default=text("'{}'::jsonb")
    )


class PolicyVersion(Base):
    __tablename__ = "policy_versions"
    __table_args__ = {"schema": "governance"}

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    version_label: Mapped[str] = mapped_column(Text, nullable=False)
    source: Mapped[str] = mapped_column(Text, nullable=False)
    checksum: Mapped[str | None] = mapped_column(Text, nullable=True)
    payload: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, server_default=text("'{}'::jsonb")
    )
    activated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    actor_id: Mapped[str | None] = mapped_column(Text, nullable=True)


class ApprovalMatrix(Base):
    __tablename__ = "approval_matrix"
    __table_args__ = (
        Index("ix_governance_approval_matrix_enabled", "enabled"),
        {"schema": "governance"},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    action_type: Mapped[str] = mapped_column(Text, nullable=False, unique=True)
    autonomous: Mapped[bool] = mapped_column(Boolean, nullable=False)
    approval_required: Mapped[bool] = mapped_column(Boolean, nullable=False)
    required_actor_type: Mapped[str | None] = mapped_column(Text, nullable=True)
    scope: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, server_default=text("'{}'::jsonb")
    )
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default=text("true"))
    policy_version_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("governance.policy_versions.id"), nullable=True
    )
    updated_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=True
    )


class ActionRequest(Base):
    __tablename__ = "action_requests"
    __table_args__ = {"schema": "governance"}

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    action_type: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(Text, nullable=False)
    actor_type: Mapped[str | None] = mapped_column(Text, nullable=True)
    actor_id: Mapped[str | None] = mapped_column(Text, nullable=True)
    resource: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, server_default=text("'{}'::jsonb")
    )
    constraints: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, server_default=text("'{}'::jsonb")
    )
    opa_decision: Mapped[dict[str, Any] | None] = mapped_column(JSONB, nullable=True)
    correlation_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    task_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("core.tasks.id"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class Approval(Base):
    __tablename__ = "approvals"
    __table_args__ = (
        Index("ix_core_approvals_status_expires_at", "status", "expires_at"),
        {"schema": "core"},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    action_request_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("governance.action_requests.id"), nullable=False
    )
    status: Mapped[str] = mapped_column(Text, nullable=False)
    required_actor_type: Mapped[str | None] = mapped_column(Text, nullable=True)
    required_actor_id: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    resolution: Mapped[dict[str, Any] | None] = mapped_column(JSONB, nullable=True)
    version: Mapped[int] = mapped_column(Integer, nullable=False, server_default=text("1"), default=1)


class PipelineProfile(Base):
    __tablename__ = "pipeline_profiles"
    __table_args__ = {"schema": "core"}

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    code: Mapped[str] = mapped_column(Text, nullable=False, unique=True)
    name: Mapped[str] = mapped_column(Text, nullable=False)
    config: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, server_default=text("'{}'::jsonb")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    initiatives: Mapped[list[Initiative]] = relationship(back_populates="pipeline_profile")


class Initiative(Base):
    __tablename__ = "initiatives"
    __table_args__ = (
        CheckConstraint(
            "initiative_type IN ("
            "'OWNER_DIRECTED','OWNER_SPONSORED_COMMERCIAL','AUTONOMOUS_COMMERCIAL',"
            "'CLIENT_DELIVERY','INTERNAL_CAPABILITY')",
            name="ck_initiatives_initiative_type",
        ),
        CheckConstraint(
            "client_source IS NULL OR client_source IN ("
            "'owner_provided','trusted_referral','inbound','autonomous_pipeline')",
            name="ck_initiatives_client_source",
        ),
        Index("ix_core_initiatives_initiative_type", "initiative_type"),
        {"schema": "core"},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    initiative_type: Mapped[str] = mapped_column(Text, nullable=False)
    pipeline_profile_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("core.pipeline_profiles.id"), nullable=True
    )
    client_source: Mapped[str | None] = mapped_column(Text, nullable=True)
    parent_initiative_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("core.initiatives.id"), nullable=True
    )
    status: Mapped[str] = mapped_column(Text, nullable=False, server_default=text("'active'"), default="active")
    approved_budget_minor: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    spent_minor: Mapped[int] = mapped_column(
        BigInteger, nullable=False, server_default=text("0"), default=0
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )

    pipeline_profile: Mapped[PipelineProfile | None] = relationship(back_populates="initiatives")
    parent: Mapped[Initiative | None] = relationship(
        remote_side="Initiative.id",
        foreign_keys=[parent_initiative_id],
        back_populates="children",
    )
    children: Mapped[list[Initiative]] = relationship(
        back_populates="parent", foreign_keys=[parent_initiative_id]
    )
    stages: Mapped[list[InitiativeStage]] = relationship(
        back_populates="initiative", cascade="all, delete-orphan"
    )
    cost_attributions: Mapped[list[CostAttribution]] = relationship(back_populates="initiative")
    projects: Mapped[list[Project]] = relationship(
        back_populates="initiative", foreign_keys="Project.initiative_id"
    )


class InitiativeStage(Base):
    __tablename__ = "initiative_stages"
    __table_args__ = (
        UniqueConstraint("initiative_id", "stage_code", name="uq_initiative_stages_initiative_stage"),
        {"schema": "core"},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    initiative_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("core.initiatives.id", ondelete="CASCADE"),
        nullable=False,
    )
    stage_code: Mapped[str] = mapped_column(Text, nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False)
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default=text("true"))

    initiative: Mapped[Initiative] = relationship(back_populates="stages")


class CostAttribution(Base):
    __tablename__ = "cost_attributions"
    __table_args__ = (
        CheckConstraint(
            "kind IN ('model','worker','infra','tool')",
            name="ck_cost_attributions_kind",
        ),
        CheckConstraint("amount_minor >= 0", name="ck_cost_attributions_amount_minor"),
        Index("ix_core_cost_attributions_initiative_id", "initiative_id"),
        {"schema": "core"},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    initiative_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("core.initiatives.id"), nullable=False
    )
    task_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("core.tasks.id"), nullable=False
    )
    project_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("core.projects.id"), nullable=True
    )
    kind: Mapped[str] = mapped_column(Text, nullable=False)
    amount_minor: Mapped[int] = mapped_column(BigInteger, nullable=False)
    currency: Mapped[str] = mapped_column(Text, nullable=False, server_default=text("'RUB'"), default="RUB")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    actor_id: Mapped[str | None] = mapped_column(Text, nullable=True)

    initiative: Mapped[Initiative] = relationship(back_populates="cost_attributions")


class Job(Base):
    """Coding/browser job SoT on Core (D-12/D-13); WC holds runtime lease only."""

    __tablename__ = "jobs"
    __table_args__ = (
        CheckConstraint(
            "status IN ("
            "'QUEUED','RUNNING','SUCCEEDED','FAILED','CANCELLED','ORPHANED')",
            name="ck_jobs_status",
        ),
        CheckConstraint(
            "adapter IN ('stub','openhands','browser')",
            name="ck_jobs_adapter",
        ),
        Index("ix_core_jobs_task_id", "task_id"),
        Index("ix_core_jobs_task_run_id", "task_run_id"),
        Index("ix_core_jobs_status", "status"),
        Index("ix_core_jobs_created_at", "created_at"),
        {"schema": "core"},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    task_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("core.tasks.id"), nullable=False
    )
    task_run_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("core.task_runs.id"), nullable=True
    )
    status: Mapped[str] = mapped_column(Text, nullable=False, default="QUEUED")
    profile: Mapped[str] = mapped_column(Text, nullable=False)
    adapter: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )
    terminal_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    meta: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, server_default=text("'{}'::jsonb")
    )

    lease: Mapped[JobLease | None] = relationship(back_populates="job", uselist=False)
    previews: Mapped[list[Preview]] = relationship(back_populates="job")
    secret_references: Mapped[list[SecretReference]] = relationship(back_populates="job")


class JobLease(Base):
    """Runtime lease owned by a worker; heartbeat for orphan detection (D-37)."""

    __tablename__ = "job_leases"
    __table_args__ = (
        UniqueConstraint("job_id", name="uq_job_leases_job_id"),
        Index("ix_core_job_leases_heartbeat_at", "heartbeat_at"),
        {"schema": "core"},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    job_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("core.jobs.id", ondelete="CASCADE"),
        nullable=False,
    )
    heartbeat_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    owner_worker_id: Mapped[str] = mapped_column(Text, nullable=False)

    job: Mapped[Job] = relationship(back_populates="lease")


class Preview(Base):
    """Staging preview allocation (port pool / TTL / quota — D-16/D-18)."""

    __tablename__ = "previews"
    __table_args__ = (
        CheckConstraint(
            "status IN ('allocating','active','expired','released','failed')",
            name="ck_previews_status",
        ),
        Index("ix_core_previews_initiative_id", "initiative_id"),
        Index("ix_core_previews_expires_at", "expires_at"),
        Index("ix_core_previews_job_id", "job_id"),
        {"schema": "core"},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    initiative_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("core.initiatives.id"), nullable=False
    )
    job_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("core.jobs.id"), nullable=True
    )
    port: Mapped[int] = mapped_column(Integer, nullable=False)
    lan_url: Mapped[str] = mapped_column(Text, nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    status: Mapped[str] = mapped_column(Text, nullable=False, default="allocating")

    job: Mapped[Job | None] = relationship(back_populates="previews")


class SecretReference(Base):
    """Mint-receipt metadata only — no PAT plaintext/ciphertext in DB (D-19/D-20)."""

    __tablename__ = "secret_references"
    __table_args__ = (
        CheckConstraint(
            "provider IN ('gitlab_ce')",
            name="ck_secret_references_provider",
        ),
        Index("ix_core_secret_references_job_id", "job_id"),
        Index("ix_core_secret_references_expires_at", "expires_at"),
        {"schema": "core"},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    provider: Mapped[str] = mapped_column(Text, nullable=False, default="gitlab_ce")
    uri: Mapped[str] = mapped_column(Text, nullable=False)
    scope: Mapped[str] = mapped_column(Text, nullable=False)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    job_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("core.jobs.id"), nullable=True
    )
    meta: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, server_default=text("'{}'::jsonb")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    job: Mapped[Job | None] = relationship(back_populates="secret_references")


class ChannelPeer(Base):
    """Allowlisted messenger peer (CHAT-01 / D-17)."""

    __tablename__ = "channel_peers"
    __table_args__ = (
        CheckConstraint(
            "channel IN ('telegram', 'vk')",
            name="ck_channel_peers_channel",
        ),
        UniqueConstraint(
            "channel",
            "peer_id",
            name="uq_channel_peers_channel_peer_id",
        ),
        Index("ix_core_channel_peers_channel", "channel"),
        {"schema": "core"},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    channel: Mapped[str] = mapped_column(Text, nullable=False)
    peer_id: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class ChannelDialogSession(Base):
    """Shop wizard / dialog step state in Postgres (D-08)."""

    __tablename__ = "channel_dialog_sessions"
    __table_args__ = (
        CheckConstraint(
            "channel IN ('telegram', 'vk')",
            name="ck_channel_dialog_sessions_channel",
        ),
        Index("ix_core_channel_dialog_sessions_peer", "channel", "peer_id"),
        Index("ix_core_channel_dialog_sessions_expires_at", "expires_at"),
        {"schema": "core"},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    channel: Mapped[str] = mapped_column(Text, nullable=False)
    peer_id: Mapped[str] = mapped_column(Text, nullable=False)
    step: Mapped[str] = mapped_column(Text, nullable=False)
    draft: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, server_default=text("'{}'::jsonb")
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class ChannelCallbackToken(Base):
    """Opaque approval callback mint — hash + HMAC, never raw approval UUID alone (D-09)."""

    __tablename__ = "channel_callback_tokens"
    __table_args__ = (
        CheckConstraint(
            "action IN ('approve', 'reject')",
            name="ck_channel_callback_tokens_action",
        ),
        UniqueConstraint("token_hash", name="uq_channel_callback_tokens_token_hash"),
        Index("ix_core_channel_callback_tokens_approval_id", "approval_id"),
        Index("ix_core_channel_callback_tokens_exp", "exp"),
        {"schema": "core"},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    token_hash: Mapped[str] = mapped_column(Text, nullable=False)
    approval_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("core.approvals.id"), nullable=False
    )
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    action: Mapped[str] = mapped_column(Text, nullable=False)
    exp: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    hmac_digest: Mapped[str] = mapped_column(Text, nullable=False)
    consumed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class ChannelSettings(Base):
    """Singleton-ish channel config: brief schedule + secret URI refs (not plaintext)."""

    __tablename__ = "channel_settings"
    __table_args__ = (
        UniqueConstraint("key", name="uq_channel_settings_key"),
        {"schema": "core"},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    key: Mapped[str] = mapped_column(Text, nullable=False, default="default")
    brief_schedule: Mapped[dict[str, Any]] = mapped_column(
        JSONB,
        nullable=False,
        server_default=text(
            "'{\"timezone\": \"Europe/Moscow\", \"slots\": [\"09:00\", \"18:00\"]}'::jsonb"
        ),
    )
    secret_uri_telegram: Mapped[str] = mapped_column(
        Text,
        nullable=False,
        server_default=text("'secret_store://telegram/prod/bot_token'"),
        default="secret_store://telegram/prod/bot_token",
    )
    secret_uri_vk: Mapped[str] = mapped_column(
        Text,
        nullable=False,
        server_default=text("'secret_store://vk/prod/bot_token'"),
        default="secret_store://vk/prod/bot_token",
    )


class CeoChatMessage(Base):
    """CEO chat history linked to optional task_run (D-15)."""

    __tablename__ = "ceo_chat_messages"
    __table_args__ = (
        CheckConstraint(
            "role IN ('owner', 'agent')",
            name="ck_ceo_chat_messages_role",
        ),
        Index("ix_core_ceo_chat_messages_task_run_id", "task_run_id"),
        Index("ix_core_ceo_chat_messages_created_at", "created_at"),
        {"schema": "core"},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    role: Mapped[str] = mapped_column(Text, nullable=False)
    body: Mapped[str] = mapped_column(Text, nullable=False)
    task_run_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("core.task_runs.id"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
