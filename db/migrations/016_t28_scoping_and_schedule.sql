-- 016: T-28 schedule timezone, task event run linkage, and company_scope indexing.
-- Idempotent: safe to re-run.
SET search_path TO uprava, public;

ALTER TABLE agents ADD COLUMN IF NOT EXISTS heartbeat_timezone text;

ALTER TABLE company_task_events ADD COLUMN IF NOT EXISTS run_id text;
CREATE INDEX IF NOT EXISTS company_task_events_run_idx ON company_task_events (run_id) WHERE run_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS people_company_scope_gin ON people USING GIN (company_scope) WHERE company_scope IS NOT NULL;
