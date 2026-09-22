# Phase 4 — UI Review

**Audited:** 2026-09-22
**Baseline:** `04-UI-SPEC.md` (approved design contract)
**Screenshots:** captured → `.planning/ui-reviews/04-20260922-121856/` (desktop 1440×900 + mobile 375×812 for agents / approvals / initiatives / policies; token-gate cold state on live `:8000`)

---

## Pillar Scores

| Pillar | Score | Key Finding |
|--------|-------|-------------|
| 1. Copywriting | 2/4 | Token-gate на Агентах/Политиках берёт чужой body («инициативами» / «согласованиями») |
| 2. Visuals | 2/4 | Mobile nav обрезает «Агенты»; в списке агентов нет badge статуса credentials |
| 3. Color | 3/4 | Палитра и 60/30/10 соблюдены; лишний `#fafafa` на selected row |
| 4. Typography | 4/4 | Ровно 4 размера / 2 веса через tokens CSS |
| 5. Spacing | 3/4 | Scale 4px OK; Issue/Revoke в `.actions` без `.btn-row` gap |
| 6. Experience Design | 3/4 | Gateway banners / deep-link / reveal / confirms сильные; нет loading и list-wide status |

**Overall: 17/24**

---

## Top 3 Priority Fixes

1. **Credential status badge на каждой строке списка агентов** — Owner не видит active/none/revoked до открытия карточки (контракт UI-SPEC Screen map / Agents list) — в `agents.js` `listBadgeKey` / preload `agent.credential.list` (или поле статуса в `agent.list`) и всегда рендерить badge.
2. **Исправить token-gate copy на Агентах (и Политиках)** — на `/ui/agents.html` текст про «управлять инициативами» ломает доверие к экрану — добавить `common.tokenBodyAgents` / `common.tokenBodyPolicies` в `ru.json` и повесить в HTML.
3. **Nav на mobile без обрезки «Агенты»** — на 375px четвёртый пункт уезжает за край — `flex-wrap` / уменьшить gap / горизонтальный scroll с `aria`-безопасным паттерном в `.nav`.

---

## Detailed Findings

### Pillar 1: Copywriting (2/4)

**WARNING** — Словарь `ru.json` совпадает с Copywriting Contract для `gateway.*`, `agents.*`, `nav.agents`, `approvals.errorNotFound` (проверено построчно).

**WARNING** — На `agents.html` token-gate использует `data-i18n="common.tokenBody"` → «Вставьте токен Owner API, чтобы управлять **инициативами**.» (скриншот `agents-desktop.png` / `agents-mobile.png`). Контекст страницы — агенты, не инициативы.

**WARNING** — На `policies.html` — `common.tokenBodyApprovals` → «…управлять **согласованиями**.» (скриншот `policies-mobile.png`). Для Политик copy нерелевантен.

**PASS** — Primary CTAs: «Создать инициативу», «Одобрить запрос», «Выпустить токен агента», «Отозвать токен» — ключи и строки по контракту; empty/error/gateway/confirm keys на месте; zero user-facing literals в `.js` (только `t()` / `data-i18n`).

**PASS (additive)** — `gateway.changeToken` / `gateway.changeTokenHint` (04-11) не в исходном UI-SPEC, но RU-словарь + banner link — улучшение UAT Gap B, не регресс.

### Pillar 2: Visuals (2/4)

**WARNING** — Mobile 375px: в nav пункт «Агенты» частично обрезан (`policies-mobile.png`). `.nav` — `display: flex; gap: var(--space-md)` без wrap (`approvals.css:83–89`).

**WARNING** — UI-SPEC: list rows показывают credential status badge (active / none / revoked). В `agents.js:143–150` `listBadgeKey` возвращает статус **только для selected** row; остальные строки — только mono `agent_id`. Контракт master–detail нарушен на уровне сканирования списка.

**WARNING** — `agents.html:71` обёртка `.actions` не определена в CSS (контраст с Approvals `.btn-row`). Issue/Revoke без гарантированного flex-gap / wrap как у остальных primary/destructive рядов.

**PASS** — Четырехссылочный OwnerNav + `aria-current="page"` + `html lang="ru"` на всех страницах; focal point token-gate → list; accent только на primary CTA в cold state; credential reveal — Secondary + mono + Warning helper (разметка в HTML).

