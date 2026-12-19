/** UI copy comes only from approved dictionaries in /api/v1/i18n; numbers and money are formatted per locale. */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { IntlMessageFormat } from 'intl-messageformat';
import { api, setApiLocale } from './api';

type Dict = Record<string, string>;
interface I18nCtx {
  locale: string;
  t: (key: string, vars?: Record<string, unknown>) => string;
  money: (minor: number | null | undefined) => string;
  num: (n: number) => string;
  setLocale: (l: string, persist?: boolean) => Promise<void>;
  ready: boolean;
}
const Ctx = createContext<I18nCtx | null>(null);
const LKEY = 'uprava.locale';

export function formatMoney(minor: number | null | undefined, locale: string): string {
  if (minor === null || minor === undefined) return '—';
  const rub = minor / 100;
  const frac = Number.isInteger(rub) ? 0 : 2;
  if (locale.startsWith('en')) return `RUB ${new Intl.NumberFormat('en-US', { minimumFractionDigits: frac, maximumFractionDigits: frac }).format(rub)}`;
  return `${new Intl.NumberFormat('ru-RU', { minimumFractionDigits: frac, maximumFractionDigits: frac }).format(rub).replace(/\u202f/g, '\u00a0')}\u00a0₽`;
}

/** Explicit HTML attribute helper for dictionary keys. */
export function i18nAttr(key: string): { 'data-i18n-key': string } {
  return { 'data-i18n-key': key };
}

/**
 * Walks a DOM subtree and annotates every element whose rendered text or UI attribute
 * (placeholder, title, aria-label) matches a dictionary entry with `data-i18n-key`
 * (or `data-i18n-placeholder` / `data-i18n-title` / `data-i18n-aria-label`).
 * Skips script/style/code/pre elements and respects explicit `data-i18n-explicit="1"`.
 */
export function annotateI18nDom(root: ParentNode, textToKey: ReadonlyMap<string, string>): number {
  if (!root || textToKey.size === 0) return 0;
  let annotated = 0;
  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG', 'PATH', 'PRE']);

  const visit = (el: Element) => {
    if (SKIP_TAGS.has(el.tagName)) return;

    // Annotate plain-text attributes on host elements
    const ph = el.getAttribute('placeholder')?.trim();
    if (ph) {
      const k = textToKey.get(ph);
      if (k && el.getAttribute('data-i18n-placeholder') !== k) {
        el.setAttribute('data-i18n-placeholder', k);
        annotated += 1;
      }
    }
    const title = el.getAttribute('title')?.trim();
    if (title) {
      const k = textToKey.get(title);
      if (k && el.getAttribute('data-i18n-title') !== k) {
        el.setAttribute('data-i18n-title', k);
        annotated += 1;
      }
    }
    const aria = el.getAttribute('aria-label')?.trim();
    if (aria) {
      const k = textToKey.get(aria);
      if (k && el.getAttribute('data-i18n-aria-label') !== k) {
        el.setAttribute('data-i18n-aria-label', k);
        annotated += 1;
      }
    }

    // Annotate leaf/text-bearing elements
    if (el.getAttribute('data-i18n-explicit') !== '1') {
      let hasChildElement = false;
      let directText = '';
      for (let n = el.firstChild; n; n = n.nextSibling) {
        if (n.nodeType === 1) hasChildElement = true;
        else if (n.nodeType === 3) directText += n.nodeValue ?? '';
      }
      const trimmedDirect = directText.trim();
      const candidate = trimmedDirect || (!hasChildElement ? (el.textContent?.trim() ?? '') : '');
      if (candidate) {
        const k = textToKey.get(candidate);
        if (k) {
          if (el.getAttribute('data-i18n-key') !== k) {
            el.setAttribute('data-i18n-key', k);
            annotated += 1;
          }
        }
      }
    }

    for (let child = el.firstElementChild; child; child = child.nextElementSibling) {
      visit(child);
    }
  };

  if (root instanceof Element) {
    visit(root);
  } else {
    for (let child = root.firstElementChild; child; child = child.nextElementSibling) {
      visit(child);
    }
  }
  return annotated;
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setL] = useState<string>(() => localStorage.getItem(LKEY) ?? 'ru');
  const [dict, setDict] = useState<Dict>({});
  const [ready, setReady] = useState(false);
  const textToKeyRef = useRef<Map<string, string>>(new Map());
  const scheduleAnnotateRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    let live = true;
    setApiLocale(locale);
    document.documentElement.lang = locale;
    fetch(`/api/v1/i18n/dictionaries/${locale}`)
      .then((r) => r.json())
      .then((d: Dict) => {
        if (live) {
          const map = new Map<string, string>();
          for (const [k, v] of Object.entries(d)) {
            if (typeof v === 'string' && v.trim()) map.set(v.trim(), k);
          }
          textToKeyRef.current = map;
          setDict(d);
          setReady(true);
        }
      })
      .catch(() => setReady(true));
    return () => { live = false; };
  }, [locale]);

  // Observe DOM mutations and annotate every localized text / attribute with data-i18n-key
  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
    let rafId: number | null = null;
    const run = () => {
      rafId = null;
      const target = document.getElementById('root') ?? document.body;
      if (target) annotateI18nDom(target, textToKeyRef.current);
    };
    const schedule = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(run);
    };
    scheduleAnnotateRef.current = schedule;
    schedule();
    const target = document.getElementById('root') ?? document.body;
    if (!target) return;
    const observer = new MutationObserver(schedule);
    observer.observe(target, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [dict, locale]);

  const cache = useMemo(() => new Map<string, IntlMessageFormat>(), [dict, locale]);
  const t = useCallback((key: string, vars?: Record<string, unknown>) => {
    const msg = dict[key];
    if (msg === undefined) return key;
    let out = msg;
    if (vars || msg.includes('{')) {
      try {
        let f = cache.get(key);
        if (!f) { f = new IntlMessageFormat(msg, locale); cache.set(key, f); }
        out = String(f.format(vars as never));
      } catch {
        out = msg;
      }
    }
    const trimmed = out.trim();
    if (trimmed && textToKeyRef.current.get(trimmed) !== key) {
      textToKeyRef.current.set(trimmed, key);
      scheduleAnnotateRef.current();
    }
    return out;
  }, [dict, locale, cache]);

  const setLocale = useCallback(async (l: string, persist = true) => {
    localStorage.setItem(LKEY, l);
    setL(l);
    if (persist) await api('PUT', 'i18n/me/language', { locale: l }).catch(() => undefined);
  }, []);

  const value = useMemo<I18nCtx>(() => ({
    locale, t, ready, setLocale,
    money: (m) => formatMoney(m, locale),
    num: (n) => new Intl.NumberFormat(locale.startsWith('en') ? 'en-US' : 'ru-RU').format(n),
  }), [locale, t, ready, setLocale]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n(): I18nCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('I18nProvider missing');
  return c;
}

/** Declarative localized text component that always stamps an explicit data-i18n-key attribute. */
export function T({ k, vars, className }: { k: string; vars?: Record<string, unknown>; className?: string }) {
  const { t } = useI18n();
  return <span data-i18n-key={k} data-i18n-explicit="1" className={className}>{t(k, vars)}</span>;
}
