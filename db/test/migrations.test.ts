import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { settingsSeedSql } from '../../packages/core/src/settings/seed';

const dir = new URL('../migrations/', import.meta.url);
let db: PGlite;

async function fails(sql: string, re: RegExp) {
  await expect(db.exec(sql)).rejects.toThrow(re);
}

beforeAll(async () => {
  db = new PGlite();
  await db.exec(readFileSync(new URL('../roles.sql', import.meta.url), 'utf8'));
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) await db.exec(readFileSync(new URL(f, dir), 'utf8'));
  await db.exec(`
    SET search_path TO uprava, public;
    INSERT INTO holdings(id, name) VALUES ('00000000-0000-0000-0000-000000000001', 'Вега');
    INSERT INTO people(id, holding_id, display_name, is_owner) VALUES ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-000000000001', 'Михаил', true);
    INSERT INTO companies(id, holding_id, slug, name, role, monthly_budget_minor)
      VALUES ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-000000000001', 'a', 'Компания A', 'operating', 30000000);
  `);
}, 60_000);

describe('001_init.sql', () => {
  it('seed file is in sync with the TS registry', () => {
    expect(readFileSync(new URL('002_settings_seed.sql', dir), 'utf8')).toBe(settingsSeedSql());
  });

  it('settings are seeded; budget.month has no default', async () => {
    const r = await db.query<{ default_value: unknown }>(`SELECT default_value FROM uprava.system_settings WHERE key = 'budget.month'`);
    expect(r.rows[0]?.default_value).toBeNull();
    const t = await db.query<{ default_value: unknown }>(`SELECT default_value FROM uprava.system_settings WHERE key = 'confirm.two_tap.window'`);
    expect(t.rows[0]?.default_value).toBe(60);
  });

  it('audit_log is append-only with a hash chain', async () => {
    await db.exec(`INSERT INTO uprava.audit_log(actor_kind, actor_id, action, object_type) VALUES ('owner','m','card.approve','decision_card'), ('agent','a1','tool.call','tool')`);
    const r = await db.query<{ prev_hash: string; hash: string }>(`SELECT prev_hash, hash FROM uprava.audit_log ORDER BY id`);
    expect(r.rows[0]!.prev_hash).toBe('0'.repeat(64));
    expect(r.rows[1]!.prev_hash).toBe(r.rows[0]!.hash);
    await fails(`UPDATE uprava.audit_log SET action = 'x'`, /append-only/);
    await fails(`DELETE FROM uprava.audit_log`, /append-only/);
    await fails(`TRUNCATE uprava.audit_log`, /append-only/);
  });

  it('uprava_app role cannot update or delete audit rows (REVOKE layer)', async () => {
    await db.exec(`SET ROLE uprava_app`);
    try {
      await db.exec(`INSERT INTO uprava.audit_log(actor_kind, actor_id, action, object_type) VALUES ('system','s','x','y')`);
      await fails(`UPDATE uprava.audit_log SET action = 'x'`, /permission denied/);
      await fails(`DELETE FROM uprava.companies`, /permission denied/);
    } finally {
      await db.exec(`RESET ROLE`);
    }
  });

  it('repositories need a hosting enum value and an SSH url', async () => {
    const ins = (h: string, url: string) => `INSERT INTO uprava.repositories(company_id, name, hosting, ssh_url) VALUES ('00000000-0000-0000-0000-0000000000c1', '${h}-${Math.random()}', '${h}', '${url}')`;
    await db.exec(ins('gitflic', 'git@gitflic.ru:vega/uprava.git'));
    await db.exec(ins('github', 'git@github.com:x/y.git'));
    await db.exec(ins('gitlab', 'ssh://git@gitlab.corp:2222/x/y.git'));
    await fails(ins('bitbucket', 'git@b.org:x.git'), /invalid input value for enum/);
    await fails(ins('github', 'https://github.com/x/y.git'), /check constraint/);
  });

  it('005: forges (self-hosted need a base URL) and model providers (secret_ref only, several per type)', async () => {
    const ins = (h: string, url: string, base: string | null) => `INSERT INTO uprava.repositories(company_id, name, hosting, ssh_url, forge_base_url) VALUES ('00000000-0000-0000-0000-0000000000c1', '${h}-${Math.random()}', '${h}', '${url}', ${base ? `'${base}'` : 'NULL'})`;
    await db.exec(ins('gitflic_cloud', 'git@gitflic.ru:vega/u.git', null));
    await db.exec(ins('gitflic_self_hosted', 'git@git.vega.local:vega/u.git', 'https://git.vega.local'));
    await db.exec(ins('gitlab_self_hosted', 'git@gitlab.corp:x/y.git', 'https://gitlab.corp'));
    await fails(ins('gitflic_self_hosted', 'git@git.vega.local:vega/u.git', null), /check constraint/);
    await fails(ins('gitlab_self_hosted', 'git@gitlab.corp:x/y.git', 'ftp://gitlab.corp'), /check constraint/);
    const prov = (slug: string, type: string, auth: string, extra = '') => `INSERT INTO uprava.model_providers(slug, name, provider_type, auth_mode${extra ? ', base_url, secret_ref' : ''}) VALUES ('${slug}', '${slug}', '${type}', '${auth}'${extra})`;
    await db.exec(prov('grok-a', 'grok_build', 'subscription'));
    await db.exec(prov('grok-b', 'grok_build', 'cli_profile'));
    await fails(prov('grok-a', 'grok_build', 'subscription'), /duplicate key/);
    await fails(prov('oai', 'openai_compatible', 'subscription'), /check constraint/);
    await fails(prov('claude-k', 'claude', 'api_key'), /check constraint/);
    await db.exec(prov('oai-1', 'openai_compatible', 'api_key', `, 'https://x/v1', 'vault://x'`));
    await fails(prov('mist', 'mistral', 'api_key', `, NULL, 'vault://x'`), /check constraint/);
  });

  it('company needs a monthly budget (no global default)', async () => {
    await fails(`INSERT INTO uprava.companies(holding_id, slug, name, role) VALUES ('00000000-0000-0000-0000-000000000001','b','B','operating')`, /null value/);
  });

  it('decision card params are frozen; L3 and rules require a card; no global star', async () => {
    await db.exec(`INSERT INTO uprava.decision_cards(id, code, card_type, company_id, action_class, params, params_hash, opaque_token_hash, expires_at, created_by_kind, created_by_id)
      VALUES ('00000000-0000-0000-0000-0000000000d1','D-0001','money.spend','00000000-0000-0000-0000-0000000000c1','spend.over_limit','{"a":1}','${'a'.repeat(64)}','tok1', now() + interval '12 hours','agent','a1')`);
    await fails(`UPDATE uprava.decision_cards SET params = '{"a":2}' WHERE code = 'D-0001'`, /immutable/);
    await db.exec(`UPDATE uprava.decision_cards SET status = 'REJECTED' WHERE code = 'D-0001'`);
    await fails(`UPDATE uprava.decision_cards SET status = 'APPROVED' WHERE code = 'D-0001'`, /final/);
    await fails(`INSERT INTO uprava.autonomy_assignments(company_id, action_class, level) VALUES ('00000000-0000-0000-0000-0000000000c1','merge','L3')`, /l3_requires_card/);
    await fails(`INSERT INTO uprava.always_allow_rules(company_id, action_type, created_by_card_id, expires_at, remind_at) VALUES ('00000000-0000-0000-0000-0000000000c1','payment.*','00000000-0000-0000-0000-0000000000d1', now() + interval '90 days', now() + interval '83 days')`, /check constraint/);
    await db.exec(`INSERT INTO uprava.always_allow_rules(company_id, action_type, created_by_card_id, expires_at, remind_at) VALUES ('00000000-0000-0000-0000-0000000000c1','sales.outbound','00000000-0000-0000-0000-0000000000d1', now() + interval '90 days', now() + interval '83 days')`);
  });

  it('ledger is double-entry, never negative for a subaccount, and append-only', async () => {
    await db.exec(`
      INSERT INTO uprava.treasury_accounts(id, holding_id, kind, company_id, name) VALUES
        ('00000000-0000-0000-0000-0000000000e1','00000000-0000-0000-0000-000000000001','company_subaccount','00000000-0000-0000-0000-0000000000c1','Субсчёт A');
      INSERT INTO uprava.treasury_accounts(id, holding_id, kind, name, allow_negative) VALUES
        ('00000000-0000-0000-0000-0000000000e2','00000000-0000-0000-0000-000000000001','psp_clearing','Т-Банк', true);`);
    await db.exec(`BEGIN;
      INSERT INTO uprava.transactions(id, idempotency_key, kind) VALUES ('00000000-0000-0000-0000-0000000000f1','pay-1','client_payment');
      INSERT INTO uprava.ledger_entries(transaction_id, account_id, amount_minor) VALUES
        ('00000000-0000-0000-0000-0000000000f1','00000000-0000-0000-0000-0000000000e1', 100000),
        ('00000000-0000-0000-0000-0000000000f1','00000000-0000-0000-0000-0000000000e2', -100000);
      COMMIT;`);
    await fails(`BEGIN;
      INSERT INTO uprava.transactions(id, idempotency_key, kind) VALUES ('00000000-0000-0000-0000-0000000000f2','bad-1','spend');
      INSERT INTO uprava.ledger_entries(transaction_id, account_id, amount_minor) VALUES ('00000000-0000-0000-0000-0000000000f2','00000000-0000-0000-0000-0000000000e1', -5);
      COMMIT;`, /unbalanced/);
    await db.exec('ROLLBACK').catch(() => undefined);
    await fails(`BEGIN;
      INSERT INTO uprava.transactions(id, idempotency_key, kind) VALUES ('00000000-0000-0000-0000-0000000000f3','bad-2','spend');
      INSERT INTO uprava.ledger_entries(transaction_id, account_id, amount_minor) VALUES
        ('00000000-0000-0000-0000-0000000000f3','00000000-0000-0000-0000-0000000000e1', -100001),
        ('00000000-0000-0000-0000-0000000000f3','00000000-0000-0000-0000-0000000000e2', 100001);
      COMMIT;`, /negative/);
    await db.exec('ROLLBACK').catch(() => undefined);
    await fails(`INSERT INTO uprava.transactions(idempotency_key, kind) VALUES ('pay-1','client_payment')`, /duplicate key/);
    await fails(`UPDATE uprava.ledger_entries SET amount_minor = 1`, /append-only/);
  });

  it('per-company override only for company-scoped settings; risk raise needs a card in history', async () => {
    await db.exec(`INSERT INTO uprava.company_setting_overrides(company_id, key, value) VALUES ('00000000-0000-0000-0000-0000000000c1','ratio.threshold','2000')`);
    await fails(`INSERT INTO uprava.company_setting_overrides(company_id, key, value) VALUES ('00000000-0000-0000-0000-0000000000c1','payments.daily','1')`, /cannot be overridden/);
    await fails(`INSERT INTO uprava.setting_change_history(key, scope, old_value, new_value, raises_risk, actor_id, via) VALUES ('payments.daily','global','1','2', true, '00000000-0000-0000-0000-0000000000a1','web')`, /risk_raise_needs_card/);
  });

  it('i18n: one default locale, entries audited, approved needs approver', async () => {
    await db.exec(`INSERT INTO uprava.i18n_dictionaries(locale, name, is_enabled, is_default) VALUES ('ru','Русский',true,true), ('en','English',true,false)`);
    await fails(`UPDATE uprava.i18n_dictionaries SET is_default = true WHERE locale = 'en'`, /duplicate key/);
    await db.exec(`INSERT INTO uprava.i18n_entries(locale, key, message, drafted_by) VALUES ('en','nav.monitor','Monitor','agent:translator')`);
    await fails(`UPDATE uprava.i18n_entries SET status = 'approved' WHERE key = 'nav.monitor'`, /approved_has_approver/);
    await db.exec(`UPDATE uprava.i18n_entries SET status = 'approved', approved_by = '00000000-0000-0000-0000-0000000000a1' WHERE key = 'nav.monitor'`);
    const a = await db.query<{ new_status: string }>(`SELECT new_status FROM uprava.i18n_audit WHERE key = 'nav.monitor' ORDER BY id`);
    expect(a.rows.map((r) => r.new_status)).toEqual(['draft', 'approved']);
  });

  it('role-doc versions: author is not approver, targets required, content immutable; constitution needs a card', async () => {
    await db.exec(`INSERT INTO uprava.role_documents(id, role_key, title) VALUES ('00000000-0000-0000-0000-0000000000b1','cto','CTO')`);
    const v = (id: string, ver: number, extra = '') => `INSERT INTO uprava.role_document_versions(id, document_id, version, content, content_hash, target_companies, target_roles, author_kind, author_id${extra ? ', reviewer_id' : ''})
      VALUES ('${id}','00000000-0000-0000-0000-0000000000b1', ${ver}, 'text', '${'b'.repeat(64)}', ARRAY['00000000-0000-0000-0000-0000000000c1']::uuid[], ARRAY['cto'], 'agent', 'a1'${extra ? `, '${extra}'` : ''})`;
    await fails(v('00000000-0000-0000-0000-000000000101', 1, 'a1'), /author_not_final_approver/);
    await db.exec(v('00000000-0000-0000-0000-000000000102', 2));
    await fails(`UPDATE uprava.role_document_versions SET content = 'wider' WHERE version = 2`, /immutable/);
    await fails(`UPDATE uprava.role_document_versions SET status = 'accepted', reviewer_id = 'a2' WHERE version = 2`, /accepted_has_review/);
    await fails(`INSERT INTO uprava.constitution_versions(holding_id, version, content, content_hash, status) VALUES ('00000000-0000-0000-0000-000000000001', 1, 'c', '${'c'.repeat(64)}', 'accepted')`, /constitution_card/);
  });
});
