import { describe, expect, it } from 'vitest';
import { operationFingerprint } from '@uprava/bank';
import { ImportError, decodeBankFile, parseCsvStatement, parseOneC, parseStatementFile, splitCsv } from '../src/index';

/** Windows-1251 encoder for fixtures (TextEncoder is UTF-8 only). */
function cp1251(s: string): Uint8Array {
  return Uint8Array.from([...s].map((ch) => {
    const c = ch.codePointAt(0)!;
    if (c < 0x80) return c;
    if (c >= 0x410 && c <= 0x44f) return c - 0x410 + 0xc0;
    if (c === 0x401) return 0xa8;
    if (c === 0x451) return 0xb8;
    if (c === 0x2116) return 0xb9; // №
    if (c === 0xa0) return 0xa0;
    throw new Error('unmapped ' + ch);
  }));
}

const OUR = '40702810000000000001';
const ONEC = [
  '1CClientBankExchange', 'ВерсияФормата=1.03', 'Кодировка=Windows', 'Отправитель=Т-Бизнес', 'ДатаНачала=01.12.2026', 'ДатаКонца=14.12.2026', 'РасчСчет=' + OUR,
  'СекцияРасчСчет', 'ДатаНачала=01.12.2026', 'ДатаКонца=14.12.2026', 'РасчСчет=' + OUR, 'НачальныйОстаток=1000,00', 'ВсегоПоступило=500,50', 'ВсегоСписано=120,00', 'КонечныйОстаток=1380,50', 'КонецРасчСчет',
  'СекцияДокумент=Платежное поручение', 'Номер=000017', 'Дата=10.12.2026', 'Сумма=500,50', 'ПлательщикСчет=40702810400000000002', 'Плательщик=ИНН 7707083893 ООО Клиент', 'ПлательщикИНН=7707083893', 'ПлательщикКПП=770701001', 'Плательщик1=ООО Клиент',
  'ПлательщикБИК=044525225', 'ПлательщикБанк1=ПАО Сбербанк', 'ПолучательСчет=' + OUR, 'Получатель1=ООО Наша компания', 'ДатаПоступило=11.12.2026', 'НазначениеПлатежа=Оплата по счету № 42. Без НДС', 'КонецДокумента',
  'СекцияДокумент=Платежное поручение', 'Номер=18', 'Дата=12.12.2026', 'Сумма=120,00', 'ПлательщикСчет=' + OUR, 'Плательщик1=ООО Наша компания', 'ПолучательСчет=40702810400000000009', 'ПолучательИНН=7801234567', 'Получатель1=ИП Иванов', 'ДатаСписано=12.12.2026', 'НазначениеПлатежа=Аренда', 'КонецДокумента',
  'СекцияДокумент=Платежное поручение', 'Номер=19', 'Дата=12.12.2026', 'Сумма=5,00', 'ПлательщикСчет=11111111111111111111', 'ПолучательСчет=22222222222222222222', 'КонецДокумента',
  'КонецФайла', '',
].join('\r\n');

