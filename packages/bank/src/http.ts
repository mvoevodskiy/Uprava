/**
 * Minimal JSON-over-HTTPS client on node:http/https: supports mTLS (client cert + key) and extra CA
 * (T-API servers use the Russian Trusted Root CA, which Node does not trust out of the box).
 */
import http from 'node:http';
import https from 'node:https';

export interface TlsOptions {
  /** PEM client certificate (mTLS, T-API secured methods in production). */
  cert?: string;
  /** PEM private key for the client certificate. */
  key?: string;
  /** Extra trusted CA PEM(s), e.g. the Russian Trusted Root CA + Sub CA. */
  ca?: string;
}

export interface HttpRequest {
  method: 'GET' | 'POST';
  url: URL;
  headers: Record<string, string>;
  body?: string;
  timeoutMs: number;
  tls?: TlsOptions;
}

export interface HttpResponse { status: number; headers: Record<string, string>; body: string }

export class HttpTransportError extends Error {
  constructor(readonly kind: 'timeout' | 'network', message: string) { super(message); this.name = 'HttpTransportError'; }
}

export type HttpTransport = (r: HttpRequest) => Promise<HttpResponse>;

export const nodeHttpTransport: HttpTransport = (r) => new Promise((resolve, reject) => {
  const isHttps = r.url.protocol === 'https:';
  const opts: https.RequestOptions = {
    method: r.method, headers: { ...r.headers, ...(r.body !== undefined ? { 'content-length': String(Buffer.byteLength(r.body)) } : {}) },
    timeout: r.timeoutMs,
  };
  if (isHttps && r.tls) {
    if (r.tls.cert) opts.cert = r.tls.cert;
    if (r.tls.key) opts.key = r.tls.key;
    if (r.tls.ca) opts.ca = r.tls.ca;
  }
  const req = (isHttps ? https : http).request(r.url, opts, (res) => {
    const chunks: Buffer[] = [];
    res.on('data', (c: Buffer) => chunks.push(c));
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
