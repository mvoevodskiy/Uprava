import { FORGE_REQUIRES_BASE_URL, REPO_HOSTINGS, SettingsService, parseForgeBaseUrl, type CompanyRole, type RepoHosting } from '@uprava/core';
import { json, one, type Queryable } from './client';
import { DomainError, guarded } from './errors';
import { getSetting } from './settings';

export interface CompanyRow {
  id: string; holding_id: string; slug: string; name: string; role: CompanyRole; exec_company_id: string | null;
  autonomy_level: 'L1' | 'L2' | 'L3'; monthly_budget_minor: number; created_at: Date; updated_at: Date; archived_at?: Date | null;
  goal?: string | null; strategy?: string | null; product_url?: string | null; status?: 'active' | 'paused' | 'archived';
}
export interface RepoRow { id: string; company_id: string; name: string; hosting: RepoHosting; ssh_url: string; forge_base_url: string | null; default_branch: string; protected_paths: string[]; created_at: Date }

export interface NewCompany { holdingId: string; slug: string; name: string; role: CompanyRole; monthlyBudgetMinor?: number | null }

/** New-company wizard (Δ8.6): monthly budget is required, there is no global default. Also opens the subaccount. */
export async function createCompany(q: Queryable, c: NewCompany): Promise<CompanyRow> {
  const missing = SettingsService.missingForCompanyCreate({ 'budget.month': c.monthlyBudgetMinor ?? undefined });
  if (missing.length) throw new DomainError('company.budget_required', 422, { missing });
  if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(c.slug)) throw new DomainError('company.invalid_slug', 422, { slug: c.slug });
  if (c.role !== 'operating' && c.role !== 'shared') throw new DomainError('company.invalid_role', 422, { role: c.role });
  const row = await guarded(one<CompanyRow>(q, `INSERT INTO companies(holding_id, slug, name, role, monthly_budget_minor)
      VALUES ($1,$2,$3,$4,$5) RETURNING *`, [c.holdingId, c.slug, c.name, c.role, c.monthlyBudgetMinor]));
  await q.query(`INSERT INTO company_setting_overrides(company_id, key, value) VALUES ($1, 'budget.month', $2::jsonb)`, [row!.id, json(c.monthlyBudgetMinor)]);
  await q.query(`INSERT INTO treasury_accounts(holding_id, kind, company_id, name) VALUES ($1, 'company_subaccount', $2, $3)`, [c.holdingId, row!.id, `Субсчёт ${c.name}`]);
  return row!;
}

export const listCompanies = (q: Queryable, ids?: string[]) =>
  q.query<CompanyRow>('SELECT * FROM companies WHERE ($1::uuid[] IS NULL OR id = ANY($1)) AND ($2::boolean OR archived_at IS NULL) ORDER BY created_at, slug', [ids ?? null, false]);

export const listCompaniesAll = (q: Queryable, ids?: string[]) =>
  q.query<CompanyRow>('SELECT * FROM companies WHERE ($1::uuid[] IS NULL OR id = ANY($1)) ORDER BY created_at, slug', [ids ?? null]);

export async function getCompany(q: Queryable, id: string): Promise<CompanyRow> {
  const r = await one<CompanyRow>(q, 'SELECT * FROM companies WHERE id = $1', [id]).catch(() => undefined);
  if (!r) throw new DomainError('company.not_found', 404, { id });
  return r;
}

export type CompanyStatus = 'active' | 'paused' | 'archived';
export const COMPANY_STATUSES: CompanyStatus[] = ['active', 'paused', 'archived'];

/**
 * Updates company fields. `status` and `archived` are kept consistent by the DB trigger (migration 015):
 * archived_at IS NOT NULL iff status = 'archived'. Text fields accept null to clear them.
 */
