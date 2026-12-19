
import { createHash, randomBytes } from 'node:crypto';
import type { Context, Hono } from 'hono';
import { verifyTotp } from '@uprava/core';
import * as D from '@uprava/db';
import { DomainError } from '@uprava/db';
import type { Actor, Deps, Env } from './context';
import { body, str, optStr, requireCompanyScope, requireOwner, audit } from './routes';
import { esc } from './mailer';
import { seal, unseal } from './totp-seal';

export { seal, unseal };

type C = Context<Env>;
export const ROLES = ['owner', 'director', 'accountant', 'auditor'] as const;
type Role = typeof ROLES[number];
const ROLE_RU: Record<Role, string> = { owner: 'Владелец', director: 'Директор', accountant: 'Бухгалтер', auditor: 'Аудитор' };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const INVITE_TTL_MS = 7 * 24 * 3600 * 1000;
const RESET_TTL_MS = 60 * 60 * 1000;

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const newToken = () => randomBytes(32).toString('base64url');

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32(buf: Buffer): string {
  let bits = 0, value = 0, out = '';
  for (const b of buf) {
    value = (value << 8) | b; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
function checkPasswordPolicy(pw: unknown): string {
  if (typeof pw !== 'string' || pw.length < 10 || pw.length > 200) throw new DomainError('auth.password_weak', 422, { minLength: 10 });
  return pw;
}
function role(v: unknown): Role {
  if (typeof v !== 'string' || !(ROLES as readonly string[]).includes(v)) throw new DomainError('validation', 422, { field: 'role', allowed: ROLES });
  return v as Role;
}
function companyIds(v: unknown): string[] | null {
  if (v === undefined || v === null) return null;
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string' || !/^[0-9a-f-]{36}$/i.test(x))) throw new DomainError('validation', 422, { field: 'companyIds' });
  return v.length ? (v as string[]) : null;
}
/** Strict owner check: delegated roles never manage the team, mail or the constitution. */
export function requireOwnerStrict(a: Actor): void {
  const r = a.role ?? (a.kind === 'owner' ? 'owner' : 'auditor');
  if (a.kind !== 'owner' || r !== 'owner') throw new DomainError('auth.owner_only', 403);
}

export function registerTeamRoutes(app: Hono<Env>, deps: Deps, now: () => Date): void {
  const { db } = deps;
  const baseUrl = (c: C) => deps.publicUrl ?? new URL(c.req.url).origin;
  const holdingName = async () => (await D.one<{ name: string }>(db, 'SELECT name FROM holdings WHERE id = $1', [deps.holdingId]))?.name ?? 'Управа';

  async function sendMail(to: string, subject: string, text: string, html: string): Promise<{ sent: boolean; error?: string }> {
    if (!deps.mailer?.configured) return { sent: false, error: 'smtp_not_configured' };
    try { const r = await deps.mailer.send({ to, subject, text, html }); return { sent: r.accepted }; }
    catch (e) { return { sent: false, error: e instanceof Error ? e.message.replace(/\S+:\S+@/g, '***@').slice(0, 160) : 'smtp_error' }; }
  }

  app.get('/api/v1/auth/config', async (c) => c.json({ devMode: !!deps.dev, emailLogin: true, passwordReset: !!deps.mailer?.configured }));

  app.get('/api/v1/email/status', async (c) => {
    requireOwnerStrict(c.get('actor'));
    const st = deps.mailer?.status() ?? { configured: false, host: null, port: null, security: null, user: null, from: null, publicUrl: null };
    return c.json({ ...st, publicUrl: st.publicUrl ?? deps.publicUrl ?? null });
  });
  app.post('/api/v1/email/test', async (c) => {
    const a = c.get('actor'); requireOwnerStrict(a);
    const b = await body(c);
    const me = await D.getPerson(db, a.personId!);
    const to = optStr(b.to) ?? me.email ?? undefined;
    if (!to || !EMAIL.test(to)) throw new DomainError('validation', 422, { field: 'to' });
    if (!deps.mailer?.configured) throw new DomainError('email.not_configured', 503);
    const hn = await holdingName();
    const when = now().toISOString();
    const r = await sendMail(to, 'Управа: проверка отправки почты (' + hn + ')',
      'Это тестовое письмо из Управы (' + hn + '). Отправка почты настроена и работает.\nВремя: ' + when + '\n',
      '<p>Это тестовое письмо из Управы (<b>' + esc(hn) + '</b>).</p><p>Отправка почты настроена и работает.</p><p>Время: ' + esc(when) + '</p>');
    await audit(db, a, 'email.test', 'email', null, { decision: r.sent ? 'executed' : 'failed', payload: { to, sent: r.sent, error: r.error ?? null } });
    if (!r.sent) throw new DomainError('email.send_failed', 502, { reason: r.error });
    return c.json({ sent: true, to });
  });

  app.get('/api/v1/team/members', async (c) => {
    requireOwnerStrict(c.get('actor'));
    const rows = await db.query<any>(`SELECT id, display_name, email, role, is_owner, status, company_scope, created_at, password_changed_at,
      (password_hash IS NOT NULL) AS has_password, (totp_secret_ref IS NOT NULL OR totp_secret_sealed IS NOT NULL) AS totp_enabled,
      (SELECT max(created_at) FROM sessions s WHERE s.person_id = people.id) AS last_session_at
      FROM people WHERE holding_id = $1 ORDER BY is_owner DESC, created_at`, [deps.holdingId]);
    return c.json({ items: rows.map((r) => ({ id: r.id, displayName: r.display_name, email: r.email, role: r.is_owner ? 'owner' : r.role, status: r.status,
      companyScope: r.company_scope, createdAt: r.created_at, hasPassword: r.has_password, totpEnabled: r.totp_enabled, lastSessionAt: r.last_session_at })) });
  });

  app.get('/api/v1/team/members/:id', async (c) => {
    requireOwnerStrict(c.get('actor'));
    const id = c.req.param('id');
    if (!D.isUuid(id)) throw new DomainError('person.not_found', 404);
    const r = await D.one<any>(db, `SELECT id, display_name, email, role, is_owner, status, company_scope, created_at, password_changed_at,
      (password_hash IS NOT NULL) AS has_password, (totp_secret_ref IS NOT NULL OR totp_secret_sealed IS NOT NULL) AS totp_enabled,
      (SELECT max(created_at) FROM sessions s WHERE s.person_id = people.id) AS last_session_at,
      (SELECT count(*)::int FROM sessions s WHERE s.person_id = people.id AND s.revoked_at IS NULL AND s.expires_at > now()) AS active_sessions
      FROM people WHERE id = $1 AND holding_id = $2`, [id, deps.holdingId]);
    if (!r) throw new DomainError('person.not_found', 404);
    const recentAudit = await db.query<any>('SELECT id, occurred_at, action, object_type, object_id, company_id, decision FROM audit_log WHERE actor_id = $1 ORDER BY id DESC LIMIT 20', [id]);
    return c.json({
      id: r.id, displayName: r.display_name, email: r.email, role: r.is_owner ? 'owner' : r.role, status: r.status,
      companyScope: r.company_scope, createdAt: r.created_at, passwordChangedAt: r.password_changed_at,
      hasPassword: r.has_password, totpEnabled: r.totp_enabled, lastSessionAt: r.last_session_at,
      activeSessions: Number(r.active_sessions ?? 0), recentAudit,
    });
  });

  app.patch('/api/v1/team/members/:id', async (c) => {
    const a = c.get('actor'); requireOwnerStrict(a);
    const b = await body(c);
    const id = c.req.param('id');
    const r = await db.tx(async (q) => {
      const p = await D.one<D.PersonRow>(q, 'SELECT * FROM people WHERE id = $1 AND holding_id = $2 FOR UPDATE', [id, deps.holdingId]).catch(() => undefined);
      if (!p) throw new DomainError('person.not_found', 404);
      const curRole: Role = D.effectiveRole(p);
      const newRole = b.role === undefined ? curRole : role(b.role);
      const newStatus = b.status === undefined ? (p.status ?? 'active') : String(b.status);
      if (!['active', 'suspended'].includes(newStatus)) throw new DomainError('validation', 422, { field: 'status' });
      const rawScope = b.companyScope === undefined ? undefined : companyIds(b.companyScope);
      const scope = newRole === 'owner' && rawScope !== undefined ? null : rawScope;
      if (scope && scope.length > 0) {
        const existingCos = await q.query<{ id: string }>('SELECT id FROM companies WHERE holding_id = $1 AND id = ANY($2::uuid[])', [deps.holdingId, scope]);
        if (existingCos.length !== scope.length) throw new DomainError('validation', 422, { field: 'companyScope' });
      }
      const losesOwner = curRole === 'owner' && (p.status ?? 'active') === 'active' && (newRole !== 'owner' || newStatus !== 'active');
      if (losesOwner) {
        const n = (await D.one<{ n: number }>(q, "SELECT count(*)::int AS n FROM people WHERE holding_id = $1 AND (is_owner OR role = 'owner') AND status = 'active'", [deps.holdingId]))!.n;
        if (n <= 1) throw new DomainError('team.last_owner', 409);
      }
      if (p.id === a.personId && newStatus === 'suspended') throw new DomainError('team.cannot_suspend_self', 409);
      const email = b.email === undefined ? undefined : (b.email === null ? null : str(b.email, 'email').trim().toLowerCase());
      if (email && !EMAIL.test(email)) throw new DomainError('validation', 422, { field: 'email' });
      const name = optStr(b.displayName);
      await D.guarded(q.query(`UPDATE people SET role = $2, is_owner = ($2 = 'owner'), status = $3,
          company_scope = CASE WHEN $4::boolean THEN $5::uuid[] ELSE company_scope END,
          email = CASE WHEN $6::boolean THEN $7 ELSE email END, display_name = coalesce($8, display_name) WHERE id = $1`,
        [id, newRole, newStatus, scope !== undefined, scope ?? null, email !== undefined, email ?? null, name ?? null]));
      let revoked = 0;
      if (newStatus === 'suspended') revoked = (await q.query('UPDATE sessions SET revoked_at = now() WHERE person_id = $1 AND revoked_at IS NULL RETURNING 1', [id])).length;
      await audit(q, a, 'team.member.update', 'person', id, { payload: { from: { role: curRole, status: p.status ?? 'active' }, to: { role: newRole, status: newStatus }, companyScope: scope, revokedSessions: revoked } });
      return D.one<any>(q, 'SELECT id, display_name, email, role, status, company_scope FROM people WHERE id = $1', [id]);
    });
    return c.json({ id: r!.id, displayName: r!.display_name, email: r!.email, role: r!.role, status: r!.status, companyScope: r!.company_scope });
  });

  const inviteView = (r: any) => ({ id: r.id, email: r.email, fullName: r.full_name, role: r.role, companyIds: r.company_ids, invitedBy: r.invited_by,
    expiresAt: r.expires_at, acceptedAt: r.accepted_at, revokedAt: r.revoked_at, emailSentAt: r.email_sent_at, createdAt: r.created_at,
    state: r.accepted_at ? 'accepted' : r.revoked_at ? 'revoked' : new Date(r.expires_at) <= now() ? 'expired' : 'pending' });

  app.get('/api/v1/team/invitations', async (c) => {
    requireOwnerStrict(c.get('actor'));
    return c.json({ items: (await db.query<any>('SELECT * FROM invitations WHERE holding_id = $1 ORDER BY created_at DESC LIMIT 200', [deps.holdingId])).map(inviteView) });
  });

  app.post('/api/v1/team/invitations', async (c) => {
    const a = c.get('actor'); requireOwnerStrict(a);
    const b = await body(c);
    const email = str(b.email, 'email').trim().toLowerCase();
    if (!EMAIL.test(email)) throw new DomainError('validation', 422, { field: 'email' });
    const rl = role(b.role ?? 'auditor');
    const scope = companyIds(b.companyIds);
    const fullName = optStr(b.fullName) ?? null;
    const existing = await D.personByEmail(db, email);
    if (existing && existing.password_hash) throw new DomainError('team.email_taken', 409);
    const token = newToken();
    const inv = await db.tx(async (q) => {
      await q.query('UPDATE invitations SET revoked_at = now() WHERE holding_id = $1 AND lower(email) = $2 AND accepted_at IS NULL AND revoked_at IS NULL', [deps.holdingId, email]);
      const x = await D.one<any>(q, `INSERT INTO invitations(holding_id, email, full_name, role, company_ids, token_hash, invited_by, expires_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`, [deps.holdingId, email, fullName, rl, scope, sha(token), a.personId ?? null, new Date(now().getTime() + INVITE_TTL_MS)]);
      await audit(q, a, 'team.invitation.create', 'invitation', x!.id, { payload: { email, role: rl, companyIds: scope } });
      return x!;
    });
    const hn = await holdingName();
    const link = baseUrl(c) + '/#/invite?token=' + token;
    const hello = fullName ? fullName + ', здравствуйте!' : 'Здравствуйте!';
    const mail = await sendMail(email, 'Приглашение в Управу — ' + hn,
      hello + '\n\nВас пригласили в Управу холдинга «' + hn + '» с ролью «' + ROLE_RU[rl] + '».\nЧтобы активировать доступ и задать пароль, откройте ссылку (действует 7 дней):\n' + link + '\n\nЕсли вы не ожидали это письмо, просто проигнорируйте его.\n',
      '<p>' + esc(hello) + '</p><p>Вас пригласили в Управу холдинга «' + esc(hn) + '» с ролью «' + ROLE_RU[rl] + '».</p><p><a href="' + esc(link) + '">Активировать доступ и задать пароль</a> (ссылка действует 7 дней).</p><p>Если кнопка не открывается: ' + esc(link) + '</p>');
    if (mail.sent) await db.query('UPDATE invitations SET email_sent_at = now() WHERE id = $1', [inv.id]);
    await audit(db, a, mail.sent ? 'team.invitation.email_sent' : 'team.invitation.email_failed', 'invitation', inv.id, { decision: mail.sent ? 'executed' : 'failed', payload: { email, error: mail.error ?? null } });
    return c.json({ ...inviteView({ ...inv, email_sent_at: mail.sent ? now() : null }), emailSent: mail.sent, emailError: mail.error ?? null, inviteUrl: link }, 201);
  });

  app.delete('/api/v1/team/invitations/:id', async (c) => {
    const a = c.get('actor'); requireOwnerStrict(a);
    const r = await db.tx(async (q) => {
      const x = await D.one<any>(q, 'UPDATE invitations SET revoked_at = now() WHERE id = $1 AND holding_id = $2 AND accepted_at IS NULL AND revoked_at IS NULL RETURNING *', [c.req.param('id'), deps.holdingId]).catch(() => undefined);
      if (!x) throw new DomainError('team.invitation_not_found', 404);
      await audit(q, a, 'team.invitation.revoke', 'invitation', x.id, { payload: { email: x.email } });
      return x;
    });
    return c.json(inviteView(r));
  });

  const inviteValid = (i: any) => !!i && !i.accepted_at && !i.revoked_at && new Date(i.expires_at) > now();

  app.get('/api/v1/auth/invite/:token', async (c) => {
    const t = c.req.param('token');
    const i = t.length <= 200 ? await D.one<any>(db, 'SELECT * FROM invitations WHERE token_hash = $1', [sha(t)]) : undefined;
    if (!inviteValid(i)) throw new DomainError('invite.invalid', 404, { reason: !i ? 'unknown' : i.accepted_at ? 'accepted' : i.revoked_at ? 'revoked' : 'expired' });
    return c.json({ email: i.email, fullName: i.full_name, role: i.role, holdingName: await holdingName(), expiresAt: i.expires_at });
  });

  app.post('/api/v1/auth/invite/accept', async (c) => {
    const b = await body(c);
    const token = str(b.token, 'token');
    const password = checkPasswordPolicy(b.password);
    const fullName = optStr(b.fullName);
    const out = await db.tx(async (q) => {
      const i = await D.one<any>(q, 'SELECT * FROM invitations WHERE token_hash = $1 FOR UPDATE', [sha(token)]);
      if (!inviteValid(i)) throw new DomainError('invite.invalid', 404);
      const existing = await D.personByEmail(q, i.email);
      let personId: string;
      if (existing) {
        if (existing.password_hash) throw new DomainError('team.email_taken', 409);
        personId = existing.id;
        await q.query("UPDATE people SET password_hash = $2, role = $3, is_owner = ($3 = 'owner'), status = 'active', company_scope = $4, display_name = coalesce($5, display_name), password_changed_at = now() WHERE id = $1",
          [personId, D.hashPassword(password), i.role, i.company_ids, fullName ?? i.full_name]);
      } else {
        const p = await D.guarded(D.one<{ id: string }>(q, `INSERT INTO people(holding_id, display_name, email, role, is_owner, status, company_scope, password_hash, password_changed_at)
          VALUES ($1,$2,$3,$4,$4 = 'owner','active',$5,$6, now()) RETURNING id`, [i.holding_id, fullName ?? i.full_name ?? i.email, i.email, i.role, i.company_ids, D.hashPassword(password)]));
        personId = p!.id;
      }
      await q.query('UPDATE invitations SET accepted_at = now() WHERE id = $1', [i.id]);
      const ttl = await D.getSetting<number>(q, 'session.web');
      const s = await D.createSession(q, { personId, channel: 'web', ttlSeconds: ttl, now: now() });
      await D.appendAudit(q, { actorKind: i.role === 'owner' ? 'owner' : 'observer', actorId: personId, action: 'team.invitation.accept', objectType: 'invitation', objectId: i.id, channel: 'web', payload: { email: i.email, role: i.role } });
      return { personId, s, role: i.role };
    });
    return c.json({ token: out.s.token, expiresAt: out.s.expiresAt, channel: 'web', personId: out.personId, role: out.role });
  });

  app.post('/api/v1/auth/password', async (c) => {
    const a = c.get('actor');
    if (!a.personId) throw new DomainError('auth.owner_only', 403);
    const b = await body(c);
    const next = checkPasswordPolicy(b.newPassword);
    const p = (await D.one<D.PersonRow>(db, 'SELECT * FROM people WHERE id = $1', [a.personId]))!;
    if (!D.checkPassword(str(b.currentPassword, 'currentPassword'), p.password_hash ?? null)) throw new DomainError('auth.invalid_credentials', 401);
    await db.tx(async (q) => {
      await q.query('UPDATE people SET password_hash = $2, password_changed_at = now() WHERE id = $1', [p.id, D.hashPassword(next)]);
      const revoked = (await q.query('UPDATE sessions SET revoked_at = now() WHERE person_id = $1 AND revoked_at IS NULL AND token_hash <> $2 RETURNING 1', [p.id, sha(a.token)])).length;
      await audit(q, a, 'auth.password.change', 'person', p.id, { payload: { revokedSessions: revoked } });
    });
    return c.json({ changed: true });
  });

  app.post('/api/v1/auth/password-reset/request', async (c) => {
    const b = await body(c);
    const email = str(b.email, 'email').trim().toLowerCase();
    const p = EMAIL.test(email) ? await D.personByEmail(db, email) : undefined;
    if (p && p.status !== 'suspended' && p.password_hash) {
      const token = newToken();
      await db.query('UPDATE password_resets SET used_at = now() WHERE person_id = $1 AND used_at IS NULL', [p.id]);
      const row = await D.one<{ id: string }>(db, 'INSERT INTO password_resets(person_id, token_hash, expires_at) VALUES ($1,$2,$3) RETURNING id', [p.id, sha(token), new Date(now().getTime() + RESET_TTL_MS)]);
      const hn = await holdingName();
      const link = baseUrl(c) + '/#/reset-password?token=' + token;
      const mail = await sendMail(email, 'Управа: восстановление пароля (' + hn + ')',
        'Здравствуйте!\n\nДля вашей учётной записи в Управе (' + hn + ') запрошено восстановление пароля.\nЗадайте новый пароль по ссылке (действует 1 час):\n' + link + '\n\nЕсли вы не запрашивали восстановление, проигнорируйте это письмо — пароль останется прежним.\n',
        '<p>Здравствуйте!</p><p>Для вашей учётной записи в Управе (' + esc(hn) + ') запрошено восстановление пароля.</p><p><a href="' + esc(link) + '">Задать новый пароль</a> (ссылка действует 1 час).</p><p>Если вы не запрашивали восстановление, проигнорируйте это письмо.</p>');
      await D.appendAudit(db, { actorKind: p.is_owner ? 'owner' : 'observer', actorId: p.id, action: 'auth.password_reset.request', objectType: 'password_reset', objectId: row!.id, channel: 'web', payload: { sent: mail.sent } });
    }
    return c.json({ requested: true });
  });

  app.post('/api/v1/auth/password-reset/confirm', async (c) => {
    const b = await body(c);
    const token = str(b.token, 'token');
    const next = checkPasswordPolicy(b.password ?? b.newPassword);
    await db.tx(async (q) => {
      const r = await D.one<any>(q, 'SELECT * FROM password_resets WHERE token_hash = $1 FOR UPDATE', [sha(token)]);
      if (!r || r.used_at || new Date(r.expires_at) <= now()) throw new DomainError('auth.reset_invalid', 404);
      await q.query('UPDATE password_resets SET used_at = now() WHERE id = $1', [r.id]);
      await q.query('UPDATE people SET password_hash = $2, password_changed_at = now() WHERE id = $1', [r.person_id, D.hashPassword(next)]);
      await q.query('UPDATE sessions SET revoked_at = now() WHERE person_id = $1 AND revoked_at IS NULL', [r.person_id]);
      const p = await D.getPerson(q, r.person_id);
      await D.appendAudit(q, { actorKind: p.is_owner ? 'owner' : 'observer', actorId: p.id, action: 'auth.password_reset.confirm', objectType: 'password_reset', objectId: r.id, channel: 'web' });
    });
    return c.json({ changed: true });
  });

  app.get('/api/v1/auth/sessions', async (c) => {
    const a = c.get('actor');
    if (!a.personId) throw new DomainError('auth.owner_only', 403);
    const rows = await db.query<any>('SELECT token_hash, channel, created_at, expires_at FROM sessions WHERE person_id = $1 AND revoked_at IS NULL AND expires_at > $2 ORDER BY created_at DESC', [a.personId, now()]);
    const cur = sha(a.token);
    return c.json({ items: rows.map((r) => ({ id: r.token_hash.slice(0, 16), channel: r.channel, createdAt: r.created_at, expiresAt: r.expires_at, current: r.token_hash === cur })) });
  });
  app.delete('/api/v1/auth/sessions/:id', async (c) => {
    const a = c.get('actor');
    if (!a.personId) throw new DomainError('auth.owner_only', 403);
    const id = c.req.param('id');
    if (!/^[0-9a-f]{8,64}$/.test(id)) throw new DomainError('validation', 422, { field: 'id' });
    const rows = await db.query('UPDATE sessions SET revoked_at = now() WHERE person_id = $1 AND revoked_at IS NULL AND left(token_hash, length($2::text)) = $2 RETURNING token_hash', [a.personId, id]);
    if (!rows.length) throw new DomainError('not_found', 404);
    await audit(db, a, 'auth.session.revoke', 'session', id);
    return c.json({ revoked: rows.length });
  });
  app.post('/api/v1/auth/sessions/revoke-others', async (c) => {
    const a = c.get('actor');
    if (!a.personId) throw new DomainError('auth.owner_only', 403);
    const rows = await db.query('UPDATE sessions SET revoked_at = now() WHERE person_id = $1 AND revoked_at IS NULL AND token_hash <> $2 RETURNING 1', [a.personId, sha(a.token)]);
    await audit(db, a, 'auth.session.revoke_others', 'session', null, { payload: { revoked: rows.length } });
    return c.json({ revoked: rows.length });
  });

  const secretOf = async (p: D.PersonRow) => p.totp_secret_sealed ? unseal(deps, p.totp_secret_sealed) : (p.totp_secret_ref ? deps.secrets.get(p.totp_secret_ref) : undefined);
  app.get('/api/v1/auth/totp', async (c) => {
    const a = c.get('actor');
    if (!a.personId) throw new DomainError('auth.owner_only', 403);
    const p = (await D.one<D.PersonRow>(db, 'SELECT * FROM people WHERE id = $1', [a.personId]))!;
    return c.json({ enabled: !!(await secretOf(p)), pending: !!p.totp_pending_sealed });
  });
  app.post('/api/v1/auth/totp/setup', async (c) => {
    const a = c.get('actor');
    if (!a.personId) throw new DomainError('auth.owner_only', 403);
    const p = (await D.one<D.PersonRow>(db, 'SELECT * FROM people WHERE id = $1', [a.personId]))!;
    const secret = randomBytes(20);
    await db.query('UPDATE people SET totp_pending_sealed = $2 WHERE id = $1', [p.id, seal(deps, secret)]);
    const uri = 'otpauth://totp/' + encodeURIComponent('Управа:' + (p.email ?? p.display_name)) + '?secret=' + base32(secret) + '&issuer=' + encodeURIComponent('Управа') + '&algorithm=SHA1&digits=6&period=30';
    await audit(db, a, 'auth.totp.setup', 'person', p.id);
    return c.json({ secret: base32(secret), otpauthUri: uri });
  });
  app.post('/api/v1/auth/totp/enable', async (c) => {
    const a = c.get('actor');
    if (!a.personId) throw new DomainError('auth.owner_only', 403);
    const code = str((await body(c)).code, 'code');
    const p = (await D.one<D.PersonRow>(db, 'SELECT * FROM people WHERE id = $1', [a.personId]))!;
    const pending = unseal(deps, p.totp_pending_sealed);
    if (!pending) throw new DomainError('auth.totp_not_started', 409);
    if (!verifyTotp(pending, code, now())) throw new DomainError('auth.totp_invalid', 422);
    await db.query('UPDATE people SET totp_secret_sealed = totp_pending_sealed, totp_pending_sealed = NULL WHERE id = $1', [p.id]);
    await audit(db, a, 'auth.totp.enable', 'person', p.id);
    return c.json({ enabled: true });
  });

  app.patch('/api/v1/initiatives/:id', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const b = await body(c);
    const status = optStr(b.status);
    if (status && !['planned', 'active', 'paused', 'done', 'cancelled'].includes(status)) throw new DomainError('validation', 422, { field: 'status' });
    const r = await db.tx(async (q) => {
      const cur = await D.one<{ id: string; company_id: string }>(q, 'SELECT id, company_id FROM initiatives WHERE id = $1', [c.req.param('id')]).catch(() => undefined);
      if (!cur) throw new DomainError('not_found', 404);
      requireCompanyScope(a, cur.company_id);
      const x = await D.one<any>(q, 'UPDATE initiatives SET status = coalesce($2, status), title = coalesce($3, title), budget_minor = coalesce($4, budget_minor) WHERE id = $1 RETURNING *',
        [cur.id, status ?? null, optStr(b.title) ?? null, typeof b.budgetMinor === 'number' ? b.budgetMinor : null]).catch(() => undefined);
      if (!x) throw new DomainError('not_found', 404);
      await audit(q, a, 'initiative.update', 'initiative', x.id, { companyId: x.company_id, payload: { status: x.status, title: x.title } });
      return x;
    });
    return c.json(r);
  });

  app.get('/api/v1/constitution/versions', async (c) => {
    return c.json({ items: await db.query('SELECT id, version, content, content_hash, status, approved_by_card_id, decided_at, created_at FROM constitution_versions WHERE holding_id = $1 ORDER BY version DESC', [deps.holdingId]) });
  });
  app.post('/api/v1/constitution/versions', async (c) => {
    const a = c.get('actor'); requireOwnerStrict(a);
    const content = str((await body(c)).content, 'content').trim();
    if (content.length < 10 || content.length > 200_000) throw new DomainError('validation', 422, { field: 'content' });
    const r = await db.tx(async (q) => {
      await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['uprava.constitution']);
      const next = ((await D.one<{ v: number }>(q, 'SELECT coalesce(max(version),0)::int AS v FROM constitution_versions WHERE holding_id = $1', [deps.holdingId]))!.v) + 1;
      const x = await D.one<any>(q, 'INSERT INTO constitution_versions(holding_id, version, content, content_hash) VALUES ($1,$2,$3,$4) RETURNING id, version, content, content_hash, status, created_at',
        [deps.holdingId, next, content, sha(content)]);
      await audit(q, a, 'constitution.propose', 'constitution', x!.id, { payload: { version: next } });
      return x;
    });
    return c.json(r, 201);
  });
  app.post('/api/v1/constitution/versions/:id/publish', async (c) => {
    const a = c.get('actor'); requireOwnerStrict(a);
    const r = await db.tx(async (q) => {
      const v = await D.one<any>(q, 'SELECT * FROM constitution_versions WHERE id = $1 AND holding_id = $2', [c.req.param('id'), deps.holdingId]).catch(() => undefined);
      if (!v) throw new DomainError('not_found', 404);
      if (v.status !== 'proposed') throw new DomainError('constitution.already_decided', 409, { status: v.status });
      const open = await D.one<any>(q, "SELECT id, code FROM decision_cards WHERE card_type = 'constitution.change' AND params->>'versionId' = $1 AND status IN ('PENDING','AWAITING_SECOND_TAP')", [v.id]);
      if (open) return { card: open, reused: true };
      const { card } = await D.createCard(q, { cardType: 'constitution.change', actionClass: 'constitution.change', companyId: null, params: { versionId: v.id, version: v.version, contentHash: v.content_hash }, createdBy: { kind: 'owner', id: a.id }, ttlGroup: 'constitution', now: now() });
      await audit(q, a, 'constitution.publish', 'constitution', v.id, { decision: 'card', payload: { version: v.version, card: card.code } });
      return { card, reused: false };
    });
    return c.json({ cardId: r.card.id, code: r.card.code, reused: r.reused }, r.reused ? 200 : 202);
  });
}
