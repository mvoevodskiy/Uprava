import { createHash } from 'node:crypto';
import type { BankOperation } from './types';

/**
 * Cross-source dedupe key: the same operation seen through the bank API and through an imported file collapses
 * to one row. Built only from fields both sources carry. Identical operations inside one batch are told apart
 * by the caller with an occurrence index (see ingestBankOperations).
 */
export function operationFingerprint(o: BankOperation): string {
  return createHash('sha256').update([
    o.accountNumber, o.operationDate, o.direction, String(o.amountMinor), (o.documentNumber ?? '').replace(/^0+/, ''), o.counterparty.account ?? '',
  ].join('|')).digest('hex');
}
