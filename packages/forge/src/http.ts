/**
 * JSON-over-HTTP(S) client on node:http/https for forges: self-hosted base URLs with custom ports and paths,
 * an extra trusted CA (internal PKI) and optional mTLS. TLS verification is never switched off.
 */
import http from 'node:http';
import https from 'node:https';

export interface TlsOptions { ca?: string; cert?: string; key?: string; servername?: string }
export type HttpMethod = 'GET' | 'POST' | 'PUT';
export interface HttpRequest { method: HttpMethod; url: URL; headers: Record<string, string>; body?: string; timeoutMs: number; tls?: TlsOptions }
export interface HttpResponse { status: number; headers: Record<string, string>; body: string }
export class HttpTransportError extends Error {
  constructor(readonly kind: 'timeout' | 'network', message: string) { super(message); this.name = 'HttpTransportError'; }
}
export type HttpTransport = (r: HttpRequest) => Promise<HttpResponse>;

const MAX_BODY = 16 * 1024 * 1024;

export const nodeHttpTransport: HttpTransport = (r) => new Promise((resolve, reject) => {
  const isHttps = r.url.protocol === 'https:';
  const opts: https.RequestOptions = {
    method: r.method, timeout: r.timeoutMs,
    headers: { ...r.headers, ...(r.body !== undefined ? { 'content-length': String(Buffer.byteLength(r.body)) } : {}) },
  };
  if (isHttps) {
    opts.rejectUnauthorized = true;
    if (r.tls?.ca) opts.ca = r.tls.ca;
    if (r.tls?.cert) opts.cert = r.tls.cert;
    if (r.tls?.key) opts.key = r.tls.key;
    if (r.tls?.servername) opts.servername = r.tls.servername;
  }
  const req = (isHttps ? https : http).request(r.url, opts, (res) => {
    const chunks: Buffer[] = []; let size = 0;
    res.on('data', (c: Buffer) => { size += c.length; if (size > MAX_BODY) { req.destroy(new HttpTransportError('network', 'response too large')); return; } chunks.push(c); });
    res.on('end', () => {
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) headers[k] = Array.isArray(v) ? v.join(', ') : v;
      resolve({ status: res.statusCode ?? 0, headers, body: Buffer.concat(chunks).toString('utf8') });
    });
    res.on('error', (e) => reject(new HttpTransportError('network', e.message)));
  });
  req.on('timeout', () => { req.destroy(new HttpTransportError('timeout', 'request timed out')); });
  req.on('error', (e) => reject(e instanceof HttpTransportError ? e : new HttpTransportError('network', e.message)));
  if (r.body !== undefined) req.write(r.body);
  req.end();
});
