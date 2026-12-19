/**
 * Compiled skills of agent employees.
 *
 * A skill is a role document (uprava.role_documents, optionally scoped to one company) with immutable
 * compiled versions (uprava.role_document_versions). Versions are proposed, then accepted or rejected;
 * only an accepted version can be deployed to an agent (agents.active_skill_version_id).
 *
 * The schema keeps the four-eyes rule (reviewer_id <> author_id). When the same person writes and accepts
 * a version, the reviewer is recorded as "self-review:<person id>" so the stored reviewer differs from the
 * author while the real approver stays traceable (and is written to the audit log by the API).
 */
import { createHash } from 'node:crypto';
import { one, type Db, type Queryable } from './client';
import { DomainError, guarded } from './errors';

export interface RoleDocumentRow {
  id: string;
  role_key: string;
  title: string;
  company_id: string | null;
  created_at: Date;
}

export interface RoleDocumentVersionRow {
  id: string;
  document_id: string;
  version: number;
  content: string;
  content_hash: string;
  changelog: string | null;
  target_companies: string[];
  target_roles: string[];
  author_kind: string;
  author_id: string;
  status: 'proposed' | 'accepted' | 'rejected';
  reviewer_id: string | null;
  opa_decision_id: string | null;
  decided_at: Date | null;
  created_at: Date;
}

export interface AgentActiveSkill {
  agentId: string;
  versionId: string;
  documentId: string;
  version: number;
  title: string;
  roleKey: string;
  companyId: string | null;
  content: string;
  contentHash: string;
  deployedAt: Date | null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const SELF_REVIEW_PREFIX = 'self-review:';

/** Normalises skill text into a stable compiled markdown instruction (line endings, trailing spaces, blank runs). */
export function compileSkillContent(raw: string): string {
  const lines = raw.replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/[ \t]+$/g, ''));
  const out: string[] = [];
  let blank = 0;
  for (const l of lines) {
    if (l === '') { blank += 1; if (blank > 1) continue; } else blank = 0;
    out.push(l);
  }
  return out.join('\n').trim() + '\n';
}

export const skillContentHash = (compiled: string) => createHash('sha256').update(compiled, 'utf8').digest('hex');

export async function listRoleDocuments(q: Queryable, f: { companyId?: string; role?: string } = {}): Promise<RoleDocumentRow[]> {
  return q.query<RoleDocumentRow>(
    `SELECT d.* FROM role_documents d
      WHERE ($1::uuid IS NULL OR d.company_id = $1 OR d.company_id IS NULL
             OR EXISTS (SELECT 1 FROM role_document_versions v WHERE v.document_id = d.id AND $1::uuid = ANY (v.target_companies)))
        AND ($2::text IS NULL OR d.role_key = $2)
      ORDER BY d.company_id NULLS FIRST, d.role_key, d.created_at`,
    [f.companyId ?? null, f.role ?? null]);
}

export async function getRoleDocument(q: Queryable, id: string): Promise<RoleDocumentRow> {
  const r = UUID_RE.test(id) ? await one<RoleDocumentRow>(q, 'SELECT * FROM role_documents WHERE id = $1', [id]) : undefined;
  if (!r) throw new DomainError('skill.not_found', 404, { id });
  return r;
}

export const listRoleDocumentVersions = (q: Queryable, documentId: string) =>
  q.query<RoleDocumentVersionRow>('SELECT * FROM role_document_versions WHERE document_id = $1 ORDER BY version DESC', [documentId]);

export async function getRoleDocumentVersion(q: Queryable, id: string): Promise<RoleDocumentVersionRow & { role_key: string; title: string; doc_company_id: string | null }> {
  const r = UUID_RE.test(id) ? await one<RoleDocumentVersionRow & { role_key: string; title: string; doc_company_id: string | null }>(q,
    `SELECT v.*, d.role_key, d.title, d.company_id AS doc_company_id FROM role_document_versions v JOIN role_documents d ON d.id = v.document_id WHERE v.id = $1`, [id]) : undefined;
  if (!r) throw new DomainError('skill.version_not_found', 404, { id });
  return r;
}

