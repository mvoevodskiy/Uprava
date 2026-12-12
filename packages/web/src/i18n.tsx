/** UI copy comes only from approved dictionaries in /api/v1/i18n; numbers and money are formatted per locale. */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { IntlMessageFormat } from 'intl-messageformat';
import { api, setApiLocale } from './api';

type Dict = Record<string, string>;
interface I18nCtx { locale: string; t: (key: string, vars?: Record<string, unknown>) => string; money: (minor: number | null | undefined) => string; num: (n: number) => string; setLocale: (l: string, persist?: boolean) => Promise<void>; ready: boolean }
const Ctx = createContext<I18nCtx | null>(null);
const LKEY = 'uprava.locale';

export function formatMoney(minor: number | null | undefined, locale: string): string {
  if (minor === null || minor === undefined) return '—';
  const rub = minor / 100;
  const frac = Number.isInteger(rub) ? 0 : 2;
  if (locale.startsWith('en')) return `RUB ${new Intl.NumberFormat('en-US', { minimumFractionDigits: frac, maximumFractionDigits: frac }).format(rub)}`;
  return `${new Intl.NumberFormat('ru-RU', { minimumFractionDigits: frac, maximumFractionDigits: frac }).format(rub).replace(/\u202f/g, '\u00a0')}\u00a0₽`;
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setL] = useState<string>(() => localStorage.getItem(LKEY) ?? 'ru');
  const [dict, setDict] = useState<Dict>({});
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let live = true;
    setApiLocale(locale);
    document.documentElement.lang = locale;
    fetch(`/api/v1/i18n/dictionaries/${locale}`).then((r) => r.json()).then((d: Dict) => { if (live) { setDict(d); setReady(true); } }).catch(() => setReady(true));
    return () => { live = false; };
  }, [locale]);
  const cache = useMemo(() => new Map<string, IntlMessageFormat>(), [dict, locale]);
  const t = useCallback((key: string, vars?: Record<string, unknown>) => {
    const msg = dict[key];
    if (msg === undefined) return key;
    if (!vars && !msg.includes('{')) return msg;
    try {
      let f = cache.get(key);
      if (!f) { f = new IntlMessageFormat(msg, locale); cache.set(key, f); }
      return String(f.format(vars as never));
    } catch { return msg; }
  }, [dict, locale, cache]);
  const setLocale = useCallback(async (l: string, persist = true) => {
    localStorage.setItem(LKEY, l);
    setL(l);
    if (persist) await api('PUT', 'i18n/me/language', { locale: l }).catch(() => undefined);
  }, []);
  const value = useMemo<I18nCtx>(() => ({ locale, t, ready, setLocale, money: (m) => formatMoney(m, locale), num: (n) => new Intl.NumberFormat(locale.startsWith('en') ? 'en-US' : 'ru-RU').format(n) }), [locale, t, ready, setLocale]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export function useI18n(): I18nCtx { const c = useContext(Ctx); if (!c) throw new Error('I18nProvider missing'); return c; }
