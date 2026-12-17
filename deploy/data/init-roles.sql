-- First start only, run by init-roles.sh from /docker-entrypoint-initdb.d (passwords are psql variables from the environment).
-- Creates the Uprava roles and the database uprava owned by uprava_owner.

-- cluster roles (db/roles.sql of the repo, with passwords)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uprava_owner')    THEN CREATE ROLE uprava_owner NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uprava_app')      THEN CREATE ROLE uprava_app LOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uprava_readonly') THEN CREATE ROLE uprava_readonly LOGIN; END IF;
END $$;

-- migrations: a login that may become the schema owner (DATABASE_MIGRATE_ROLE=uprava_owner)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uprava_migrator') THEN CREATE ROLE uprava_migrator LOGIN; END IF;
END $$;
GRANT uprava_owner TO uprava_migrator;

-- monitoring: pg_monitor only
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uprava_monitor') THEN CREATE ROLE uprava_monitor LOGIN; END IF;
END $$;
GRANT pg_monitor TO uprava_monitor;

ALTER ROLE uprava_app      PASSWORD :'app_pw';
ALTER ROLE uprava_migrator PASSWORD :'migrator_pw';
ALTER ROLE uprava_readonly PASSWORD :'readonly_pw';
ALTER ROLE uprava_monitor  PASSWORD :'monitor_pw';

ALTER ROLE uprava_app      SET search_path = uprava, public;
ALTER ROLE uprava_readonly SET search_path = uprava, public;

-- the database is owned by uprava_owner, so migrations (SET ROLE uprava_owner) may create the schema and public.uprava_migrations
SELECT 'CREATE DATABASE uprava OWNER uprava_owner ENCODING ''UTF8'' TEMPLATE template0'
 WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'uprava')\gexec
REVOKE ALL ON DATABASE uprava FROM PUBLIC;
GRANT CONNECT ON DATABASE uprava TO uprava_app, uprava_migrator, uprava_readonly, uprava_monitor;
