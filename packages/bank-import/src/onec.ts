/**
 * 1C:Enterprise ↔ bank client exchange format ("1CClientBankExchange", formats 1.02/1.03) — statement import.
 * Structure: header key=value lines, СекцияРасчСчет … КонецРасчСчет (account summary), СекцияДокумент=<вид> … КонецДокумента
 * (one per payment document), КонецФайла. Direction is taken relative to the file's own accounts (РасчСчет):
 * our account as payer = debit, as recipient = credit. Bank-agnostic: every Russian bank exports this format.
 */
import { rubToMinor, type BankOperation } from '@uprava/bank';

export interface OneCStatement {
  formatVersion?: string;
  encodingDeclared?: string;
  sender?: string;
  accounts: string[];
  periodFrom?: string;
  periodTo?: string;
  summaries: Array<{ account: string; openingMinor?: number; closingMinor?: number; debitTurnoverMinor?: number; creditTurnoverMinor?: number }>;
  operations: BankOperation[];
  /** Documents that do not touch any of the file's accounts (skipped, reported). */
  skipped: Array<{ index: number; reason: string }>;
}

export class ImportError extends Error {
  constructor(readonly code: 'import.unknown_format' | 'import.malformed' | 'import.too_large' | 'import.empty', message: string, readonly line?: number) {
    super(message); this.name = 'ImportError';
  }
}

/** 01.02.2026 → 2026-02-01 */
export function ruDate(v: string | undefined): string | undefined {
  if (!v) return undefined;
  const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(v.trim());
  return m ? `${m[3]}-${m[2]}-${m[1]}` : undefined;
}

function money(v: string, line?: number): number {
  try { return rubToMinor(v); } catch { throw new ImportError('import.malformed', 'invalid amount', line); }
}

export const isOneC = (text: string) => /^\s*1CClientBankExchange\s*$/m.test(text.split(/\r?\n/, 3).join('\n'));

export function parseOneC(text: string): OneCStatement {
  const lines = text.split(/\r?\n/);
  if (!isOneC(text)) throw new ImportError('import.unknown_format', 'not a 1CClientBankExchange file', 1);
  const header: Record<string, string> = {};
  const accounts: string[] = [];
  const summaries: OneCStatement['summaries'] = [];
  const docs: Array<{ kind: string; f: Record<string, string>; line: number }> = [];
  let section: 'header' | 'account' | 'doc' | 'end' = 'header';
  let cur: Record<string, string> = {};
  let curKind = '';
  let curLine = 0;
  let ended = false;
  for (let i = 1; i < lines.length; i++) {
    const raw = lines[i]!.trim();
    if (!raw) continue;
    if (raw === 'КонецФайла') { ended = true; break; }
    const eq = raw.indexOf('=');
    const key = eq >= 0 ? raw.slice(0, eq).trim() : raw;
    const val = eq >= 0 ? raw.slice(eq + 1).trim() : '';
    if (key === 'СекцияРасчСчет') { section = 'account'; cur = {}; continue; }
    if (key === 'КонецРасчСчет') {
      if (section !== 'account') throw new ImportError('import.malformed', 'КонецРасчСчет without СекцияРасчСчет', i + 1);
      const acc = cur['РасчСчет'];
      if (acc) summaries.push({
        account: acc,
        openingMinor: cur['НачальныйОстаток'] ? money(cur['НачальныйОстаток']) : undefined,
        closingMinor: cur['КонечныйОстаток'] ? money(cur['КонечныйОстаток']) : undefined,
        debitTurnoverMinor: cur['ВсегоСписано'] ? money(cur['ВсегоСписано']) : undefined,
        creditTurnoverMinor: cur['ВсегоПоступило'] ? money(cur['ВсегоПоступило']) : undefined,
      });
      section = 'header'; continue;
    }
    if (key === 'СекцияДокумент') { if (section === 'doc') throw new ImportError('import.malformed', 'nested СекцияДокумент', i + 1); section = 'doc'; cur = {}; curKind = val; curLine = i + 1; continue; }
    if (key === 'КонецДокумента') {
      if (section !== 'doc') throw new ImportError('import.malformed', 'КонецДокумента without СекцияДокумент', i + 1);
      docs.push({ kind: curKind, f: cur, line: curLine }); section = 'header'; continue;
    }
    if (eq < 0) continue; // tolerate stray lines
    if (section === 'header') {
      if (key === 'РасчСчет') accounts.push(val); else header[key] = val;
    } else {
      // Repeated keys (e.g. Плательщик1..4) keep the first non-empty value.
      if (!(key in cur) || !cur[key]) cur[key] = val;
    }
  }
  if (section === 'doc') throw new ImportError('import.malformed', 'unterminated СекцияДокумент', curLine);
  if (!ended) throw new ImportError('import.malformed', 'КонецФайла missing (truncated file?)');
  for (const s of summaries) if (!accounts.includes(s.account)) accounts.push(s.account);
  if (!accounts.length) throw new ImportError('import.malformed', 'no РасчСчет in the file header');

  const operations: BankOperation[] = [];
  const skipped: OneCStatement['skipped'] = [];
  docs.forEach((d, index) => {
    const f = d.f;
    const payerAcc = f['ПлательщикСчет'] || f['ПлательщикРасчСчет'];
    const recAcc = f['ПолучательСчет'] || f['ПолучательРасчСчет'];
    const ours = accounts.includes(payerAcc ?? '') ? 'debit' : accounts.includes(recAcc ?? '') ? 'credit' : undefined;
    if (!ours) { skipped.push({ index, reason: 'no_own_account' }); return; }
    if (!f['Сумма']) throw new ImportError('import.malformed', 'Сумма missing', d.line);
    const amountMinor = money(f['Сумма'], d.line);
    if (amountMinor <= 0) throw new ImportError('import.malformed', 'Сумма must be positive', d.line);
    const date = ruDate(ours === 'debit' ? f['ДатаСписано'] : f['ДатаПоступило']) ?? ruDate(f['Дата']);
    if (!date) throw new ImportError('import.malformed', 'Дата missing or invalid', d.line);
    const p = ours === 'debit' ? 'Получатель' : 'Плательщик';
    operations.push({
      source: 'import', sourceFormat: '1c', accountNumber: (ours === 'debit' ? payerAcc : recAcc)!, operationDate: date, direction: ours,
      amountMinor, currency: '643', documentNumber: f['Номер'] || undefined, documentDate: ruDate(f['Дата']), purpose: f['НазначениеПлатежа'] || undefined,
      counterparty: {
        name: f[`${p}1`] || f[p] || undefined, inn: f[`${p}ИНН`] || undefined, kpp: f[`${p}КПП`] || undefined,
        account: (ours === 'debit' ? recAcc : payerAcc) || undefined, bik: f[`${p}БИК`] || undefined,
        bankName: f[`${p}Банк1`] || undefined, corrAccount: f[`${p}Корсчет`] || undefined,
      },
    });
  });
  return {
    formatVersion: header['ВерсияФормата'], encodingDeclared: header['Кодировка'], sender: header['Отправитель'], accounts,
    periodFrom: ruDate(header['ДатаНачала']), periodTo: ruDate(header['ДатаКонца']), summaries, operations, skipped,
  };
}
