/**
 * Generic CSV statement import (bank-agnostic). Columns are mapped by header name; the default aliases cover the usual
 * Russian bank exports ("Дата операции", "Сумма", "Назначение платежа", …). Either one signed amount column or separate
 * debit/credit columns. Delimiter ; or , is detected from the header line. The mapping is configurable per import.
 */
import { BankError, rubToMinor, type BankOperation } from '@uprava/bank';
import { ImportError, ruDate } from './onec';

export interface CsvMapping {
  date: string[];
  amount?: string[];
  debit?: string[];
  credit?: string[];
  purpose?: string[];
  counterpartyName?: string[];
  counterpartyInn?: string[];
  counterpartyAccount?: string[];
  counterpartyBik?: string[];
  documentNumber?: string[];
  operationId?: string[];
  currency?: string[];
}

export const DEFAULT_CSV_MAPPING: CsvMapping = {
  date: ['Дата операции', 'Дата проводки', 'Дата', 'date', 'operationDate'],
  amount: ['Сумма', 'Сумма операции', 'amount'],
  debit: ['Списание', 'Расход', 'Дебет', 'debit'],
  credit: ['Поступление', 'Приход', 'Кредит', 'credit'],
  purpose: ['Назначение платежа', 'Назначение', 'Описание', 'purpose', 'description'],
  counterpartyName: ['Контрагент', 'Наименование контрагента', 'counterparty'],
  counterpartyInn: ['ИНН контрагента', 'ИНН', 'inn'],
  counterpartyAccount: ['Счет контрагента', 'Счёт контрагента', 'counterpartyAccount'],
  counterpartyBik: ['БИК банка контрагента', 'БИК', 'bik'],
  documentNumber: ['Номер документа', 'Номер', 'documentNumber'],
  operationId: ['ID операции', 'operationId'],
  currency: ['Валюта', 'currency'],
};

/** RFC 4180-ish: quoted fields with "" escapes and embedded newlines. */
export function splitCsv(text: string, delim: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = []; let field = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; } else field += ch;
    } else if (ch === '"') q = true;
    else if (ch === delim) { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(field); field = ''; if (row.some((c) => c.trim() !== '')) rows.push(row); row = []; }
    else field += ch;
  }
  row.push(field); if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

const isoOrRu = (v: string) => ruDate(v.trim().slice(0, 10)) ?? (/^\d{4}-\d{2}-\d{2}/.test(v.trim()) ? v.trim().slice(0, 10) : undefined);

export function parseCsvStatement(text: string, opts: { accountNumber: string; mapping?: Partial<CsvMapping> }): BankOperation[] {
  if (!/^\d{20}$/.test(opts.accountNumber)) throw new ImportError('import.malformed', 'accountNumber (20 digits) is required for CSV');
  const m: CsvMapping = { ...DEFAULT_CSV_MAPPING, ...(opts.mapping ?? {}) } as CsvMapping;
  const first = text.split(/\r?\n/, 1)[0] ?? '';
  const delim = (first.match(/;/g)?.length ?? 0) >= (first.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows = splitCsv(text.replace(/^\uFEFF/, ''), delim);
  if (rows.length < 2) throw new ImportError('import.empty', 'CSV has no data rows');
  const head = rows[0]!.map((h) => h.trim().toLowerCase());
  const col = (aliases?: string[]) => { for (const a of aliases ?? []) { const i = head.indexOf(a.toLowerCase()); if (i >= 0) return i; } return -1; };
  const c = {
    date: col(m.date), amount: col(m.amount), debit: col(m.debit), credit: col(m.credit), purpose: col(m.purpose), name: col(m.counterpartyName),
    inn: col(m.counterpartyInn), acc: col(m.counterpartyAccount), bik: col(m.counterpartyBik), num: col(m.documentNumber), id: col(m.operationId), cur: col(m.currency),
  };
  if (c.date < 0) throw new ImportError('import.malformed', 'date column not found', 1);
  if (c.amount < 0 && (c.debit < 0 || c.credit < 0)) throw new ImportError('import.malformed', 'amount (or debit+credit) columns not found', 1);
  const out: BankOperation[] = [];
  rows.slice(1).forEach((r, i) => {
    const line = i + 2;
    const get = (k: number) => (k >= 0 ? (r[k] ?? '').trim() : '');
    const date = isoOrRu(get(c.date));
    if (!date) throw new ImportError('import.malformed', 'invalid date', line);
    let signed: number;
    try {
      if (c.debit >= 0 && c.credit >= 0 && (get(c.debit) || get(c.credit))) {
        const d = get(c.debit) ? Math.abs(rubToMinor(get(c.debit))) : 0;
        const cr = get(c.credit) ? Math.abs(rubToMinor(get(c.credit))) : 0;
        if ((d > 0) === (cr > 0)) throw new ImportError('import.malformed', 'exactly one of debit/credit expected', line);
        signed = cr > 0 ? cr : -d;
      } else signed = rubToMinor(get(c.amount).replace(/[\u2212–]/g, '-'));
    } catch (e) {
      if (e instanceof BankError) throw new ImportError('import.malformed', 'invalid amount', line);
      throw e;
    }
    if (signed === 0) throw new ImportError('import.malformed', 'zero amount', line);
    out.push({
      source: 'import', sourceFormat: 'csv', operationId: get(c.id) || undefined, accountNumber: opts.accountNumber, operationDate: date,
      direction: signed > 0 ? 'credit' : 'debit', amountMinor: Math.abs(signed), currency: get(c.cur) || '643',
      documentNumber: get(c.num) || undefined, purpose: get(c.purpose) || undefined,
      counterparty: { name: get(c.name) || undefined, inn: get(c.inn) || undefined, account: get(c.acc) || undefined, bik: get(c.bik) || undefined },
    });
  });
  return out;
}
