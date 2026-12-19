-- 018: grants for the Kassa tables created by 017 (017 created them without grants,
-- so uprava_app got "permission denied" on llm_provider_ledger / llm_call_events).
-- Idempotent: safe to re-run.
SET search_path TO uprava, public;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uprava_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON uprava.llm_call_events, uprava.llm_model_tariffs,
      uprava.llm_provider_ledger, uprava.spending_limits TO uprava_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uprava_readonly') THEN
    GRANT SELECT ON uprava.llm_call_events, uprava.llm_model_tariffs,
      uprava.llm_provider_ledger, uprava.spending_limits TO uprava_readonly;
  END IF;
END $$;
