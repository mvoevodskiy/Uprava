-- Stage 2 (T-19): multi-user model, RBAC roles, email invitations, password resets, TOTP enrolment,
-- company archive flag and initiative status.
SET search_path TO uprava, public;

ALTER TABLE people ADD COLUMN email text;
ALTER TABLE people ADD COLUMN role text NOT NULL DEFAULT 'auditor' CHECK (role IN ('owner','director','accountant','auditor'));
ALTER TABLE people ADD COLUMN status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended'));
ALTER TABLE people ADD COLUMN company_scope uuid[];               -- NULL = whole holding
ALTER TABLE people ADD COLUMN totp_secret_sealed text;           -- AES-256-GCM, key derived at runtime; never returned by the API
ALTER TABLE people ADD COLUMN totp_pending_sealed text;
ALTER TABLE people ADD COLUMN password_changed_at timestamptz;
UPDATE people SET role = 'owner' WHERE is_owner;
-- The holding owner signs in with the mailbox used for notifications.
UPDATE people SET email = 'm@aide.win' WHERE is_owner AND email IS NULL
  AND NOT EXISTS (SELECT 1 FROM people p2 WHERE lower(p2.email) = 'm@aide.win');
CREATE UNIQUE INDEX people_email_lower_uq ON people (lower(email)) WHERE email IS NOT NULL;
-- Several owners are allowed now (the last active owner is protected by the API).
DROP INDEX IF EXISTS one_owner_per_holding;

CREATE TABLE invitations (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  holding_id   uuid NOT NULL REFERENCES holdings(id),
  email        text NOT NULL,
  full_name    text,
  role         text NOT NULL CHECK (role IN ('owner','director','accountant','auditor')),
  company_ids  uuid[],
  token_hash   text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  invited_by   uuid REFERENCES people(id),
  expires_at   timestamptz NOT NULL,
  accepted_at  timestamptz,
  revoked_at   timestamptz,
  email_sent_at timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX invitations_email_idx ON invitations (lower(email));

CREATE TABLE password_resets (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id   uuid NOT NULL REFERENCES people(id),
  token_hash  text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Company archive (test artefacts are hidden from the cabinet without deleting ledger / audit history).
ALTER TABLE companies ADD COLUMN archived_at timestamptz;

-- Initiative lifecycle.
ALTER TABLE initiatives ADD COLUMN status text NOT NULL DEFAULT 'active' CHECK (status IN ('planned','active','paused','done','cancelled'));

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uprava_app') THEN
    GRANT SELECT, INSERT, UPDATE ON uprava.invitations, uprava.password_resets TO uprava_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uprava_readonly') THEN
    GRANT SELECT ON uprava.invitations, uprava.password_resets TO uprava_readonly;
  END IF;
END $$;