**PASS** — Нет icon-only controls; тексты CTAs видимы.

### Pillar 3: Color (3/4)

**PASS** — `:root` токены совпадают с UI-SPEC: dominant `#F4F4F5`, surface `#FFFFFF`, accent `#0F766E`, destructive `#B91C1C`, muted `#71717A`, warning `#A16207`. Accent на `.btn-primary`, focus ring, selected left border — по reserve list.

**PASS** — `.gateway-banner-warning` — warning text + secondary surface + border (не accent fill). Deny остаётся на error-banner (destructive border), не accent.

**WARNING** — `.pending-row.is-selected { background: #fafafa }` (`approvals.css:280`) — hardcoded вне declared palette (не ломает 60/30/10, но drift).

**WARNING** — `.gateway-banner a { color: var(--accent) }` красит и deep-link, и «Сменить токен» / «Обновить список». Deep-link accent допустим по контракту; secondary links тоже accent — лёгкий overuse 10%-слоя.

### Pillar 4: Typography (4/4)

**PASS** — Роли через CSS vars: Label 14px/400, Body 16px/400, Heading 20px/600, Display 28px/600. Веса только 400 и 600 (`approvals.css`). Mono exception для ids / plaintext token (`.mono`, `.mono-token`). System UI stack, без webfont CDN.

Отклонений от контракта не найдено.

### Pillar 5: Spacing (3/4)

**PASS** — Scale xs→3xl (4…64) используется; page gutters `3xl`/`xl`/`2xl`; buttons min 44×88; focus outline-offset 2px; credential reveal `padding: var(--space-md)`.

**WARNING** — Agents Issue/Revoke в `.actions` без `.btn-row` (`gap: var(--space-sm)`, `margin-top: var(--space-lg)`). Spacing между destructive/primary не на scale-компоненте.

**WARNING** — `.credentials-block` без собственного top spacing token (только соседний flow внутри `.detail-card`) — слабее сепарации, чем `card-section` на Initiatives.

### Pillar 6: Experience Design (3/4)

**PASS** — Domain только через `gatewayExecute` + `UpravaToolMap` (нет REST `/initiatives` / `/approvals` из UI). Fresh UUID idempotency в `gateway.js`. 401 → token gate. Gateway statuses → RU banners (`deny`, `approval_required` + `/ui/approvals.html?id=`, `not_implemented`, `conflict`, `in_progress`, `error410`).

**PASS** — Deep-link `?id=` в `approvals.js:580–597` + `approval.get` + `approvals.errorNotFound`. Revoke/reject/profile/link — `window.confirm` + dictionary. In-flight `disabled` на mutate. Plaintext reveal once; clear on revoke/`pagehide`; не в sessionStorage/URL. Toasts `aria-live="polite"`.

**WARNING** — Нет loading/skeleton при `loadList` / `openDetail` — список молча пуст до ответа (или сразу empty). Контракт требует disable на mutate, но read-latency UX слабый.

**WARNING** — List-level credential status отсутствует (см. Visuals) — мешает задаче «найти агента с активным токеном» без клика по каждой строке.

**PASS** — Empty states (agents/approvals/initiatives/policies) с heading+body из словаря. Change-token на policy deny (04-11) закрывает recovery без DevTools.

---

## Files Audited

- `apps/web/js/gateway.js`
- `apps/web/js/tool-map.js`
- `apps/web/js/agents.js`
- `apps/web/js/approvals.js`
- `apps/web/js/initiatives.js`
- `apps/web/js/auth.js`
- `apps/web/js/i18n.js`
- `apps/web/i18n/ru.json`
- `apps/web/agents.html`
- `apps/web/approvals.html`
- `apps/web/initiatives.html`
- `apps/web/policies.html`
- `apps/web/index.html`
- `apps/web/css/approvals.css`
- Baseline: `04-UI-SPEC.md`, `04-CONTEXT.md`, `04-08-SUMMARY.md`, `04-11-SUMMARY.md`, `04-UAT.md`
- Screenshots: `.planning/ui-reviews/04-20260922-121856/*.png`

**Registry audit:** skipped — `components.json` отсутствует; UI-SPEC Registry Safety = N/A (no shadcn / third-party blocks).
