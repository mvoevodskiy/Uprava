-- T-29: Accurate per-call LLM cost accounting, configurable model tariffs & FX,
-- provider balance/reconciliation ledger, and company/agent spending limits.
SET search_path TO uprava, public;

-- ── Extend cost_attributions with cached/reasoning tokens, status, task/provider links, and pricing snapshot ──
ALTER TABLE cost_attributions ADD COLUMN IF NOT EXISTS cached_tokens bigint NOT NULL DEFAULT 0;
ALTER TABLE cost_attributions ADD COLUMN IF NOT EXISTS reasoning_tokens bigint NOT NULL DEFAULT 0;
ALTER TABLE cost_attributions ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'success';
ALTER TABLE cost_attributions DROP CONSTRAINT IF EXISTS cost_attributions_status_check;
ALTER TABLE cost_attributions ADD CONSTRAINT cost_attributions_status_check CHECK (status IN ('success','retry','failed','partial'));
ALTER TABLE cost_attributions ADD COLUMN IF NOT EXISTS task_id uuid REFERENCES company_tasks(id) ON DELETE SET NULL;
ALTER TABLE cost_attributions ADD COLUMN IF NOT EXISTS provider_id uuid REFERENCES model_providers(id) ON DELETE SET NULL;
ALTER TABLE cost_attributions ADD COLUMN IF NOT EXISTS provider_cost_minor bigint;
ALTER TABLE cost_attributions ADD COLUMN IF NOT EXISTS pricing_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE cost_attributions ADD COLUMN IF NOT EXISTS duration_ms integer;
ALTER TABLE cost_attributions ADD COLUMN IF NOT EXISTS http_status integer;
ALTER TABLE cost_attributions ADD COLUMN IF NOT EXISTS error_detail text;
CREATE INDEX IF NOT EXISTS cost_attributions_created_idx ON cost_attributions (created_at DESC);
CREATE INDEX IF NOT EXISTS cost_attributions_model_idx ON cost_attributions (model);
CREATE INDEX IF NOT EXISTS cost_attributions_status_idx ON cost_attributions (status);

