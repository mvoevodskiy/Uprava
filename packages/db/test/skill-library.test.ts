import { beforeAll, describe, expect, it } from 'vitest';
import {
  AUDIT_SKILL_LIBRARY, LIBRARY_AUTHOR, bootstrapHolding, createCompany, createPgliteDb, ensureSkillLibrary, migrate, type Db,
} from '../src/index';

const EXPECTED_KEYS = ['qa-product-audit', 'ba-spec-audit', 'dev-code-audit', 'infosec-app-audit'];
// The forbidden acknowledgement word, as a standalone word in any case (Cyrillic and Latin).
const WORDS = [String.fromCharCode(0x43e, 0x43a), 'o' + 'k', String.fromCharCode(0x43e, 0x43a, 0x435, 0x439), 'o' + 'kay'];
const FORBIDDEN = new RegExp('(?<![\\p{L}\\p{N}_-])(' + WORDS.join('|') + ')(?![\\p{L}\\p{N}_-])', 'iu');

let db: Db;
let holdingId: string;

beforeAll(async () => {
  db = await createPgliteDb();
  await migrate(db, { withRoles: true });
  ({ holdingId } = await bootstrapHolding(db, { holdingName: 'H', ownerName: 'O' }));
}, 60_000);

const versionCount = async () => (await db.query<{ n: string }>(
  'SELECT count(*)::text AS n FROM role_documents d JOIN role_document_versions v ON v.document_id = d.id WHERE d.role_key = ANY($1::text[])',
  [EXPECTED_KEYS],
))[0]!.n;

describe('built-in audit skill library', () => {
  it('contains exactly the four audit skills with unique keys and non-empty titles', () => {
    expect(AUDIT_SKILL_LIBRARY.map((s) => s.key)).toEqual(EXPECTED_KEYS);
    expect(new Set(AUDIT_SKILL_LIBRARY.map((s) => s.key)).size).toBe(4);
    for (const s of AUDIT_SKILL_LIBRARY) {
      expect(s.title.trim().length).toBeGreaterThan(0);
      expect(s.content.trim().length).toBeGreaterThan(500);
    }
  });

  it('every skill has the common audit structure (purpose, procedure, priorities, report format, rules)', () => {
    for (const s of AUDIT_SKILL_LIBRARY) {
      expect(s.content.startsWith('# ')).toBe(true);
      expect(s.content).toContain('(' + s.key + ')');
      for (const section of ['## Назначение', '## Порядок работы', '## Формат отчёта', '## Правила']) {
        expect(s.content, s.key + ': ' + section).toContain(section);
      }
      for (const p of ['P0', 'P1', 'P2', 'P3']) expect(s.content, s.key + ': ' + p).toContain(p);
    }
  });

  it('does not contain the forbidden acknowledgement word as a standalone word', () => {
    for (const s of AUDIT_SKILL_LIBRARY) {
      expect(FORBIDDEN.test(s.title), s.key + ' title').toBe(false);
      expect(FORBIDDEN.test(s.content), s.key + ' content').toBe(false);
    }
  });

  it('installs nothing while the holding has no company, then installs 4 accepted holding-wide versions', async () => {
    await ensureSkillLibrary(db);
    expect(await versionCount()).toBe('0');

    const companyId = (await createCompany(db, { holdingId, slug: 'lib-co', name: 'Lib', role: 'operating', monthlyBudgetMinor: 100_00 })).id;
    const installed = await ensureSkillLibrary(db);
    expect([...installed].sort()).toEqual([...EXPECTED_KEYS].sort());

    const rows = await db.query<{ role_key: string; title: string; status: string; version: number; author_kind: string; targets: string[] }>(
      'SELECT d.role_key, d.title, v.status, v.version, v.author_kind, v.target_companies::text[] AS targets' +
      ' FROM role_documents d JOIN role_document_versions v ON v.document_id = d.id' +
      ' WHERE d.company_id IS NULL AND d.role_key = ANY($1::text[]) ORDER BY d.role_key',
      [EXPECTED_KEYS],
    );
    expect(rows.map((r) => r.role_key).sort()).toEqual([...EXPECTED_KEYS].sort());
    for (const r of rows) {
      expect(r.status).toBe('accepted');
      expect(r.version).toBe(1);
      expect(r.author_kind).toBe('system');
      expect(r.targets).toContain(companyId);
    }
  });

  it('is idempotent: repeated calls add no documents or versions', async () => {
    const before = await versionCount();
    expect(await ensureSkillLibrary(db)).toEqual([]);
    expect(await ensureSkillLibrary(db)).toEqual([]);
    expect(await versionCount()).toBe(before);
    expect(before).toBe('4');
    const docs = await db.query('SELECT id FROM role_documents WHERE company_id IS NULL AND role_key = ANY($1::text[])', [EXPECTED_KEYS]);
    expect(docs.length).toBe(4);
  });

  it('never overwrites an existing version of a library skill', async () => {
    const q = 'SELECT v.id, v.content_hash FROM role_document_versions v JOIN role_documents d ON d.id = v.document_id WHERE d.role_key = ANY($1::text[]) ORDER BY d.role_key';
    const before = await db.query<{ id: string; content_hash: string }>(q, [EXPECTED_KEYS]);
    await createCompany(db, { holdingId, slug: 'lib-co-2', name: 'Lib 2', role: 'operating', monthlyBudgetMinor: 100_00 });
    expect(await ensureSkillLibrary(db)).toEqual([]);
    const after = await db.query<{ id: string; content_hash: string }>(q, [EXPECTED_KEYS]);
    expect(after).toEqual(before);
    expect(after.length).toBe(4);
  });
});
