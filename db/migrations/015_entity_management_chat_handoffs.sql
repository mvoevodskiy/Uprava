-- Stage 1B (T-26): entity management, company chats with agent employees, artifact reviews,
-- internal company task pipeline (design -> development -> internal QA -> director review -> ready for acceptance),
-- and LLM cost attribution per run / agent in RUB.
SET search_path TO uprava, public;

-- ── companies: goal, strategy, product URL, lifecycle status (kept consistent with archived_at) ──
ALTER TABLE companies ADD COLUMN IF NOT EXISTS goal text;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS strategy text;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS product_url text;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active';
ALTER TABLE companies DROP CONSTRAINT IF EXISTS companies_status_check;
ALTER TABLE companies ADD CONSTRAINT companies_status_check CHECK (status IN ('active','paused','archived'));
UPDATE companies SET status = 'archived' WHERE archived_at IS NOT NULL AND status <> 'archived';
UPDATE companies SET status = 'active' WHERE archived_at IS NULL AND status = 'archived';
UPDATE companies SET product_url = 'https://procedures.uprava-dev.mp.aaa0.ru'
  WHERE id = 'cda7b329-a456-46e0-966a-ab27b7c18bd8' AND product_url IS NULL;

CREATE OR REPLACE FUNCTION companies_sync_status() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.archived_at IS NOT NULL THEN NEW.status := 'archived';
    ELSIF NEW.status = 'archived' THEN NEW.archived_at := now();
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.archived_at IS DISTINCT FROM OLD.archived_at THEN
    IF NEW.archived_at IS NOT NULL THEN
      NEW.status := 'archived';
    ELSIF NEW.status = 'archived' THEN
      NEW.status := 'active';
    END IF;
  ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.status = 'archived' THEN NEW.archived_at := coalesce(NEW.archived_at, now());
    ELSE NEW.archived_at := NULL;
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS companies_status_sync ON companies;
CREATE TRIGGER companies_status_sync BEFORE INSERT OR UPDATE ON companies FOR EACH ROW EXECUTE FUNCTION companies_sync_status();

-- ── agents: description and monthly spend limit ──
ALTER TABLE agents ADD COLUMN IF NOT EXISTS description text;
ALTER TABLE agents ADD COLUMN IF NOT EXISTS monthly_limit_minor bigint;
ALTER TABLE agents DROP CONSTRAINT IF EXISTS agents_monthly_limit_check;
ALTER TABLE agents ADD CONSTRAINT agents_monthly_limit_check CHECK (monthly_limit_minor IS NULL OR monthly_limit_minor >= 0);

-- ── cost attributions: initiative optional (cost of chats / handoffs without an initiative is still attributed to the company) ──
ALTER TABLE cost_attributions ALTER COLUMN initiative_id DROP NOT NULL;
ALTER TABLE cost_attributions ADD COLUMN IF NOT EXISTS agent_id uuid REFERENCES agents(id) ON DELETE SET NULL;
ALTER TABLE cost_attributions ADD COLUMN IF NOT EXISTS run_id text;
ALTER TABLE cost_attributions ADD COLUMN IF NOT EXISTS model text;
ALTER TABLE cost_attributions ADD COLUMN IF NOT EXISTS input_tokens bigint DEFAULT 0;
ALTER TABLE cost_attributions ADD COLUMN IF NOT EXISTS output_tokens bigint DEFAULT 0;
CREATE UNIQUE INDEX IF NOT EXISTS cost_attributions_run_uq ON cost_attributions (run_id) WHERE run_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS cost_attributions_company_idx ON cost_attributions (company_id, created_at DESC);
CREATE INDEX IF NOT EXISTS cost_attributions_agent_idx ON cost_attributions (agent_id) WHERE agent_id IS NOT NULL;

