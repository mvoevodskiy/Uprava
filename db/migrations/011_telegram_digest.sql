-- Holding digests and operational blocker notifications (ROADMAP 6.3).
-- Idempotent: safe to re-run.
SET search_path TO uprava, public;

-- Every digest / blocker notification attempt: sent, skipped (bot not configured, no chat, disabled) or failed.
-- dedup_key prevents repeats: digest:<local date>:<HH:MM> slot, blocker:<kind>:<object>[:<marker>].
CREATE TABLE IF NOT EXISTS telegram_notifications (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind        text NOT NULL CHECK (kind IN ('digest', 'blocker')),
  trigger     text NOT NULL CHECK (trigger IN ('schedule', 'manual')),
  dedup_key   text,
  status      text NOT NULL CHECK (status IN ('sent', 'not_configured', 'no_chat', 'disabled', 'failed')),
  chat_id     bigint,
  message_id  bigint,
  body        text NOT NULL,
  error       text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS telegram_notifications_dedup ON telegram_notifications(dedup_key, created_at DESC);
CREATE INDEX IF NOT EXISTS telegram_notifications_kind_created ON telegram_notifications(kind, created_at DESC);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uprava_app') THEN
    GRANT SELECT, INSERT ON uprava.telegram_notifications TO uprava_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uprava_readonly') THEN
    GRANT SELECT ON uprava.telegram_notifications TO uprava_readonly;
  END IF;
END $$;

-- Digest times reuse the existing notify setting digest.times (list of HH:MM in the portal timezone).
INSERT INTO system_settings (key, section, value_type, scope, risky, risk_direction, default_value, min_value, max_value, enum_values) VALUES
  ('telegram.digest.enabled', 'notify', 'bool', 'global', false, 'none', 'true'::jsonb, NULL, NULL, NULL),
  ('telegram.blockers.enabled', 'notify', 'bool', 'global', false, 'none', 'true'::jsonb, NULL, NULL, NULL),
  ('telegram.blockers.repeat', 'notify', 'duration_s', 'global', false, 'none', '21600'::jsonb, '300'::jsonb, '604800'::jsonb, NULL)
ON CONFLICT (key) DO UPDATE SET section = EXCLUDED.section, value_type = EXCLUDED.value_type, scope = EXCLUDED.scope,
  risky = EXCLUDED.risky, risk_direction = EXCLUDED.risk_direction, default_value = EXCLUDED.default_value,
  min_value = EXCLUDED.min_value, max_value = EXCLUDED.max_value, enum_values = EXCLUDED.enum_values;