export async function updateCompany(q: Queryable, id: string, p: {
  name?: string; execCompanyId?: string; archived?: boolean; status?: CompanyStatus;
  goal?: string | null; strategy?: string | null; productUrl?: string | null; monthlyBudgetMinor?: number;
}): Promise<CompanyRow> {
  await getCompany(q, id);
  if (p.status !== undefined && !COMPANY_STATUSES.includes(p.status)) throw new DomainError('validation', 422, { field: 'status', allowed: COMPANY_STATUSES });
  if (p.monthlyBudgetMinor !== undefined && (!Number.isSafeInteger(p.monthlyBudgetMinor) || p.monthlyBudgetMinor <= 0)) throw new DomainError('validation', 422, { field: 'monthlyBudgetMinor' });
  if (p.productUrl) {
    try { const u = new URL(p.productUrl); if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('proto'); }
    catch { throw new DomainError('validation', 422, { field: 'productUrl', message: 'http(s) URL expected' }); }
  }
  // archived flag wins over status when both are given.
  let status = p.status ?? null;
  let archived: boolean | null = p.archived ?? null;
  if (archived === null && status !== null) archived = status === 'archived';
  if (archived !== null && status === null && archived) status = 'archived';
  const row = (await guarded(one<CompanyRow>(q, `UPDATE companies SET name = coalesce($2, name), exec_company_id = coalesce($3, exec_company_id),
      archived_at = CASE WHEN $4::boolean IS NULL THEN archived_at WHEN $4 THEN coalesce(archived_at, now()) ELSE NULL END,
      status = CASE WHEN $5::text IS NOT NULL THEN $5 WHEN $4::boolean = false AND status = 'archived' THEN 'active' ELSE status END,
      goal = CASE WHEN $6::boolean THEN $7 ELSE goal END,
      strategy = CASE WHEN $8::boolean THEN $9 ELSE strategy END,
      product_url = CASE WHEN $10::boolean THEN $11 ELSE product_url END,
      monthly_budget_minor = coalesce($12, monthly_budget_minor)
      WHERE id = $1 RETURNING *`,
    [id, p.name ?? null, p.execCompanyId ?? null, archived, status,
      p.goal !== undefined, p.goal ?? null, p.strategy !== undefined, p.strategy ?? null, p.productUrl !== undefined, p.productUrl ?? null,
      p.monthlyBudgetMinor ?? null])))!;
  if (p.monthlyBudgetMinor !== undefined) {
    await q.query(`INSERT INTO company_setting_overrides(company_id, key, value) VALUES ($1, 'budget.month', $2::jsonb)
      ON CONFLICT (company_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [row.id, json(p.monthlyBudgetMinor)]);
  }
  return row;
}

const SSH = /^(ssh:\/\/[^\s@]+@[^\s/]+(:\d+)?\/\S+|git@[^\s:]+:\S+)$/;

/** Host part of an SSH URL (ssh://git@host:port/… or git@host:…). */
function sshHost(u: string): string { const m = u.match(/^ssh:\/\/[^@]+@([^\s/:]+)/) ?? u.match(/^git@([^\s:]+):/); return (m?.[1] ?? '').toLowerCase(); }

/** Forge checks: known value, base URL required for self-hosted forges, SSH host must match the base URL host. */
function checkForge(hosting: string, sshUrl: string, baseUrl: string | null | undefined): string | null {
  if (!REPO_HOSTINGS.includes(hosting as RepoHosting)) throw new DomainError('repo.invalid_hosting', 422, { hosting, allowed: REPO_HOSTINGS });
  if (baseUrl) {
    const p = parseForgeBaseUrl(baseUrl);
    if (!p) throw new DomainError('repo.invalid_base_url', 422, { baseUrl });
    if (sshHost(sshUrl) !== p.host) throw new DomainError('repo.host_mismatch', 422, { sshHost: sshHost(sshUrl), baseHost: p.host });
    return p.url;
  }
  if (FORGE_REQUIRES_BASE_URL.includes(hosting as RepoHosting)) throw new DomainError('repo.base_url_required', 422, { hosting });
  return null;
}

/** Per-repo hosting (Δ8.7 + forges 2026-12-12); default from `repo.hosting.default` for the company; SSH URLs only. */
export async function createRepository(q: Queryable, r: { companyId: string; name: string; hosting?: string; sshUrl: string; baseUrl?: string | null }): Promise<RepoRow> {
  await getCompany(q, r.companyId);
  if (!SSH.test(r.sshUrl ?? '')) throw new DomainError('repo.ssh_required', 422, { sshUrl: r.sshUrl });
  const hosting = r.hosting ?? await getSetting<string>(q, 'repo.hosting.default', { companyId: r.companyId });
  const base = checkForge(hosting, r.sshUrl, r.baseUrl);
  return (await guarded(one<RepoRow>(q, `INSERT INTO repositories(company_id, name, hosting, ssh_url, forge_base_url) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    [r.companyId, r.name, hosting, r.sshUrl, base])))!;
}

export const listRepositories = (q: Queryable, companyId?: string) =>
  q.query<RepoRow>('SELECT * FROM repositories WHERE ($1::uuid IS NULL OR company_id = $1) ORDER BY name', [companyId ?? null]);

export async function updateRepository(q: Queryable, id: string, p: { hosting?: string; sshUrl?: string; baseUrl?: string | null }): Promise<RepoRow> {
  if (p.sshUrl !== undefined && !SSH.test(p.sshUrl)) throw new DomainError('repo.ssh_required', 422, { sshUrl: p.sshUrl });
  const cur = await one<RepoRow>(q, 'SELECT * FROM repositories WHERE id = $1', [id]).catch(() => undefined);
  if (!cur) throw new DomainError('repo.not_found', 404, { id });
  const hosting = p.hosting ?? cur.hosting;
  const sshUrl = p.sshUrl ?? cur.ssh_url;
  const base = checkForge(hosting, sshUrl, p.baseUrl === undefined ? cur.forge_base_url : p.baseUrl);
  return (await guarded(one<RepoRow>(q, 'UPDATE repositories SET hosting = $2::repo_hosting, ssh_url = $3, forge_base_url = $4 WHERE id = $1 RETURNING *', [id, hosting, sshUrl, base])))!;
}
