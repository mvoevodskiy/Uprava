/** Dictionaries (Δ10): agent drafts → owner approval; UI reads approved text only; every change audited by trigger. */
import { exportCsv, exportXliff, importCsv, IntlMessageFormatCheck, type Dictionaries } from './i18n-helpers';
import { one, type Queryable } from './client';
import { DomainError, guarded } from './errors';

export interface LanguageRow { locale: string; name: string; is_enabled: boolean; is_default: boolean }
export interface EntryRow { locale: string; key: string; message: string; approved_message: string | null; status: 'draft' | 'approved' | 'rejected'; drafted_by: string; approved_by: string | null; version: number; updated_at: Date }

export const listLanguages = (q: Queryable) => q.query<LanguageRow>('SELECT locale, name, is_enabled, is_default FROM i18n_dictionaries ORDER BY is_default DESC, locale');

export async function upsertLanguage(q: Queryable, l: { locale: string; name?: string; enabled?: boolean; isDefault?: boolean }): Promise<LanguageRow> {
  if (l.isDefault && l.enabled === false) throw new DomainError('i18n.default_must_be_enabled', 422, { locale: l.locale });
  if (l.isDefault) await q.query('UPDATE i18n_dictionaries SET is_default = false WHERE is_default AND locale <> $1', [l.locale]);
  const r = await guarded(one<LanguageRow>(q, `INSERT INTO i18n_dictionaries(locale, name, is_enabled, is_default) VALUES ($1, coalesce($2, $1), coalesce($3, false), coalesce($4, false))
    ON CONFLICT (locale) DO UPDATE SET name = coalesce($2, i18n_dictionaries.name), is_enabled = coalesce($3, i18n_dictionaries.is_enabled),
      is_default = coalesce($4, i18n_dictionaries.is_default) RETURNING locale, name, is_enabled, is_default`,
  [l.locale, l.name ?? null, (l.isDefault ? (l.enabled ?? true) : l.enabled) ?? null, l.isDefault ?? null]));
  if (r!.is_default) {
    await q.query(`UPDATE system_settings SET value = to_jsonb($1::text), updated_at = now() WHERE key = 'i18n.default'`, [l.locale]);
  }
  const enabled = (await q.query<{ locale: string }>('SELECT locale FROM i18n_dictionaries WHERE is_enabled ORDER BY locale')).map((x) => x.locale);
  await q.query(`UPDATE system_settings SET value = to_jsonb($1::text[]), updated_at = now() WHERE key = 'i18n.enabled'`, [enabled]);
  return r!;
}

export async function portalDefault(q: Queryable): Promise<string> {
  return (await one<{ locale: string }>(q, 'SELECT locale FROM i18n_dictionaries WHERE is_default'))?.locale ?? 'ru';
}

export async function setUserLanguage(q: Queryable, personId: string, locale: string | null): Promise<void> {
  if (locale !== null) {
    const l = await one<LanguageRow>(q, 'SELECT * FROM i18n_dictionaries WHERE locale = $1', [locale]);
    if (!l?.is_enabled) throw new DomainError('i18n.language_not_enabled', 422, { locale });
  }
  await q.query('UPDATE people SET locale = $2 WHERE id = $1', [personId, locale]);
}

export const listEntries = (q: Queryable, f: { locale?: string; status?: string } = {}) =>
  q.query<EntryRow>(`SELECT * FROM i18n_entries WHERE ($1::text IS NULL OR locale = $1) AND ($2::i18n_entry_status IS NULL OR status = $2) ORDER BY locale, key`,
    [f.locale ?? null, f.status ?? null]);

/** Draft (by an agent or the owner). The approved text keeps showing until the new draft is approved. */
export async function draftEntry(q: Queryable, e: { locale: string; key: string; message: string; draftedBy: string }): Promise<EntryRow> {
  const err = IntlMessageFormatCheck(e.message, e.locale);
  if (err) throw new DomainError('i18n.invalid_icu', 422, { key: e.key, message: err });
  const lang = await one(q, 'SELECT 1 FROM i18n_dictionaries WHERE locale = $1', [e.locale]);
  if (!lang) throw new DomainError('i18n.language_not_found', 404, { locale: e.locale });
  return (await guarded(one<EntryRow>(q, `INSERT INTO i18n_entries(locale, key, message, drafted_by) VALUES ($1,$2,$3,$4)
    ON CONFLICT (locale, key) DO UPDATE SET message = EXCLUDED.message, drafted_by = EXCLUDED.drafted_by, status = 'draft',
      approved_by = NULL, version = i18n_entries.version + 1, updated_at = now() RETURNING *`, [e.locale, e.key, e.message, e.draftedBy])))!;
}