-- ── chats between people and company employees ──
CREATE TABLE IF NOT EXISTS company_chats (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  agent_id    uuid NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  title       text NOT NULL DEFAULT '',
  created_by  uuid REFERENCES people(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, agent_id)
);
CREATE TRIGGER company_chats_touch BEFORE UPDATE ON company_chats FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE IF NOT EXISTS company_chat_messages (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chat_id      uuid NOT NULL REFERENCES company_chats(id) ON DELETE CASCADE,
  sender_kind  text NOT NULL CHECK (sender_kind IN ('person','agent','system')),
  sender_id    text NOT NULL,
  body         text NOT NULL,
  run_id       text,
  metadata     jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS company_chat_messages_chat_idx ON company_chat_messages (chat_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS company_chat_messages_run_reply_uq ON company_chat_messages (chat_id, run_id) WHERE run_id IS NOT NULL AND sender_kind IN ('agent','system');

-- ── artifact reviews ──
CREATE TABLE IF NOT EXISTS artifact_reviews (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  file_path       text NOT NULL,
  reviewer_id     uuid REFERENCES people(id),
  verdict         text NOT NULL CHECK (verdict IN ('comment','approved','revision_requested')),
  comment         text NOT NULL,
  linked_task_id  uuid,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS artifact_reviews_company_path_idx ON artifact_reviews (company_id, file_path, created_at DESC);

-- ── internal company tasks and their handoff history ──
CREATE TABLE IF NOT EXISTS company_tasks (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id           uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  initiative_id        uuid REFERENCES initiatives(id) ON DELETE SET NULL,
  title                text NOT NULL,
  description          text NOT NULL DEFAULT '',
  stage                text NOT NULL DEFAULT 'design' CHECK (stage IN ('design','development','internal_qa','director_review','ready_for_acceptance','done')),
  status               text NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','in_review','changes_requested','approved','blocked')),
  created_by_kind      text NOT NULL,
  created_by_id        text NOT NULL,
  assigned_agent_id    uuid REFERENCES agents(id) ON DELETE SET NULL,
  artifact_paths       text[] NOT NULL DEFAULT '{}',
  acceptance_criteria  text NOT NULL DEFAULT '',
  review_notes         text NOT NULL DEFAULT '',
  handoff_count        int NOT NULL DEFAULT 0,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER company_tasks_touch BEFORE UPDATE ON company_tasks FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE INDEX IF NOT EXISTS company_tasks_company_idx ON company_tasks (company_id, stage, updated_at DESC);
CREATE INDEX IF NOT EXISTS company_tasks_assignee_idx ON company_tasks (assigned_agent_id) WHERE assigned_agent_id IS NOT NULL;

ALTER TABLE artifact_reviews DROP CONSTRAINT IF EXISTS artifact_reviews_linked_task_fk;
ALTER TABLE artifact_reviews ADD CONSTRAINT artifact_reviews_linked_task_fk FOREIGN KEY (linked_task_id) REFERENCES company_tasks(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS company_task_events (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id        uuid NOT NULL REFERENCES company_tasks(id) ON DELETE CASCADE,
  actor_kind     text NOT NULL,
  actor_id       text NOT NULL,
  event_type     text NOT NULL,
  from_stage     text,
  to_stage       text,
  from_agent_id  uuid,
  to_agent_id    uuid,
  note           text NOT NULL DEFAULT '',
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS company_task_events_task_idx ON company_task_events (task_id, created_at);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uprava_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON uprava.company_chats, uprava.company_chat_messages, uprava.artifact_reviews,
      uprava.company_tasks, uprava.company_task_events TO uprava_app;
    GRANT SELECT, INSERT, UPDATE ON uprava.cost_attributions, uprava.companies, uprava.agents TO uprava_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uprava_readonly') THEN
    GRANT SELECT ON uprava.company_chats, uprava.company_chat_messages, uprava.artifact_reviews,
      uprava.company_tasks, uprava.company_task_events, uprava.cost_attributions TO uprava_readonly;
  END IF;
END $$;
