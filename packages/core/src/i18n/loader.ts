/**
 * Dictionaries & multilingual UI (Δ10). JSON dictionaries of ICU MessageFormat strings.
 * Resolution: user locale (if allowed) → portal default → fallback. Missing keys are reported.
 */
import { IntlMessageFormat } from 'intl-messageformat';

export type Dictionary = Readonly<Record<string, string>>;
export type Dictionaries = Readonly<Record<string, Dictionary>>;

export interface I18nConfig {
  dictionaries: Dictionaries;
  /** settings i18n.enabled */
  enabled: readonly string[];
  /** settings i18n.default — portal default */
  portalDefault: string;
  /** settings i18n.fallback */
  fallback: string;
  /** settings i18n.user_override */
  userOverride: boolean;
}

export interface DictionaryIssue { locale: string; key: string; problem: 'missing' | 'invalid_icu' | 'extra'; detail?: string }

/** Validates ICU syntax and key coverage against the fallback dictionary. */
export function validateDictionaries(dicts: Dictionaries, reference: string): DictionaryIssue[] {
  const issues: DictionaryIssue[] = [];
  const ref = dicts[reference];
  if (!ref) throw new Error(`reference dictionary ${reference} missing`);
  for (const [locale, dict] of Object.entries(dicts)) {
    for (const [key, msg] of Object.entries(dict)) {
      try { new IntlMessageFormat(msg, locale); } catch (e) {
        issues.push({ locale, key, problem: 'invalid_icu', detail: (e as Error).message });
      }
      if (!(key in ref)) issues.push({ locale, key, problem: 'extra' });
    }
    if (locale !== reference) for (const key of Object.keys(ref)) if (!(key in dict)) issues.push({ locale, key, problem: 'missing' });
  }
  return issues;
}

const NBSP = '\u00a0';

function group(intPart: string, sep: string): string {
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, sep);
}

/**
 * Money display; amounts are never converted on language switch.
 * ru: `1 840 000 ₽` (NBSP grouping, decimal comma); en: `RUB 1,840,000`.
 */
export function formatRub(minor: number, locale: string): string {
  if (!Number.isSafeInteger(minor)) throw new Error('minor units expected');
  const neg = minor < 0;
  const abs = Math.abs(minor);
  const int = String(Math.floor(abs / 100));
  const kop = abs % 100;
  const lang = locale.split('-')[0];
  const sign = neg ? '−' : '';
  if (lang === 'ru') {
    return `${sign}${group(int, NBSP)}${kop ? ',' + String(kop).padStart(2, '0') : ''}${NBSP}₽`;
  }
  return `${sign}RUB${NBSP}${group(int, ',')}${kop ? '.' + String(kop).padStart(2, '0') : ''}`;
}

export class I18n {
  readonly missing = new Set<string>();
  private cache = new Map<string, IntlMessageFormat>();

  constructor(private readonly cfg: I18nConfig) {
    if (!cfg.enabled.includes(cfg.portalDefault)) throw new Error('portal default must be an enabled locale');
    if (!cfg.dictionaries[cfg.fallback]) throw new Error('fallback dictionary missing');
  }

  /** Effective locale for a user: personal choice if allowed and enabled, else the portal default. */
  localeFor(userLocale?: string | null): string {
    if (this.cfg.userOverride && userLocale && this.cfg.enabled.includes(userLocale) && this.cfg.dictionaries[userLocale]) return userLocale;
    return this.cfg.portalDefault;
  }

  translator(userLocale?: string | null) {
    const locale = this.localeFor(userLocale);
    return {
      locale,
      t: (key: string, values?: Record<string, string | number>) => this.format(locale, key, values),
      money: (minor: number) => formatRub(minor, locale),
    };
  }

  format(locale: string, key: string, values?: Record<string, string | number>): string {
    const chain = [locale, this.cfg.portalDefault, this.cfg.fallback];
    for (const l of chain) {
      const msg = this.cfg.dictionaries[l]?.[key];
      if (msg === undefined) continue;
      if (l !== locale) this.missing.add(`${locale}:${key}`);
      const ck = `${l}\u0000${key}`;
      let f = this.cache.get(ck);
      if (!f) { f = new IntlMessageFormat(msg, l); this.cache.set(ck, f); }
      return String(f.format(values));
    }
    this.missing.add(`${locale}:${key}`);
    return key;
  }
}

// ── import / export for translators (CSV, XLIFF 1.2) ──

const csvCell = (s: string) => (/[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

export function exportCsv(dicts: Dictionaries, locales: readonly string[]): string {
  const keys = [...new Set(locales.flatMap((l) => Object.keys(dicts[l] ?? {})))].sort();
  const rows = [['key', ...locales], ...keys.map((k) => [k, ...locales.map((l) => dicts[l]?.[k] ?? '')])];
  return rows.map((r) => r.map(csvCell).join(',')).join('\n') + '\n';
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (ch !== '\r') cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

/** Imported strings are drafts: the owner approves them (Δ10.5). */
export function importCsv(text: string): Record<string, Record<string, string>> {
  const [header, ...rows] = parseCsv(text);
  if (!header || header[0] !== 'key') throw new Error('CSV must start with a "key" column');
  const out: Record<string, Record<string, string>> = {};
  header.slice(1).forEach((l) => (out[l] = {}));
  for (const r of rows) header.slice(1).forEach((l, i) => { const v = r[i + 1]; if (r[0] && v) out[l]![r[0]] = v; });
  return out;
}

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function exportXliff(dicts: Dictionaries, source: string, target: string): string {
  const src = dicts[source] ?? {};
  const tgt = dicts[target] ?? {};
  const units = Object.keys(src).sort().map((k) =>
    `      <trans-unit id="${xml(k)}"><source>${xml(src[k]!)}</source>${tgt[k] ? `<target>${xml(tgt[k]!)}</target>` : ''}</trans-unit>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2">\n  <file source-language="${source}" target-language="${target}" datatype="plaintext" original="uprava">\n    <body>\n${units.join('\n')}\n    </body>\n  </file>\n</xliff>\n`;
}
