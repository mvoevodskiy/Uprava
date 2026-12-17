-- Forges (decision 2026-12-17): GitFlic (cloud + Self-Hosted Free) and GitLab (CE / Self-Hosted) with full parity.
-- Per-repository forge config: project path, optional REST root, secret references (token, webhook secret / signing token, CA),
-- webhook source allowlist and allowed merge targets. Secrets themselves never live here — only secret_refs.
-- Uprava's own merge gate (green pipeline on the exact head SHA + OPA / owner card) is recorded in forge_merges.
SET search_path TO uprava, public;

ALTER TABLE repositories
  ADD COLUMN forge_project_path        text,
  ADD COLUMN forge_api_url             text,
  ADD COLUMN forge_token_ref           text,
  ADD COLUMN forge_webhook_secret_ref  text,
  ADD COLUMN forge_webhook_signing_ref text,
  ADD COLUMN forge_ca_ref              text,
  ADD COLUMN forge_webhook_allowlist   text[] NOT NULL DEFAULT '{}',
  ADD COLUMN forge_merge_targets       text[] NOT NULL DEFAULT '{}';
ALTER TABLE repositories ADD CONSTRAINT repositories_forge_project_path_format
  CHECK (forge_project_path IS NULL OR forge_project_path ~ '^[A-Za-z0-9_.-]+(/[A-Za-z0-9_.-]+)+$');
ALTER TABLE repositories ADD CONSTRAINT repositories_forge_api_url_format
  CHECK (forge_api_url IS NULL OR forge_api_url ~ '^https?://[^/@[:space:]]+');
ALTER TABLE repositories ADD CONSTRAINT repositories_forge_refs_format CHECK (
  (forge_token_ref IS NULL OR forge_token_ref ~ '^(vault|env|file|keychain|secret):(//)?[A-Za-z0-9._/-]{1,200}$') AND
  (forge_webhook_secret_ref IS NULL OR forge_webhook_secret_ref ~ '^(vault|env|file|keychain|secret):(//)?[A-Za-z0-9._/-]{1,200}$') AND
  (forge_webhook_signing_ref IS NULL OR forge_webhook_signing_ref ~ '^(vault|env|file|keychain|secret):(//)?[A-Za-z0-9._/-]{1,200}$') AND
  (forge_ca_ref IS NULL OR forge_ca_ref ~ '^(vault|env|file|keychain|secret):(//)?[A-Za-z0-9._/-]{1,200}$'));

-- Verified incoming webhooks; (repository, delivery id) dedupes retries. The event is the normalised form, not the raw body.
CREATE TABLE forge_webhook_deliveries (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  repository_id  uuid NOT NULL REFERENCES repositories(id),
  delivery_id    text NOT NULL,
  auth_method    text NOT NULL CHECK (auth_method IN ('hmac','token')),
  event_kind     text NOT NULL,
  event          jsonb NOT NULL,
  received_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (repository_id, delivery_id)
);
CREATE INDEX forge_webhook_deliveries_repo_time ON forge_webhook_deliveries(repository_id, received_at DESC);

-- Merge requests through Uprava's gate: one row per (repo, MR, head SHA); an owner card approves exactly that SHA.
CREATE TABLE forge_merges (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  repository_id    uuid NOT NULL REFERENCES repositories(id),
  company_id       uuid NOT NULL REFERENCES companies(id),
  mr_iid           integer NOT NULL CHECK (mr_iid > 0),
  head_sha         text NOT NULL CHECK (head_sha ~ '^[0-9a-f]{7,64}$'),
  target_branch    text NOT NULL,
  status           text NOT NULL CHECK (status IN ('requested','awaiting_card','approved','merged','failed','rejected')),
  card_id          uuid REFERENCES decision_cards(id),
  requested_by     text NOT NULL,
  gate             jsonb NOT NULL DEFAULT '{}'::jsonb,
  merge_commit_sha text,
  error_code       text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (repository_id, mr_iid, head_sha)
);
CREATE INDEX forge_merges_repo ON forge_merges(repository_id, created_at DESC);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uprava_app') THEN
    GRANT SELECT, INSERT, UPDATE ON uprava.forge_webhook_deliveries, uprava.forge_merges TO uprava_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uprava_readonly') THEN
    GRANT SELECT ON uprava.forge_webhook_deliveries, uprava.forge_merges TO uprava_readonly;
  END IF;
END $$;

-- New settings for databases that applied 002 before the forge section existed (GENERATED, see 002 for the full registry).
INSERT INTO system_settings (key, section, value_type, scope, risky, risk_direction, default_value, min_value, max_value, enum_values) VALUES
  ('forge.merge.require_pipeline', 'forge', 'bool', 'company', true, 'decrease', 'true'::jsonb, NULL, NULL, NULL),
  ('forge.merge.squash', 'forge', 'bool', 'company', false, 'none', 'false'::jsonb, NULL, NULL, NULL),
  ('forge.merge.remove_source_branch', 'forge', 'bool', 'company', false, 'none', 'true'::jsonb, NULL, NULL, NULL),
  ('forge.http.timeout', 'forge', 'duration_s', 'global', false, 'none', '20'::jsonb, '1'::jsonb, '120'::jsonb, NULL),
  ('forge.webhook.tolerance', 'forge', 'duration_s', 'global', true, 'increase', '300'::jsonb, '30'::jsonb, '3600'::jsonb, NULL),
  ('forge.webhook.max_bytes', 'forge', 'int', 'global', false, 'none', '1048576'::jsonb, '1024'::jsonb, '26214400'::jsonb, NULL)
ON CONFLICT (key) DO UPDATE SET section = EXCLUDED.section, value_type = EXCLUDED.value_type, scope = EXCLUDED.scope,
  risky = EXCLUDED.risky, risk_direction = EXCLUDED.risk_direction, default_value = EXCLUDED.default_value,
  min_value = EXCLUDED.min_value, max_value = EXCLUDED.max_value, enum_values = EXCLUDED.enum_values;