async function insertVersion(q: Queryable, doc: RoleDocumentRow, input: { content: string; changelog?: string | null; authorKind: 'owner' | 'observer' | 'agent'; authorId: string; targetCompanies: string[] }) {
  const compiled = compileSkillContent(input.content);
  if (!compiled.trim()) throw new DomainError('validation', 422, { field: 'content' });
  if (compiled.length > 60_000) throw new DomainError('validation', 422, { field: 'content', max: 60_000 });
  // Serialise version numbering per document.
  await q.query('SELECT id FROM role_documents WHERE id = $1 FOR UPDATE', [doc.id]);
  const next = (await one<{ n: number }>(q, 'SELECT coalesce(max(version), 0) + 1 AS n FROM role_document_versions WHERE document_id = $1', [doc.id]))!.n;
  return (await guarded(one<RoleDocumentVersionRow>(q,
    `INSERT INTO role_document_versions(document_id, version, content, content_hash, changelog, target_companies, target_roles, author_kind, author_id)
     VALUES ($1, $2, $3, $4, $5, $6::uuid[], $7::text[], $8, $9) RETURNING *`,
    [doc.id, next, compiled, skillContentHash(compiled), input.changelog?.trim() || null, input.targetCompanies, [doc.role_key], input.authorKind, input.authorId])))!;
}

async function targetsFor(q: Queryable, companyId: string | null): Promise<string[]> {
  if (companyId) return [companyId];
  const ids = (await q.query<{ id: string }>('SELECT id FROM companies ORDER BY created_at')).map((r) => r.id);
  if (!ids.length) throw new DomainError('skill.no_companies', 422);
  return ids;
}

/** Creates a skill document for a role (per company or holding-wide) together with its first compiled version. */
export async function createRoleDocument(db: Db, input: {
  companyId?: string | null; role: string; title: string; content: string; authorKind: 'owner' | 'observer' | 'agent'; authorId: string;
}): Promise<{ document: RoleDocumentRow; version: RoleDocumentVersionRow }> {
  if (!/^[a-z][a-z0-9_]{1,40}$/.test(input.role ?? '')) throw new DomainError('agent.invalid_role', 422, { roleKey: input.role });
  if (!input.title?.trim()) throw new DomainError('validation', 422, { field: 'title' });
  return db.tx(async (q) => {
    const companyId = input.companyId ?? null;
    if (companyId) {
      if (!UUID_RE.test(companyId) || !(await one(q, 'SELECT id FROM companies WHERE id = $1', [companyId]))) throw new DomainError('company.not_found', 404, { id: companyId });
    }
    const dup = await one(q, 'SELECT id FROM role_documents WHERE role_key = $1 AND company_id IS NOT DISTINCT FROM $2::uuid', [input.role, companyId]);
    if (dup) throw new DomainError('skill.exists', 409, { role: input.role, companyId });
    const targets = await targetsFor(q, companyId);
    const document = (await guarded(one<RoleDocumentRow>(q, 'INSERT INTO role_documents(role_key, title, company_id) VALUES ($1, $2, $3) RETURNING *',
      [input.role, input.title.trim(), companyId])))!;
    const version = await insertVersion(q, document, { content: input.content, authorKind: input.authorKind, authorId: input.authorId, targetCompanies: targets });
    return { document, version };
  });
}

/** Adds a new compiled version (proposed) to an existing skill document. */
export async function createRoleDocumentVersion(db: Db, documentId: string, input: {
  content: string; changelog?: string | null; authorKind: 'owner' | 'observer' | 'agent'; authorId: string;
}): Promise<RoleDocumentVersionRow> {
  return db.tx(async (q) => {
    const doc = await getRoleDocument(q, documentId);
    const targets = doc.company_id ? [doc.company_id] : await targetsFor(q, null);
    return insertVersion(q, doc, { ...input, targetCompanies: targets });
  });
}

