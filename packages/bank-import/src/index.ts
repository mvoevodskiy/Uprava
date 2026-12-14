/**
 * Bank file imports ("загрузки") — a separate, bank-agnostic layer outside any bank adapter.
 * Turns uploaded statement files into the same normalized BankOperation the bank API adapters produce,
 * so one ingest + reconciliation path (@uprava/db bank.ts) handles both.
 */
import { createHash } from 'node:crypto';
import type { BankOperation } from '@uprava/bank';
import { decodeBankFile, type FileEncoding } from './decode';
import { ImportError, isOneC, parseOneC } from './onec';
import { parseCsvStatement, type CsvMapping } from './csv';

export * from './decode';
export * from './onec';
export * from './csv';

export type ImportFormat = '1c' | 'csv';

export interface ImportResult {
  format: ImportFormat;
  encoding: FileEncoding;
  fileSha256: string;
  accounts: string[];
  operations: BankOperation[];
  skipped: number;
}

export function detectFormat(text: string): ImportFormat {
  if (isOneC(text)) return '1c';
  const first = text.split(/\r?\n/, 1)[0] ?? '';
  if (/[;,]/.test(first)) return 'csv';
  throw new ImportError('import.unknown_format', 'unknown statement format (expected 1CClientBankExchange or CSV)');
}

export function parseStatementFile(bytes: Uint8Array, opts: { maxBytes: number; format?: ImportFormat; accountNumber?: string; csvMapping?: Partial<CsvMapping>; encoding?: FileEncoding }): ImportResult {
  if (!bytes.length) throw new ImportError('import.empty', 'empty file');
  if (bytes.length > opts.maxBytes) throw new ImportError('import.too_large', `file larger than ${opts.maxBytes} bytes`);
  const fileSha256 = createHash('sha256').update(bytes).digest('hex');
  const { text, encoding } = decodeBankFile(bytes, opts.encoding);
  const format = opts.format ?? detectFormat(text);
  if (format === '1c') {
    const st = parseOneC(text);
    return { format, encoding, fileSha256, accounts: st.accounts, operations: st.operations, skipped: st.skipped.length };
  }
  const operations = parseCsvStatement(text, { accountNumber: opts.accountNumber ?? '', mapping: opts.csvMapping });
  return { format, encoding, fileSha256, accounts: [opts.accountNumber!], operations, skipped: 0 };
}
