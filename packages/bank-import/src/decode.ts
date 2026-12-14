/** Text decoding for bank files: UTF-8 (with/without BOM), Windows-1251 (1C "Кодировка=Windows"), CP866 (1C "Кодировка=DOS"). */
export type FileEncoding = 'utf-8' | 'windows-1251' | 'ibm866';

export function decodeBankFile(bytes: Uint8Array, hint?: FileEncoding): { text: string; encoding: FileEncoding } {
  if (hint) return { text: new TextDecoder(hint).decode(bytes), encoding: hint };
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { text: text.replace(/^\uFEFF/, ''), encoding: 'utf-8' };
  } catch {
    const cp1251 = new TextDecoder('windows-1251').decode(bytes);
    if (/Кодировка\s*=\s*DOS/i.test(cp1251) || !/[А-Яа-яЁё]/.test(cp1251)) {
      const dos = new TextDecoder('ibm866').decode(bytes);
      if (/Кодировка\s*=\s*DOS/i.test(dos)) return { text: dos, encoding: 'ibm866' };
    }
    return { text: cp1251, encoding: 'windows-1251' };
  }
}
