-- Compiled skills of agent employees (compiled role documents deployed to agents).
--  * role_documents become addressable per company (company_id NULL = holding-wide document for the role);
--  * role_document_versions keep an optional changelog;
--  * agents reference the deployed (active) accepted skill version.
SET search_path TO uprava, public;

ALTER TABLE role_documents ADD COLUMN IF NOT EXISTS company_id uuid REFERENCES companies(id);
ALTER TABLE role_documents DROP CONSTRAINT IF EXISTS role_documents_role_key_key;
CREATE UNIQUE INDEX IF NOT EXISTS role_documents_holding_role_uq ON role_documents (role_key) WHERE company_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS role_documents_company_role_uq ON role_documents (company_id, role_key) WHERE company_id IS NOT NULL;

ALTER TABLE role_document_versions ADD COLUMN IF NOT EXISTS changelog text;

ALTER TABLE agents ADD COLUMN IF NOT EXISTS active_skill_version_id uuid REFERENCES role_document_versions(id);
ALTER TABLE agents ADD COLUMN IF NOT EXISTS active_skill_deployed_at timestamptz;
CREATE INDEX IF NOT EXISTS agents_active_skill_idx ON agents (active_skill_version_id) WHERE active_skill_version_id IS NOT NULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uprava_app') THEN
    GRANT SELECT, INSERT, UPDATE ON uprava.role_documents TO uprava_app;
    GRANT SELECT, INSERT ON uprava.role_document_versions TO uprava_app;
    GRANT UPDATE (status, reviewer_id, opa_decision_id, decided_at) ON uprava.role_document_versions TO uprava_app;
    GRANT SELECT, INSERT, UPDATE ON uprava.agents TO uprava_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uprava_readonly') THEN
    GRANT SELECT ON uprava.role_documents, uprava.role_document_versions, uprava.agents TO uprava_readonly;
  END IF;
END $$;
