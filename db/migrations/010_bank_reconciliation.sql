-- 010: automatic bank statement reconciliation and company budget control (ROADMAP 4.4).
-- Idempotent: safe to re-run.
SET search_path TO uprava, public;

CREATE TABLE IF NOT EXISTS bank_reconciliation_runs (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  holding_id        uuid NOT NULL REFERENCES holdings(id) ON DELETE CASCADE,
  trigger           text NOT NULL CHECK (trigger IN ('scheduler', 'manual')),
  adapter           text NOT NULL,
  status            text NOT NULL CHECK (status IN ('completed', 'failed')),
  accounts_checked  integer NOT NULL DEFAULT 0 CHECK (accounts_checked >= 0),
  own_balance_minor bigint NOT NULL DEFAULT 0,
  overdraft_minor   bigint NOT NULL DEFAULT 0,
  ops_fetched       integer NOT NULL DEFAULT 0 CHECK (ops_fetched >= 0),
  ops_inserted      integer NOT NULL DEFAULT 0 CHECK (ops_inserted >= 0),
  ops_matched       integer NOT NULL DEFAULT 0 CHECK (ops_matched >= 0),
  ops_unmatched     integer NOT NULL DEFAULT 0 CHECK (ops_unmatched >= 0),
  anomalies_count   integer NOT NULL DEFAULT 0 CHECK (anomalies_count >= 0),
  anomalies         jsonb NOT NULL DEFAULT '[]'::jsonb,
  company_budgets   jsonb NOT NULL DEFAULT '[]'::jsonb,
  error             text,
  started_at        timestamptz NOT NULL DEFAULT now(),
  finished_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS bank_reconciliation_runs_holding_started
  ON bank_reconciliation_runs(holding_id, started_at DESC);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uprava_app') THEN
    GRANT SELECT, INSERT ON uprava.bank_reconciliation_runs TO uprava_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uprava_readonly') THEN
    GRANT SELECT ON uprava.bank_reconciliation_runs TO uprava_readonly;
  END IF;
END $$;
