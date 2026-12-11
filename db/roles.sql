-- Run once per cluster by the DBA (needs CREATEROLE). Passwords are set out of band
-- (secret store / SOPS), never committed.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uprava_owner')    THEN CREATE ROLE uprava_owner NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uprava_app')      THEN CREATE ROLE uprava_app LOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uprava_readonly') THEN CREATE ROLE uprava_readonly LOGIN; END IF;
END $$;
-- The database itself: CREATE DATABASE uprava OWNER uprava_owner;  (separate from Paperclip's DB)
