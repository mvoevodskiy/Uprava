-- Model providers & subscriptions, forges (decisions 2026-12-12).
SET search_path TO uprava, public;

-- ── Model providers: several instances of the same type may coexist ──
-- Only references to the secret store live here (secret_ref); key values never touch the DB, API or audit.
CREATE TABLE model_providers (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug                     text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,47}$'),
  name                     text NOT NULL,
  provider_type            text NOT NULL CHECK (provider_type IN ('grok_build','cursor_agent','codex','claude','qwen','openai_compatible')),
  auth_mode                text NOT NULL CHECK (auth_mode IN ('subscription','api_key','cli_profile')),
  base_url                 text,
  model_name               text,
  secret_ref               text,                       -- e.g. vault://grok/main — a reference, never the value
  extra_params             jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(extra_params) = 'object'),
  enabled                  boolean NOT NULL DEFAULT true,
  priority                 integer NOT NULL DEFAULT 100,
  company_id               uuid REFERENCES companies(id),  -- NULL = holding-wide
  rate_limit_per_min       integer CHECK (rate_limit_per_min IS NULL OR rate_limit_per_min > 0),
  monthly_cost_limit_minor bigint CHECK (monthly_cost_limit_minor IS NULL OR monthly_cost_limit_minor >= 0),
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT model_providers_base_url_required CHECK (provider_type <> 'openai_compatible' OR base_url IS NOT NULL),
  CONSTRAINT model_providers_api_key_ref CHECK (auth_mode <> 'api_key' OR secret_ref IS NOT NULL)
);
CREATE TRIGGER model_providers_touch BEFORE UPDATE ON model_providers FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE INDEX model_providers_company_idx ON model_providers(company_id, enabled, priority);

-- Agent ↔ provider bindings: an agent may use several providers (primary + fallbacks by priority).
CREATE TABLE agent_provider_bindings (
  agent_id     uuid NOT NULL REFERENCES agents(id),
  provider_id  uuid NOT NULL REFERENCES model_providers(id),
  priority     integer NOT NULL DEFAULT 100,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agent_id, provider_id)
);

-- ── Forges: GitFlic cloud / self-hosted, GitLab self-hosted, GitHub (+ base URL for self-hosted) ──
-- New enum values; legacy 'gitflic' (= cloud) and 'gitlab' (= self-hosted, base URL optional) stay valid.
ALTER TYPE repo_hosting ADD VALUE IF NOT EXISTS 'gitflic_cloud';
ALTER TYPE repo_hosting ADD VALUE IF NOT EXISTS 'gitflic_self_hosted';
ALTER TYPE repo_hosting ADD VALUE IF NOT EXISTS 'gitlab_self_hosted';
ALTER TABLE repositories ADD COLUMN forge_base_url text;
-- Compared as text: new enum labels cannot be used as enum literals in the transaction that adds them.
ALTER TABLE repositories ADD CONSTRAINT repositories_forge_base_url_required
  CHECK (hosting::text NOT IN ('gitflic_self_hosted','gitlab_self_hosted') OR forge_base_url IS NOT NULL);
ALTER TABLE repositories ADD CONSTRAINT repositories_forge_base_url_format
  CHECK (forge_base_url IS NULL OR forge_base_url ~ '^https?://[^/@[:space:]]+');

-- Bring the already-applied settings seed up to date (new enum values for repo.hosting.default).
UPDATE system_settings SET enum_values = '["gitflic","gitflic_cloud","gitflic_self_hosted","gitlab","gitlab_self_hosted","github"]'::jsonb
  WHERE key = 'repo.hosting.default';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uprava_app') THEN
    GRANT SELECT, INSERT, UPDATE ON uprava.model_providers, uprava.agent_provider_bindings TO uprava_app;
    GRANT DELETE ON uprava.agent_provider_bindings TO uprava_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uprava_readonly') THEN
    GRANT SELECT ON uprava.model_providers, uprava.agent_provider_bindings TO uprava_readonly;
  END IF;
END $$;
