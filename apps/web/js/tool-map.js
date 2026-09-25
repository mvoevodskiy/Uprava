/**
 * UI operation → Gateway tool_id map (D-10). English ids only.
 */
(function (global) {
  "use strict";

  global.UpravaToolMap = {
    INITIATIVE_LIST: "initiative.list",
    INITIATIVE_GET: "initiative.get",
    INITIATIVE_CREATE: "initiative.create",
    INITIATIVE_PROFILE_ASSIGN: "initiative.profile.assign",
    INITIATIVE_STAGE_TOGGLE: "initiative.stage.toggle",
    COST_LIST: "cost.list",
    COST_CREATE: "cost.create",
    PROJECT_LIST: "project.list",
    PROJECT_LINK: "project.link_initiative",
    PROJECT_ECONOMICS: "project.economics.update",
    TASK_LIST: "task.list",
    PIPELINE_PROFILE_LIST: "pipeline_profile.list",
    APPROVAL_LIST: "approval.list",
    APPROVAL_GET: "approval.get",
    APPROVAL_APPROVE: "approval.approve",
    APPROVAL_REJECT: "approval.reject",
    POLICY_LIST: "policy.list",
    POLICY_ALWAYS_ALLOW: "policy.always_allow",
    POLICY_REVOKE: "policy.revoke",
    AGENT_LIST: "agent.list",
    AGENT_CREDENTIAL_LIST: "agent.credential.list",
    AGENT_CREDENTIAL_ISSUE: "agent.credential.issue",
    AGENT_CREDENTIAL_REVOKE: "agent.credential.revoke",
    CODING_JOB_LIST: "coding.job.list",
    CODING_JOB_GET: "coding.job.get",
    PREVIEW_GET: "preview.get",
    PREVIEW_DESTROY: "preview.destroy",
    CHANNEL_STATUS_GET: "channel.status.get",
    CHANNEL_ALLOWLIST_LIST: "channel.allowlist.list",
    CHANNEL_ALLOWLIST_BIND_LINK: "channel.allowlist.bind_link",
    CHANNEL_ALLOWLIST_REVOKE: "channel.allowlist.revoke",
    SETTINGS_BRIEF_GET: "settings.brief.get",
    SETTINGS_BRIEF_UPDATE: "settings.brief.update",
    // Finance (D-19/D-26) — Ratio SoT is server aggregate; no client Ratio math.
    ECONOMICS_COMMERCIAL_AI_COST_GET: "economics.commercial_ai_cost.get",
    // UI-SPEC alias name → same Gateway tool id (Q2 / no parallel aggregate SoT)
    ECONOMICS_COMMERCIAL_AGGREGATE: "economics.commercial_ai_cost.get",
    SETTINGS_COMMERCIAL_AI_COST_RATIO_THRESHOLD_GET:
      "settings.commercial_ai_cost_ratio_threshold.get",
    SETTINGS_COMMERCIAL_AI_COST_RATIO_THRESHOLD_UPDATE:
      "settings.commercial_ai_cost_ratio_threshold.update",
    // Finance proposals (D-22/D-26) — scale|pivot|close via Gateway
    PROPOSAL_LIST: "proposal.list",
    PROPOSAL_GET: "proposal.get",
    PROPOSAL_CREATE: "proposal.create",
    PROPOSAL_APPLY: "proposal.apply",
    PROPOSAL_EXECUTE: "proposal.execute",
    CEO_CHAT_ENSURE_SESSION: "ceo_chat.ensure_session",
    CEO_CHAT_MESSAGE_LIST: "ceo_chat.message.list",
    RUNTIME_START: "runtime.start",
    RUNTIME_RESUME: "runtime.resume",
  };
})(window);
