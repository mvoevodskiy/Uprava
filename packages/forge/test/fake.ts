import type { HttpRequest, HttpResponse, HttpTransport } from '../src/http';

export type Route = { method: string; path: RegExp; reply: (r: HttpRequest, m: RegExpMatchArray) => Partial<HttpResponse> & { json?: unknown } };

/** Scripted transport: first matching route answers; records every request. */
export function fakeTransport(routes: Route[]) {
  const calls: HttpRequest[] = [];
  const transport: HttpTransport = async (r) => {
    calls.push(r);
    for (const rt of routes) {
      const m = r.url.pathname.match(rt.path);
      if (rt.method === r.method && m) {
        const x = rt.reply(r, m);
        return { status: x.status ?? 200, headers: x.headers ?? {}, body: x.body ?? (x.json !== undefined ? JSON.stringify(x.json) : '') };
      }
    }
    return { status: 404, headers: {}, body: JSON.stringify({ message: '404 Not Found' }) };
  };
  return { transport, calls };
}
