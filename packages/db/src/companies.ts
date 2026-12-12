import { REPO_HOSTINGS, SettingsService, type CompanyRole, type RepoHosting } from '@uprava/core';
import { json, one, type Queryable } from './client';
import { DomainError, guarded } from './errors';
import { getSetting } from './settings';

export interface CompanyRow {
  id: string; holding_id: string; slug: string; name: string; role: CompanyRole; exec_company_id: string | null;
  autonomy_level: 'L1' | 'L2' | 'L3'; monthly_budget_minor: number; created_at: Date; updated_at: Date;
}
export interface RepoRow { id: string; company_id: string; name: string; hosting: RepoHosting; ssh_url: string; default_branch: string; protected_paths: string[]; created_at: Date }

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
  q.query<CompanyRow>('SELECT * FROM companies WHERE ($1::uuid[] IS NULL OR id = ANY($1)) ORDER BY created_at, slug', [ids ?? null]);

export async function getCompany(q: Queryable, id: string): Promise<CompanyRow> {
  const r = await one<CompanyRow>(q, 'SELECT * FROM companies WHERE id = $1', [id]).catch(() => undefined);
  if (!r) throw new DomainError('company.not_found', 404, { id });
  return r;
}

export async function updateCompany(q: Queryable, id: string, p: { name?: string; execCompanyId?: string }): Promise<CompanyRow> {
  await getCompany(q, id);
  return (await one<CompanyRow>(q, `UPDATE companies SET name = coalesce($2, name), exec_company_id = coalesce($3, exec_company_id) WHERE id = $1 RETURNING *`,
    [id, p.name ?? null, p.execCompanyId ?? null]))!;
}

const SSH = /^(ssh:\/\/[^\s@]+@[^\s/]+(:\d+)?\/\S+|git@[^\s:]+:\S+)$/;

/** Per-repo hosting (Δ8.7); default from `repo.hosting.default` for the company; SSH URLs only. */
export async function createRepository(q: Queryable, r: { companyId: string; name: string; hosting?: string; sshUrl: string }): Promise<RepoRow> {
  await getCompany(q, r.companyId);
  if (!SSH.test(r.sshUrl ?? '')) throw new DomainError('repo.ssh_required', 422, { sshUrl: r.sshUrl });
  const hosting = r.hosting ?? await getSetting<string>(q, 'repo.hosting.default', { companyId: r.companyId });
  if (!REPO_HOSTINGS.includes(hosting as RepoHosting)) throw new DomainError('repo.invalid_hosting', 422, { hosting, allowed: REPO_HOSTINGS });
  return (await guarded(one<RepoRow>(q, `INSERT INTO repositories(company_id, name, hosting, ssh_url) VALUES ($1,$2,$3,$4) RETURNING *`,
    [r.companyId, r.name, hosting, r.sshUrl])))!;
}

export const listRepositories = (q: Queryable, companyId?: string) =>
  q.query<RepoRow>('SELECT * FROM repositories WHERE ($1::uuid IS NULL OR company_id = $1) ORDER BY name', [companyId ?? null]);

export async function updateRepository(q: Queryable, id: string, p: { hosting?: string; sshUrl?: string }): Promise<RepoRow> {
  if (p.sshUrl !== undefined && !SSH.test(p.sshUrl)) throw new DomainError('repo.ssh_required', 422, { sshUrl: p.sshUrl });
  if (p.hosting !== undefined && !REPO_HOSTINGS.includes(p.hosting as RepoHosting)) throw new DomainError('repo.invalid_hosting', 422, { hosting: p.hosting });
  const r = await one<RepoRow>(q, 'UPDATE repositories SET hosting = coalesce($2::repo_hosting, hosting), ssh_url = coalesce($3, ssh_url) WHERE id = $1 RETURNING *',
    [id, p.hosting ?? null, p.sshUrl ?? null]);
  if (!r) throw new DomainError('repo.not_found', 404, { id });
  return r;
}