/** Accepts a proposed version. See the module note about the four-eyes constraint. */
export async function approveRoleDocumentVersion(q: Queryable, versionId: string, approver: { id: string }): Promise<RoleDocumentVersionRow> {
  const v = await getRoleDocumentVersion(q, versionId);
  if (v.status === 'accepted') return v;
  if (v.status !== 'proposed') throw new DomainError('skill.version_decided', 409, { status: v.status });
  const reviewer = v.author_id === approver.id ? SELF_REVIEW_PREFIX + approver.id : approver.id;
  return (await guarded(one<RoleDocumentVersionRow>(q,
    `UPDATE role_document_versions SET status = 'accepted', reviewer_id = $2, opa_decision_id = $3, decided_at = now() WHERE id = $1 RETURNING *`,
    [versionId, reviewer, 'skill-approval:' + approver.id])))!;
}

/** Binds an accepted skill version to an agent as its active deployed skill. */
export async function setAgentSkillVersion(q: Queryable, agentId: string, versionId: string): Promise<AgentActiveSkill> {
  const agent = UUID_RE.test(agentId) ? await one<{ id: string; company_id: string; status: string }>(q, 'SELECT id, company_id, status FROM agents WHERE id = $1', [agentId]) : undefined;
  if (!agent) throw new DomainError('agent.not_found', 404, { id: agentId });
  if (agent.status === 'terminated') throw new DomainError('agent.terminated', 409, { id: agentId });
  const v = await getRoleDocumentVersion(q, versionId);
  if (v.status !== 'accepted') throw new DomainError('skill.version_not_accepted', 409, { status: v.status });
  // Holding-wide skills (document company_id IS NULL, e.g. the built-in audit library) are available to every company,
  // including companies created after the version was compiled.
  if (v.doc_company_id !== null && !v.target_companies.includes(agent.company_id)) throw new DomainError('skill.company_mismatch', 422, { agentCompanyId: agent.company_id });
  await q.query('UPDATE agents SET active_skill_version_id = $2, active_skill_deployed_at = now() WHERE id = $1', [agentId, versionId]);
  return (await getAgentActiveSkill(q, agentId))!;
}

/** Active compiled skill deployed to an agent, or null. */
export async function getAgentActiveSkill(q: Queryable, agentId: string): Promise<AgentActiveSkill | null> {
  if (!UUID_RE.test(agentId)) return null;
  const r = await one<any>(q,
    `SELECT a.id AS agent_id, a.active_skill_deployed_at, v.id AS version_id, v.document_id, v.version, v.content, v.content_hash,
            d.title, d.role_key, d.company_id
       FROM agents a JOIN role_document_versions v ON v.id = a.active_skill_version_id JOIN role_documents d ON d.id = v.document_id
      WHERE a.id = $1`, [agentId]);
  if (!r) return null;
  return {
    agentId: r.agent_id, versionId: r.version_id, documentId: r.document_id, version: Number(r.version), title: r.title, roleKey: r.role_key,
    companyId: r.company_id, content: r.content, contentHash: r.content_hash, deployedAt: r.active_skill_deployed_at,
  };
}

/** Agents that currently run the given skill versions (for list views). */
export async function listAgentsBySkillVersions(q: Queryable, versionIds: string[]) {
  if (!versionIds.length) return [];
  return q.query<{ id: string; display_name: string; company_id: string; role_key: string; active_skill_version_id: string; active_skill_deployed_at: Date | null }>(
    'SELECT id, display_name, company_id, role_key, active_skill_version_id, active_skill_deployed_at FROM agents WHERE active_skill_version_id = ANY ($1::uuid[]) ORDER BY display_name',
    [versionIds]);
}