export async function decideEntry(q: Queryable, locale: string, key: string, approve: boolean, ownerId: string): Promise<EntryRow> {
  const r = await one<EntryRow>(q, approve
    ? `UPDATE i18n_entries SET status = 'approved', approved_by = $3, approved_message = message, updated_at = now() WHERE locale = $1 AND key = $2 AND status = 'draft' RETURNING *`
    : `UPDATE i18n_entries SET status = 'rejected', approved_by = NULL, updated_at = now() WHERE locale = $1 AND key = $2 AND status = 'draft' RETURNING *`,
  approve ? [locale, key, ownerId] : [locale, key]);
  if (!r) throw new DomainError('i18n.no_draft', 404, { locale, key });
  return r;
}

export async function dictionary(q: Queryable, locale: string): Promise<Record<string, string>> {
  const rows = await q.query<{ key: string; approved_message: string }>('SELECT key, approved_message FROM i18n_entries WHERE locale = $1 AND approved_message IS NOT NULL ORDER BY key', [locale]);
  return Object.fromEntries(rows.map((r) => [r.key, r.approved_message]));
}

export const i18nAudit = (q: Queryable, f: { locale?: string; key?: string } = {}) =>
  q.query<{ id: number; locale: string; key: string; old_message: string | null; new_message: string | null; old_status: string | null; new_status: string; actor: string; changed_at: Date }>(
    'SELECT * FROM i18n_audit WHERE ($1::text IS NULL OR locale = $1) AND ($2::text IS NULL OR key = $2) ORDER BY id', [f.locale ?? null, f.key ?? null]);

export type ExportFormat = 'json' | 'csv' | 'xliff';

export async function exportDictionaries(q: Queryable, format: ExportFormat, locales: string[], source = 'ru'): Promise<string> {
  const dicts: Record<string, Record<string, string>> = {};
  for (const l of new Set([...locales, source])) dicts[l] = await dictionary(q, l);
  if (format === 'json') return JSON.stringify(Object.fromEntries(locales.map((l) => [l, dicts[l]])), null, 2);
  if (format === 'csv') return exportCsv(dicts as Dictionaries, locales);
  const target = locales.find((l) => l !== source);
  if (!target) throw new DomainError('i18n.xliff_target_required', 422);
  return exportXliff(dicts as Dictionaries, source, target);
}

const unxml = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');

export function parseXliff(text: string): { target: string; entries: Record<string, string> } {
  const target = /target-language="([^"]+)"/.exec(text)?.[1];
  if (!target) throw new DomainError('i18n.xliff_invalid', 422);
  const entries: Record<string, string> = {};
  for (const m of text.matchAll(/<trans-unit id="([^"]+)">[\s\S]*?(?:<target>([\s\S]*?)<\/target>)?\s*<\/trans-unit>/g)) {
    if (m[2] !== undefined) entries[unxml(m[1]!)] = unxml(m[2]);
  }
  return { target, entries };
}

/** Imported strings become drafts for owner approval. */
export async function importDictionaries(q: Queryable, format: ExportFormat, text: string, draftedBy: string): Promise<{ drafted: number }> {
  let byLocale: Record<string, Record<string, string>>;
  try {
    if (format === 'json') byLocale = JSON.parse(text);
    else if (format === 'csv') byLocale = importCsv(text);
    else { const x = parseXliff(text); byLocale = { [x.target]: x.entries }; }
  } catch (e) {
    if (e instanceof DomainError) throw e;
    throw new DomainError('i18n.import_invalid', 422, { message: (e as Error).message });
  }
  let drafted = 0;
  for (const [locale, entries] of Object.entries(byLocale)) {
    const current = await dictionary(q, locale);
    for (const [key, message] of Object.entries(entries)) {
      if (current[key] === message) continue; // unchanged approved text stays approved
      await draftEntry(q, { locale, key, message, draftedBy });
      drafted++;
    }
  }
  return { drafted };
}

/** Base UI dictionaries shipped with the code: drafted by `system:bootstrap`, approved by the owner at bootstrap. Fills gaps and refreshes untouched bootstrap entries. */
export async function seedBaseDictionaries(q: Queryable, dicts: Record<string, Record<string, string>>, ownerId: string): Promise<number> {
  let n = 0;
  for (const [locale, dict] of Object.entries(dicts)) {
    const rows = await q.query<{ key: string; approved_message: string | null; drafted_by: string | null; status: string }>(
      `SELECT key, approved_message, drafted_by, status FROM i18n_entries WHERE locale = $1`,
      [locale],
    );
    const byKey = new Map(rows.map((r) => [r.key, r]));
    for (const [key, message] of Object.entries(dict)) {
      const cur = byKey.get(key);
      if (cur && cur.approved_message !== null) {
        if (cur.drafted_by !== 'system:bootstrap' || cur.status !== 'approved' || cur.approved_message === message) continue;
      }
      await draftEntry(q, { locale, key, message, draftedBy: 'system:bootstrap' });
      await decideEntry(q, locale, key, true, ownerId);
      n++;
    }
  }
  return n;
}
