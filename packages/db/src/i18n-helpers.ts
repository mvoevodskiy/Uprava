import { IntlMessageFormat } from 'intl-messageformat';
export { exportCsv, exportXliff, importCsv, type Dictionaries } from '@uprava/core';

/** Returns an error message for invalid ICU, else null. */
export function IntlMessageFormatCheck(message: string, locale: string): string | null {
  try { new IntlMessageFormat(message, locale); return null; } catch (e) { return (e as Error).message; }
}
