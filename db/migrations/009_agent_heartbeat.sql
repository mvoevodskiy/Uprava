-- 009: autonomous heartbeat / scheduler settings per agent (ROADMAP 3.3).
-- Idempotent: safe to re-run.
SET search_path TO uprava, public;

ALTER TABLE agents ADD COLUMN IF NOT EXISTS heartbeat_enabled          boolean NOT NULL DEFAULT false;
ALTER TABLE agents ADD COLUMN IF NOT EXISTS heartbeat_interval_seconds integer NOT NULL DEFAULT 3600;
ALTER TABLE agents ADD COLUMN IF NOT EXISTS heartbeat_prompt           text;
ALTER TABLE agents ADD COLUMN IF NOT EXISTS last_heartbeat_at          timestamptz;
ALTER TABLE agents ADD COLUMN IF NOT EXISTS next_heartbeat_at          timestamptz;
ALTER TABLE agents ADD COLUMN IF NOT EXISTS heartbeat_last_run_id      text;
ALTER TABLE agents ADD COLUMN IF NOT EXISTS heartbeat_last_result      text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'agents_heartbeat_interval_range') THEN
    ALTER TABLE agents ADD CONSTRAINT agents_heartbeat_interval_range
      CHECK (heartbeat_interval_seconds BETWEEN 15 AND 604800);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS agents_heartbeat_due ON agents(next_heartbeat_at) WHERE heartbeat_enabled;

-- Runs started by the system (heartbeat) are recorded in the audit log as actor 'system'.
