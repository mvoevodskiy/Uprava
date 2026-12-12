-- Stage 1 backend support: sessions, card codes, approved dictionary text,
-- timezone-independent audit hash (verifiable from any connection).
SET search_path TO uprava, public;

CREATE SEQUENCE decision_card_seq START 1;

ALTER TABLE people ADD COLUMN password_hash text;               -- scrypt, never plain text
ALTER TABLE i18n_entries ADD COLUMN approved_message text;      -- what the UI shows; drafts never leak

-- Session tokens (opaque; only the SHA-256 is stored). TTL comes from settings session.web / session.miniapp.
CREATE TABLE sessions (
  token_hash       text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  subject_kind     text NOT NULL CHECK (subject_kind IN ('person','agent')),
  person_id        uuid REFERENCES people(id),
  agent_id         uuid REFERENCES agents(id),
  channel          decision_channel NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  expires_at       timestamptz NOT NULL,
  revoked_at       timestamptz,
  CONSTRAINT session_subject CHECK ((subject_kind = 'person') = (person_id IS NOT NULL) AND (subject_kind = 'agent') = (agent_id IS NOT NULL)),
  CONSTRAINT session_expiry CHECK (expires_at > created_at)
);

-- Audit hash: UTC-normalised timestamp so the chain verifies regardless of session TimeZone.
CREATE FUNCTION audit_row_hash(p_prev text, p_occurred timestamptz, p_actor_kind actor_kind, p_actor_id text,
                               p_action text, p_object_type text, p_object_id text, p_company_id uuid,
                               p_decision text, p_payload jsonb)
RETURNS text LANGUAGE sql STABLE AS $$
  SELECT encode(sha256(convert_to(
    p_prev || '|' || to_char(p_occurred AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') || '|' ||
    p_actor_kind::text || '|' || p_actor_id || '|' || p_action || '|' || p_object_type || '|' ||
    coalesce(p_object_id, '') || '|' || coalesce(p_company_id::text, '') || '|' ||
    coalesce(p_decision, '') || '|' || p_payload::text, 'UTF8')), 'hex')
$$;

CREATE OR REPLACE FUNCTION audit_chain() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE last text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('uprava.audit_log'));
  SELECT hash INTO last FROM uprava.audit_log ORDER BY id DESC LIMIT 1;
  NEW.prev_hash := coalesce(last, repeat('0', 64));
  NEW.hash := uprava.audit_row_hash(NEW.prev_hash, NEW.occurred_at, NEW.actor_kind, NEW.actor_id, NEW.action,
                                    NEW.object_type, NEW.object_id, NEW.company_id, NEW.decision, NEW.payload);
  RETURN NEW;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uprava_app') THEN
    GRANT SELECT, INSERT, UPDATE ON uprava.sessions TO uprava_app;
    -- resetting an override = deleting it (history keeps the trail)
    GRANT DELETE ON uprava.company_setting_overrides, uprava.user_setting_values TO uprava_app;
    GRANT USAGE ON SEQUENCE uprava.decision_card_seq TO uprava_app;
    GRANT UPDATE (approved_message) ON uprava.i18n_entries TO uprava_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uprava_readonly') THEN
    GRANT SELECT ON uprava.sessions TO uprava_readonly;
  END IF;
END $$;
