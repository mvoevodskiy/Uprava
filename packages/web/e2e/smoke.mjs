// Headless end-to-end smoke test against the live @uprava/api (dev seed) + built @uprava/web (vite preview).
// Usage: pnpm build && pnpm e2e   (CHROME_PATH overrides the browser; screenshots → .verify-shots/)
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const shots = `${root}.verify-shots`;
mkdirSync(shots, { recursive: true });
const API_PORT = 3197, WEB_PORT = 4197, BASE = `http://127.0.0.1:${WEB_PORT}`;
const procs = [];
const start = (args, env) => { const p = spawn('pnpm', args, { cwd: root, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], detached: true }); p.stderr.on('data', (d) => process.stderr.write(d)); procs.push(p); return p; };
const stopAll = () => { for (const p of procs) { try { process.kill(-p.pid); } catch { p.kill('SIGTERM'); } } };
async function waitFor(url, ms = 60000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const r = await fetch(url); if (r.ok) return; } catch {} await new Promise((r) => setTimeout(r, 300)); }
  throw new Error(`timeout waiting for ${url}`);
}
const results = [];
let allow422 = false; // set only around a deliberately rejected request
const expect2 = (ok, what) => { if (!ok) throw new Error(`expected: ${what}`); };
const step = async (name, f) => { const t0 = Date.now(); await f(); results.push(`✓ ${name} (${Date.now() - t0} ms)`); console.log(`✓ ${name}`); };

