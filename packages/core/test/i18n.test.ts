import { describe, expect, it } from 'vitest';
import ru from '../locales/ru.json';
import en from '../locales/en.json';
import { I18n, exportCsv, exportXliff, formatRub, importCsv, validateDictionaries } from '../src/index';

const dictionaries = { ru, en };
const make = (o: Partial<ConstructorParameters<typeof I18n>[0]> = {}) =>
  new I18n({ dictionaries, enabled: ['ru', 'en'], portalDefault: 'ru', fallback: 'ru', userOverride: true, ...o });

describe('i18n (Δ10)', () => {
  it('dictionaries are valid ICU and ru/en have the same keys', () => {
    const issues = validateDictionaries(dictionaries, 'ru');
    expect(issues.filter((i) => i.problem !== 'missing')).toEqual([]);
    expect(issues).toEqual([]);
  });

  it('user locale overrides the portal default; disabled or not allowed → portal default', () => {
    expect(make().translator('en').locale).toBe('en');
    expect(make().translator(null).locale).toBe('ru');
    expect(make({ enabled: ['ru'] }).translator('en').locale).toBe('ru');
    expect(make({ userOverride: false }).translator('en').locale).toBe('ru');
    expect(make({ portalDefault: 'en' }).translator(undefined).locale).toBe('en');
  });

  it('ICU plurals in Russian and English', () => {
    const ru1 = make().translator('ru');
    expect(ru1.t('cards.pending', { count: 1 })).toBe('1 карточка ждёт решения');
    expect(ru1.t('cards.pending', { count: 3 })).toBe('3 карточки ждут решения');
    expect(ru1.t('cards.pending', { count: 5 })).toBe('5 карточек ждут решения');
    expect(make().translator('en').t('cards.pending', { count: 2 })).toBe('2 cards await a decision');
  });

  it('falls back and records missing keys', () => {
    const i = make();
    const t = i.translator('en');
    expect(t.t('money.totp_required', { threshold: t.money(500_000_00) })).toBe('Amount above RUB\u00a0500,000 — a TOTP code is required');
    const ruOnly = new I18n({ dictionaries: { ru, en: {} }, enabled: ['ru', 'en'], portalDefault: 'ru', fallback: 'ru', userOverride: true });
    expect(ruOnly.translator('en').t('money.totp_required', { threshold: t.money(500_000_00) })).toBe('Сумма больше RUB\u00a0500,000 — нужен одноразовый код (2FA)');
    expect([...ruOnly.missing]).toEqual(['en:money.totp_required']);
    expect(t.t('no.such_key')).toBe('no.such_key');
    expect([...i.missing].sort()).toEqual(['en:no.such_key']);
  });

  it('money: ru `1 840 000 ₽`, en `RUB 1,840,000`, kopecks shown only when non-zero', () => {
    expect(formatRub(1_840_000_00, 'ru')).toBe('1\u00a0840\u00a0000\u00a0₽');
    expect(formatRub(1_840_000_00, 'en')).toBe('RUB\u00a01,840,000');
    expect(formatRub(1_234_50, 'ru')).toBe('1\u00a0234,50\u00a0₽');
    expect(formatRub(-5, 'en')).toBe('−RUB\u00a00.05');
  });

  it('CSV round trip and XLIFF export', () => {
    const csv = exportCsv(dictionaries, ['ru', 'en']);
    const back = importCsv(csv);
    expect(back.ru).toEqual(ru);
    expect(back.en).toEqual(en);
    const x = exportXliff(dictionaries, 'ru', 'en');
    expect(x).toContain('<trans-unit id="nav.monitor"><source>Монитор</source><target>Monitor</target></trans-unit>');
    expect(x).toContain('<trans-unit id="money.totp_required"><source>');
  });
});