describe('1C ClientBankExchange', () => {
  it('parses a Windows-1251 file: direction relative to our account, dates, kopecks, counterparty; foreign documents are skipped', () => {
    const bytes = cp1251(ONEC);
    const r = parseStatementFile(bytes, { maxBytes: 1 << 20 });
    expect(r).toMatchObject({ format: '1c', encoding: 'windows-1251', accounts: [OUR], skipped: 1 });
    expect(r.fileSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(r.operations).toHaveLength(2);
    expect(r.operations[0]).toMatchObject({ source: 'import', sourceFormat: '1c', direction: 'credit', amountMinor: 50_050, operationDate: '2026-12-11', documentNumber: '000017', documentDate: '2026-12-10',
      accountNumber: OUR, purpose: 'Оплата по счету № 42. Без НДС', counterparty: { name: 'ООО Клиент', inn: '7707083893', account: '40702810400000000002', bik: '044525225', bankName: 'ПАО Сбербанк' } });
    expect(r.operations[1]).toMatchObject({ direction: 'debit', amountMinor: 12_000, operationDate: '2026-12-12', counterparty: { name: 'ИП Иванов', inn: '7801234567', account: '40702810400000000009' } });
    const st = parseOneC(decodeBankFile(bytes).text);
    expect(st.summaries[0]).toEqual({ account: OUR, openingMinor: 100_000, closingMinor: 138_050, debitTurnoverMinor: 12_000, creditTurnoverMinor: 50_050 });
    expect([st.formatVersion, st.periodFrom, st.periodTo]).toEqual(['1.03', '2026-12-01', '2026-12-14']);
  });

  it('UTF-8 with BOM works too; a truncated file, a bad amount and a missing date are rejected with a line number', () => {
    const utf8 = new TextEncoder().encode('\uFEFF' + ONEC);
    expect(parseStatementFile(utf8, { maxBytes: 1 << 20 }).encoding).toBe('utf-8');
    expect(() => parseOneC(ONEC.replace('КонецФайла', ''))).toThrow(/КонецФайла/);
    expect(() => parseOneC(ONEC.replace('Сумма=500,50', 'Сумма=abc'))).toThrow(ImportError);
    expect(() => parseOneC(ONEC.replace('Сумма=120,00', 'Сумма=0'))).toThrow(/positive/);
    const e = (() => { try { parseOneC(ONEC.replace('ДатаСписано=12.12.2026', '').replace('Дата=12.12.2026', 'Дата=вчера')); } catch (x) { return x as ImportError; } })();
    expect(e).toMatchObject({ code: 'import.malformed' });
    expect(e!.line).toBeGreaterThan(10);
  });

  it('limits: empty, too large, unknown format', () => {
    expect(() => parseStatementFile(new Uint8Array(), { maxBytes: 10 })).toThrow(expect.objectContaining({ code: 'import.empty' }));
    expect(() => parseStatementFile(cp1251(ONEC), { maxBytes: 100 })).toThrow(expect.objectContaining({ code: 'import.too_large' }));
    expect(() => parseStatementFile(new TextEncoder().encode('hello world'), { maxBytes: 100 })).toThrow(expect.objectContaining({ code: 'import.unknown_format' }));
  });
});

describe('CSV statement', () => {
  it('signed amount column, ; delimiter, quoted purpose with delimiter, ISO and dd.mm.yyyy dates', () => {
    const csv = 'Дата операции;Сумма;Назначение платежа;Контрагент;ИНН контрагента;Номер документа\n14.12.2026;1 500,25;"Оплата; счёт № 7";ООО Клиент;7707083893;5\n2026-12-13;−300,00;Аренда;ИП Иванов;;6\n';
    const ops = parseCsvStatement(csv, { accountNumber: OUR });
    expect(ops).toEqual([
      expect.objectContaining({ source: 'import', sourceFormat: 'csv', direction: 'credit', amountMinor: 150_025, operationDate: '2026-12-14', purpose: 'Оплата; счёт № 7', documentNumber: '5', counterparty: expect.objectContaining({ name: 'ООО Клиент', inn: '7707083893' }) }),
      expect.objectContaining({ direction: 'debit', amountMinor: 30_000, operationDate: '2026-12-13' }),
    ]);
  });

  it('separate debit/credit columns, comma delimiter and a custom mapping; errors name the line', () => {
    const csv = 'when,out,in,memo\n2026-12-01,10.00,,a\n2026-12-02,,20.50,b\n';
    const ops = parseCsvStatement(csv, { accountNumber: OUR, mapping: { date: ['when'], debit: ['out'], credit: ['in'], purpose: ['memo'], amount: [] } });
    expect(ops.map((o) => [o.direction, o.amountMinor, o.purpose])).toEqual([['debit', 1000, 'a'], ['credit', 2050, 'b']]);
    expect(() => parseCsvStatement('Дата;Сумма\nнеДата;5\n', { accountNumber: OUR })).toThrow(expect.objectContaining({ code: 'import.malformed', line: 2 }));
    expect(() => parseCsvStatement('Дата;Сумма\n01.01.2026;0\n', { accountNumber: OUR })).toThrow(/zero/);
    expect(() => parseCsvStatement('Дата;Сумма\n01.01.2026;5\n', { accountNumber: 'x' })).toThrow(ImportError);
    expect(splitCsv('a;"b ""q"" \n c";d\n', ';')).toEqual([['a', 'b "q" \n c', 'd']]);
  });

  it('the same operation from a file and from the bank API gets one fingerprint (cross-source dedupe)', () => {
    const fromFile = parseOneC(ONEC).operations[0]!;
    const fromApi = { ...fromFile, source: 'api' as const, sourceFormat: 'tbank_business', operationId: 'op-1', documentNumber: '17' };
    expect(operationFingerprint(fromApi)).toBe(operationFingerprint(fromFile));
    expect(operationFingerprint({ ...fromApi, amountMinor: 1 })).not.toBe(operationFingerprint(fromFile));
  });
});