let browser;
const errors = [];
try {
  start(['--filter', '@uprava/api', 'dev'], { PORT: String(API_PORT), UPRAVA_DEV_SEED: '1' });
  await waitFor(`http://127.0.0.1:${API_PORT}/ready`);
  start(['--filter', '@uprava/web', 'preview'], { WEB_PORT: String(WEB_PORT), UPRAVA_API_URL: `http://127.0.0.1:${API_PORT}` });
  await waitFor(BASE);
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const watch = (page, tag) => {
    page.on('console', (m) => { if (m.type() === 'error' && !(allow422 && /status of 422/.test(m.text()))) errors.push(`[${tag}] console: ${m.text()}`); });
    page.on('pageerror', (e) => errors.push(`[${tag}] pageerror: ${e.message}`));
  };

  // ── Desktop ──
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 960 }, locale: 'ru-RU', timezoneId: 'Europe/Moscow' });
  const page = await ctx.newPage(); watch(page, 'desktop');
  await step('login as owner (web)', async () => {
    await page.goto(BASE);
    await page.getByLabel('Пароль').fill('owner-dev');
    await page.getByTestId('login-submit').click();
    await page.getByRole('heading', { name: 'Обзор холдинга' }).waitFor();
  });
  await step('overview loads live data', async () => {
    await page.getByTestId('pending-card').first().waitFor();
    await page.getByRole('heading', { name: 'Рубильники' }).waitFor();
    await page.getByText('БД: Работает').waitFor();
    await page.locator('.chart svg').first().waitFor();
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${shots}/1-desktop-light-ru-overview.png`, fullPage: true });
  });
  await step('decision card 2-tap confirm', async () => {
    await page.goto(`${BASE}/#/decisions`);
    await page.locator('tr').filter({ hasText: '40\u00a0000' }).first().getByTestId('card-row').click();
    await page.getByTestId('frozen-params').waitFor();
    await page.getByTestId('first-tap').click();
    await page.getByText(/Нажмите ещё раз в течение \d+ с/).waitFor();
    await page.getByTestId('second-tap').click();
    await page.getByText('Готово: исполнено').waitFor();
  });
  await step('settings search & safe edit & risky edit → card', async () => {
    await page.goto(`${BASE}/#/settings`);
    await page.getByRole('textbox', { name: 'Поиск параметра' }).fill('burn.warn');
    await page.getByTestId('edit-burn.warn').click();
    await page.locator('input[name="setting-value"]').fill('65');
    await page.getByTestId('setting-save').click();
    await page.getByText('Изменение применено и записано в аудит').waitFor();
    await page.getByText('изменено', { exact: true }).first().waitFor();
    await page.getByRole('textbox', { name: 'Поиск параметра' }).fill('confirm.two_tap.window');
    await page.getByTestId('edit-confirm.two_tap.window').click();
    await page.locator('input[name="setting-value"]').fill('90');
    await page.getByTestId('setting-save').click();
    await page.getByText(/Повышение риска: создана карточка D-\d+/).waitFor();
  });
  await step('RU → EN switch (copy + money format)', async () => {
    await page.getByText('EN', { exact: true }).click();
    await page.getByRole('heading', { name: 'System settings' }).waitFor();
    await page.getByRole('textbox', { name: 'Find a parameter' }).fill('confirm');
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${shots}/2-desktop-en-settings.png`, fullPage: false });
    await page.goto(`${BASE}/#/treasury`);
    await page.getByText('RUB 1,840,000').first().waitFor();
    await page.getByText('RU', { exact: true }).click();
    await page.getByText('1\u00a0840\u00a0000\u00a0₽').first().waitFor();
  });
  await step('bank: accounts + statement sync, imports, payments, reconciliation tabs', async () => {
    await page.goto(`${BASE}/#/bank`);
    await page.getByRole('heading', { name: 'Банк', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Загрузить выписку' }).first().click();
    await page.getByText(/Выписка по счёту .* загружена/).waitFor();
    await page.screenshot({ path: `${shots}/2b-desktop-bank-accounts.png`, fullPage: false });
    await page.getByRole('button', { name: 'Выписки и загрузки', exact: true }).first().click();
    await page.getByRole('heading', { name: 'Загрузка выписки' }).waitFor();
    await page.getByRole('button', { name: 'Платежи', exact: true }).first().click();
    await page.getByRole('heading', { name: 'Новый платёж' }).waitFor();
    await page.getByRole('button', { name: 'Сверка', exact: true }).first().click();
    await page.getByRole('heading', { name: 'Операции по статусу сверки' }).waitFor();
    await page.screenshot({ path: `${shots}/2c-desktop-bank-reconciliation.png`, fullPage: false });
  });
  await step('light → dark theme', async () => {
    await page.getByTestId('theme-toggle').click();
    await page.locator('section.app.mode-dark').waitFor();
    await page.getByTestId('theme-toggle').click();
    await page.locator('section.app.mode-light').waitFor();
  });
  await step('time zone: portal default, personal override, back to portal', async () => {
    await page.goto(`${BASE}/#/audit`);
    await page.locator('table').getByText(/GMT\+3/).first().waitFor();
    const tz = () => page.locator('[data-testid="timezone-select"]').first();
    await tz().click();
    await page.getByRole('option', { name: /Asia\/Vladivostok/ }).first().click();
    await page.locator('table').getByText(/GMT\+10/).first().waitFor();
    await page.screenshot({ path: `${shots}/5-desktop-audit-vladivostok-tz.png`, fullPage: false });
    await tz().click();
    await page.getByRole('option', { name: /По умолчанию портала/ }).first().click();
    await page.locator('table').getByText(/GMT\+3/).first().waitFor();
  });
  await step('models & subscriptions: seeded Grok + templates, add a second Grok instance', async () => {
    await page.goto(`${BASE}/#/providers`);
    await page.getByRole('heading', { name: 'Модели и подписки' }).first().waitFor();
    await page.locator('table').getByText('Grok Build (подписка)').waitFor();
    await page.locator('table').getByText('Qwen — шаблон').waitFor();
    await page.locator('table').getByText('отключён').first().waitFor();
    await page.getByRole('textbox', { name: 'Код' }).fill('grok-team-b');
    await page.getByRole('textbox', { name: 'Название', exact: true }).fill('Grok — команда Б');
    await page.getByRole('textbox', { name: 'Ссылка на секрет' }).fill('sk-THIS-IS-A-RAW-KEY-1234567890');
    allow422 = true;
    await page.getByRole('button', { name: 'Добавить', exact: true }).click();
    await page.getByText(/Похоже на сам секрет/).first().waitFor();
    allow422 = false;
    await page.getByRole('textbox', { name: 'Ссылка на секрет' }).fill('vault://grok/team-b');
    await page.getByRole('button', { name: 'Добавить', exact: true }).click();
    await page.locator('table').getByText('grok-team-b').waitFor();
    expect2(await page.locator('table').getByText('Grok Build', { exact: true }).count() >= 2, 'two grok_build instances');
    await page.screenshot({ path: `${shots}/6-desktop-providers.png`, fullPage: true });
    await page.goto(`${BASE}/#/companies`);
    await page.getByText('Репозитории', { exact: true }).first().click();
    await page.locator('table').getByText('GitFlic Self-Hosted').first().waitFor();
    await page.locator('table').getByText('https://git.vega.local').first().waitFor();
  });
  await step('repos: GitFlic / GitLab forge panel — config, secret references, MRs, merges, webhooks', async () => {
    await page.locator('table').getByRole('button', { name: 'sever/app' }).first().click();
    await page.getByText('Форж репозитория «sever/app»').waitFor();
    await page.getByText('https://git.vega.local/rest-api').first().waitFor();
    await page.getByText('/api/v1/forge/webhooks/').first().waitFor();
    await page.getByRole('textbox', { name: 'Путь проекта' }).first().waitFor();
    expect2(await page.getByRole('textbox', { name: 'Ссылка на токен подписи (GitLab)' }).count() === 0, 'GitFlic has no signing-token field');
    await page.getByText('Запросы на слияние', { exact: true }).waitFor();
    await page.getByText('Слияния через Управу', { exact: true }).waitFor();
    await page.screenshot({ path: shots + '/6b-desktop-forge-gitflic.png', fullPage: true });
    await page.locator('table').getByRole('button', { name: 'akvilon/crm' }).first().click();
    await page.getByText('Форж репозитория «akvilon/crm»').waitFor();
    await page.getByText('https://gitlab.corp.local/api/v4').first().waitFor();
    await page.getByRole('textbox', { name: 'Ссылка на токен подписи (GitLab)' }).waitFor();
    // a raw token instead of a reference is rejected
    allow422 = true;
    await page.getByRole('textbox', { name: 'Ссылка на токен API' }).first().fill('glpat-RawTokenValue123456');
    await page.getByRole('button', { name: 'Сохранить', exact: true }).first().click();
    await page.waitForTimeout(500);
    await page.screenshot({ path: shots + '/6c-desktop-forge-gitlab.png', fullPage: true });
    allow422 = false;
    await page.screenshot({ path: shots + '/6c-desktop-forge-gitlab.png', fullPage: true });
  });
  await step('settings → Telegram: bot status and setup checklist', async () => {
    await page.goto(BASE + '/#/settings');
    await page.getByRole('button', { name: 'Telegram', exact: true }).first().click();
    await page.getByText('Карточки решений в Telegram').waitFor();
    await page.getByText('Что осталось настроить').waitFor();
    await page.getByText('/api/v1/telegram/webhook').first().waitFor();
    expect2(await page.getByTestId('telegram-webhook').isDisabled(), 'webhook registration disabled without a public HTTPS address');
    await page.screenshot({ path: shots + '/6d-desktop-telegram.png', fullPage: true });
  });
  await step('audit chain verify', async () => {
    await page.goto(`${BASE}/#/audit`);
    await page.getByTestId('verify').click();
    await page.getByText(/Цепочка цела: \d+ записей/).waitFor();
  });

  // ── Telegram Mini App (mobile) ──
  const m = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'ru-RU', timezoneId: 'Europe/Moscow' });
  const mp = await m.newPage(); watch(mp, 'miniapp');
  await step('Mini App: sign in, card with 2-tap + TOTP', async () => {
    await mp.goto(`${BASE}/?tg=1`);
    await mp.getByText('Управа в Telegram').waitFor();
    await mp.getByLabel('Пароль').fill('owner-dev');
    await mp.getByTestId('login-submit').click();
    await mp.getByRole('heading', { name: 'Обзор холдинга' }).waitFor();
    await mp.locator('.mini-tabs').waitFor();
    await mp.waitForTimeout(500);
    await mp.screenshot({ path: `${shots}/3-miniapp-mobile-overview.png`, fullPage: false });
    await mp.locator('.mini-tab').nth(1).click();
    await mp.locator('tr').filter({ hasText: '600\u00a0000' }).first().getByTestId('card-row').click();
    await mp.getByText('нужен TOTP').waitFor();
    await mp.getByTestId('first-tap').click();
    await mp.getByText(/Нажмите ещё раз в течение \d+ с/).waitFor();
    await mp.getByRole('button', { name: 'Демо-код' }).click();
    await mp.waitForFunction(() => (document.querySelector('input[name="totp"]')?.value ?? '').length === 6);
    await mp.getByTestId('second-tap').click();
    await mp.getByText('Готово: исполнено').waitFor();
    await mp.screenshot({ path: `${shots}/4-miniapp-card-executed.png`, fullPage: false });
  });
  await step('Mini App: constitution & switches via «Ещё»', async () => {
    await mp.locator('.mini-tab').nth(4).click();
    await mp.getByRole('button', { name: 'Конституция и рубильники' }).click();
    await mp.getByText('Рамки компаний').waitFor();
  });
  if (errors.length) throw new Error(`console/page errors:\n${errors.join('\n')}`);
  console.log(`\nE2E passed: ${results.length} steps, 0 console errors, 0 page errors. Screenshots: ${shots}`);
} catch (e) {
  console.error('E2E FAILED:', e.message);
  if (errors.length) console.error(errors.join('\n'));
  process.exitCode = 1;
} finally {
  await browser?.close();
  stopAll();
  setTimeout(() => process.exit(process.exitCode ?? 0), 500);
}