-- ── Per-LLM-call ledger: records every completion attempt (200, retry, 502/timeout) immediately ──
CREATE TABLE IF NOT EXISTS llm_call_events (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id          uuid REFERENCES companies(id) ON DELETE SET NULL,
  agent_id            uuid REFERENCES agents(id) ON DELETE SET NULL,
  initiative_id       uuid REFERENCES initiatives(id) ON DELETE SET NULL,
  task_id             uuid REFERENCES company_tasks(id) ON DELETE SET NULL,
  run_id              text,
  provider_id         uuid REFERENCES model_providers(id) ON DELETE SET NULL,
  model               text NOT NULL DEFAULT '',
  input_tokens        bigint NOT NULL DEFAULT 0,
  cached_tokens       bigint NOT NULL DEFAULT 0,
  output_tokens       bigint NOT NULL DEFAULT 0,
  reasoning_tokens    bigint NOT NULL DEFAULT 0,
  rub_minor           bigint NOT NULL DEFAULT 0,
  provider_cost_minor bigint,
  is_estimate         boolean NOT NULL DEFAULT true,
  status              text NOT NULL DEFAULT 'success' CHECK (status IN ('success','retry','failed','partial')),
  http_status         integer,
  duration_ms         integer,
  error_detail        text,
  pricing_snapshot    jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS llm_call_events_created_idx ON llm_call_events (created_at DESC);
CREATE INDEX IF NOT EXISTS llm_call_events_company_idx ON llm_call_events (company_id, created_at DESC);
CREATE INDEX IF NOT EXISTS llm_call_events_agent_idx ON llm_call_events (agent_id, created_at DESC) WHERE agent_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS llm_call_events_run_idx ON llm_call_events (run_id) WHERE run_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS llm_call_events_status_idx ON llm_call_events (status, created_at DESC);

-- ── Configurable model pricing table (input, cached input, output, reasoning per 1M tokens) ──
CREATE TABLE IF NOT EXISTS llm_model_tariffs (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  model_pattern       text NOT NULL UNIQUE,
  display_name        text NOT NULL,
  currency            text NOT NULL DEFAULT 'RUB' CHECK (currency IN ('RUB','USD')),
  input_per_1m        numeric(14,4) NOT NULL DEFAULT 0 CHECK (input_per_1m >= 0),
  cached_input_per_1m numeric(14,4) NOT NULL DEFAULT 0 CHECK (cached_input_per_1m >= 0),
  output_per_1m       numeric(14,4) NOT NULL DEFAULT 0 CHECK (output_per_1m >= 0),
  reasoning_per_1m    numeric(14,4) NOT NULL DEFAULT 0 CHECK (reasoning_per_1m >= 0),
  is_default          boolean NOT NULL DEFAULT false,
  notes               text NOT NULL DEFAULT '',
  updated_by          uuid REFERENCES people(id) ON DELETE SET NULL,
  updated_at          timestamptz NOT NULL DEFAULT now()
);

INSERT INTO llm_model_tariffs (model_pattern, display_name, currency, input_per_1m, cached_input_per_1m, output_per_1m, reasoning_per_1m, is_default, notes)
VALUES
  ('grok-4.7',      'Grok 4.7 (LowRouter)',    'RUB', 8.3400, 4.1700, 25.0100, 25.0100, false, 'Базовый тариф LowRouter в рублях за 1M токенов'),
  ('grok-4.6',      'Grok 4.6',                'RUB', 12.0000, 6.0000, 36.0000, 36.0000, false, 'Тариф Grok 4.6 в рублях за 1M токенов'),
  ('gpt-5.2-codex', 'GPT-5.2 Codex',           'USD', 1.7500, 0.1750, 14.0000, 14.0000, false, 'Официальный тариф OpenAI USD за 1M токенов'),
  ('default',       'Тариф по умолчанию',      'RUB', 8.3400, 4.1700, 25.0100, 25.0100, true,  'Применяется, если для модели не задан отдельный тариф')
ON CONFLICT (model_pattern) DO NOTHING;

-- ── Provider balance & reconciliation ledger (top-ups, manual reconciliations, adjustments) ──
CREATE TABLE IF NOT EXISTS llm_provider_ledger (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id         uuid REFERENCES model_providers(id) ON DELETE SET NULL,
  entry_type          text NOT NULL CHECK (entry_type IN ('topup','reconciliation','adjustment')),
  amount_minor        bigint NOT NULL,
  balance_after_minor bigint,
  note                text NOT NULL DEFAULT '',
  created_by          uuid REFERENCES people(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS llm_provider_ledger_created_idx ON llm_provider_ledger (created_at DESC);

-- ── Configurable spending limits (holding / company / employee; daily / monthly; soft & hard thresholds) ──
CREATE TABLE IF NOT EXISTS spending_limits (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_type       text NOT NULL CHECK (scope_type IN ('holding','company','agent')),
  scope_id         uuid,
  period           text NOT NULL CHECK (period IN ('daily','monthly')),
  soft_limit_minor bigint NOT NULL CHECK (soft_limit_minor >= 0),
  hard_limit_minor bigint NOT NULL CHECK (hard_limit_minor >= 0),
  enabled          boolean NOT NULL DEFAULT true,
  updated_by       uuid REFERENCES people(id) ON DELETE SET NULL,
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS spending_limits_scope_period_uq
  ON spending_limits (scope_type, coalesce(scope_id, '00000000-0000-0000-0000-000000000000'::uuid), period);

INSERT INTO system_settings(key, section, value_type, scope, risky, risk_direction, value, default_value) VALUES ('llm.usd_to_rub', 'currency', 'decimal', 'global', false, 'none', '"92"'::jsonb, '"92"'::jsonb) ON CONFLICT (key) DO NOTHING;
