/**
 * Outgoing mail for invitations, password resets and delivery checks.
 * SMTP_URL: smtp://user:pass@host:587 (STARTTLS) or smtps://user:pass@host:465 (implicit TLS).
 * SMTP_FROM: sender address. Nothing secret is ever logged or returned by the API.
 */
import nodemailer, { type Transporter } from 'nodemailer';

export interface MailMessage { to: string; subject: string; text: string; html?: string }
export interface MailResult { accepted: boolean; messageId?: string; response?: string }
export interface MailStatus {
  configured: boolean;
  host: string | null;
  port: number | null;
  security: 'starttls' | 'tls' | 'plain' | null;
  user: string | null;
  from: string | null;
  publicUrl: string | null;
}
export interface Mailer {
  readonly configured: boolean;
  status(): MailStatus;
  send(m: MailMessage): Promise<MailResult>;
  verify?(): Promise<boolean>;
}

interface Parsed { host: string; port: number; secure: boolean; user?: string; pass?: string; requireTLS: boolean }

export function parseSmtpUrl(raw: string): Parsed {
  const u = new URL(raw);
  const scheme = u.protocol.replace(':', '').toLowerCase();
  if (!['smtp', 'smtps'].includes(scheme)) throw new Error('SMTP_URL must start with smtp:// or smtps://');
  const implicitTls = scheme === 'smtps';
  const port = u.port ? Number(u.port) : implicitTls ? 465 : 587;
  const secure = implicitTls || port === 465;
  return {
    host: u.hostname, port, secure,
    user: u.username ? decodeURIComponent(u.username) : undefined,
    pass: u.password ? decodeURIComponent(u.password) : undefined,
    requireTLS: !secure,
  };
}

export class SmtpMailer implements Mailer {
  private transport: Transporter | undefined;
  private parsed: Parsed | undefined;
  constructor(private readonly url: string | undefined, private readonly from: string | undefined, private readonly publicUrl: string | undefined) {
    if (url) { try { this.parsed = parseSmtpUrl(url); } catch { this.parsed = undefined; } }
  }
  get configured() { return !!this.parsed && !!this.from; }
  status(): MailStatus {
    const p = this.parsed;
    return {
      configured: this.configured,
      host: p?.host ?? null, port: p?.port ?? null,
      security: p ? (p.secure ? 'tls' : 'starttls') : null,
      user: p?.user ?? null, from: this.from ?? null, publicUrl: this.publicUrl ?? null,
    };
  }
  private tx(): Transporter {
    if (!this.parsed) throw new Error('smtp_not_configured');
    if (!this.transport) {
      const p = this.parsed;
      this.transport = nodemailer.createTransport({
        host: p.host, port: p.port, secure: p.secure, requireTLS: p.requireTLS,
        auth: p.user ? { user: p.user, pass: p.pass ?? '' } : undefined,
        connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 30_000,
        tls: { minVersion: 'TLSv1.2' },
      });
    }
    return this.transport;
  }
  async verify(): Promise<boolean> { await this.tx().verify(); return true; }
  async send(m: MailMessage): Promise<MailResult> {
    if (!this.configured) throw new Error('smtp_not_configured');
    const info = await this.tx().sendMail({ from: this.from, to: m.to, subject: m.subject, text: m.text, html: m.html });
    const accepted = Array.isArray(info.accepted) ? info.accepted.length > 0 : true;
    return { accepted: accepted && !(info.rejected?.length), messageId: info.messageId, response: typeof info.response === 'string' ? info.response.replace(/\s+/g, ' ').slice(0, 120) : undefined };
  }
}

/** Test double: records messages instead of sending them. */
export class MemoryMailer implements Mailer {
  readonly sent: MailMessage[] = [];
  constructor(public configured = true) {}
  status(): MailStatus { return { configured: this.configured, host: this.configured ? 'smtp.test' : null, port: this.configured ? 587 : null, security: this.configured ? 'starttls' : null, user: this.configured ? 'test' : null, from: this.configured ? 'Uprava <no-reply@test>' : null, publicUrl: null }; }
  async send(m: MailMessage): Promise<MailResult> {
    if (!this.configured) throw new Error('smtp_not_configured');
    this.sent.push(m);
    return { accepted: true, messageId: 'mem-' + this.sent.length };
  }
}

export function mailerFromEnv(env: Record<string, string | undefined>): SmtpMailer {
  return new SmtpMailer(env.SMTP_URL || undefined, env.SMTP_FROM || undefined, env.UPRAVA_PUBLIC_URL?.replace(/\/+$/, '') || undefined);
}

export const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!));
