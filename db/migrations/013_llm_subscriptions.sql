-- T-20: Codex / Grok subscription credentials for model providers (Phase A).
-- Credential values are stored only as AES-256-GCM sealed JSON (credentials_sealed); they never appear in API responses or audit.
SET search_path TO uprava, public;

ALTER TABLE model_providers ADD COLUMN credentials_sealed text;
-- How the credentials were obtained (distinct from auth_mode = subscription / api_key / cli_profile of the provider record).
ALTER TABLE model_providers ADD COLUMN subscription_auth_mode text NOT NULL DEFAULT 'none'
  CHECK (subscription_auth_mode IN ('none','oauth_device','oauth_pkce','auth_json','api_key'));
ALTER TABLE model_providers ADD COLUMN auth_status text NOT NULL DEFAULT 'disconnected'
  CHECK (auth_status IN ('disconnected','pending','connected','expired','error'));
ALTER TABLE model_providers ADD COLUMN account_label text;          -- email / plan / account id, never a secret
ALTER TABLE model_providers ADD COLUMN expires_at timestamptz;       -- access token expiry, when known
ALTER TABLE model_providers ADD COLUMN last_tested_at timestamptz;
ALTER TABLE model_providers ADD COLUMN last_error text;             -- short error code / HTTP status, never a secret
ALTER TABLE model_providers ADD COLUMN is_uprava_default boolean NOT NULL DEFAULT false;
-- At most one provider is the default for Uprava itself.
CREATE UNIQUE INDEX model_providers_uprava_default_uq ON model_providers ((true)) WHERE is_uprava_default;

-- In-flight device-code / PKCE logins. payload_sealed holds device ids, PKCE verifiers and state (sealed).
CREATE TABLE llm_auth_flows (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id    uuid NOT NULL REFERENCES model_providers(id),
  flow_type      text NOT NULL CHECK (flow_type IN ('device','pkce')),
  state          text,
  payload_sealed text NOT NULL,
  expires_at     timestamptz NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX llm_auth_flows_provider_idx ON llm_auth_flows(provider_id, flow_type, created_at DESC);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uprava_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON uprava.llm_auth_flows TO uprava_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uprava_readonly') THEN
    GRANT SELECT ON uprava.llm_auth_flows TO uprava_readonly;
  END IF;
END $$;
