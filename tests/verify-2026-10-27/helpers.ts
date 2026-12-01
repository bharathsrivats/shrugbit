// Helpers for the 2026-10-27 verification suite (tests/verify-2026-10-27). Not a test file: vitest runs *.test.ts only.
// Every listener these tests open is on 127.0.0.1, on a port from 4700 to 4799 (phone: 4700-4729, headers: 4730-4769;
// 4790-4799 are left closed on purpose, as the addresses of a model, a demand board and shops that must not answer).
import http from 'node:http';
import net from 'node:net';

const FORBIDDEN = new Set([3456, 3470, 3471, 3472, 8771, 3930, 3961]);

/** Listens on the first free port of [from, to] on 127.0.0.1. */
export async function listenIn(server: http.Server | net.Server, from: number, to: number): Promise<number> {
  for (let p = from; p <= to; p++) {
    if (FORBIDDEN.has(p)) continue;
    try {
      await new Promise<void>((resolve, reject) => {
        const onError = (e: Error) => { server.off('listening', onListening); reject(e); };
        const onListening = () => { server.off('error', onError); resolve(); };
        server.once('error', onError);
        server.once('listening', onListening);
        server.listen(p, '127.0.0.1');
      });
      return p;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw e;
    }
  }
  throw new Error(`no free port between ${from} and ${to}`);
}

/** A port of [from, to] that nothing listens on right now (for servers that must know their port before listening). */
export async function freeIn(from: number, to: number, skip: number[] = []): Promise<number> {
  for (let p = from; p <= to; p++) {
    if (FORBIDDEN.has(p) || skip.includes(p)) continue;
    const s = net.createServer();
    const ok = await new Promise<boolean>(resolve => { s.once('error', () => resolve(false)); s.listen(p, '127.0.0.1', () => s.close(() => resolve(true))); });
    if (ok) return p;
  }
  throw new Error(`no free port between ${from} and ${to}`);
}

export type Res = { status: number; headers: http.IncomingHttpHeaders; text: string; json: () => any };

/** One HTTP request to 127.0.0.1:port. `path` is sent as written (absolute-form targets included). */
export function request(port: number, method: string, path: string, o: { headers?: Record<string, string>; body?: unknown; form?: Record<string, string>; raw?: string } = {}): Promise<Res> {
  return new Promise((resolve, reject) => {
    let body: string | undefined;
    const headers: Record<string, string> = { ...(o.headers ?? {}) };
    if (o.form) { body = new URLSearchParams(o.form).toString(); headers['Content-Type'] = 'application/x-www-form-urlencoded'; }
    else if (o.raw !== undefined) body = o.raw;
    else if (o.body !== undefined) { body = typeof o.body === 'string' ? o.body : JSON.stringify(o.body); headers['Content-Type'] ??= 'application/json'; }
    if (body !== undefined) headers['Content-Length'] = String(Buffer.byteLength(body));
    const r = http.request({ host: '127.0.0.1', port, method, path, headers, agent: false }, res => {
      let t = '';
      res.setEncoding('utf8');
      res.on('data', c => { t += c; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text: t, json: () => JSON.parse(t) }));
    });
    r.setTimeout(120_000, () => r.destroy(new Error(`${method} ${path.slice(0, 80)} took over 120 s`)));
    r.on('error', reject);
    if (body !== undefined) r.write(body);
    r.end();
  });
}

/** Bytes written straight to the socket (a request Node's client would not send), and everything the server answers. */
export function rawRequest(port: number, text: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const s = net.connect(port, '127.0.0.1', () => s.write(text));
    let out = '';
    s.setEncoding('latin1');
    s.on('data', d => { out += d; });
    s.on('end', () => resolve(out));
    s.on('close', () => resolve(out));
    s.on('error', reject);
    s.setTimeout(10_000, () => { s.destroy(); resolve(out); });
  });
}

/** A found value, shown only as its first two characters and its length. */
export const masked = (v: string) => `${v.slice(0, 2)}… (${v.length} chars)`;

/**
 * A tripwire on outgoing connections: any socket this process tries to open to an address other than this computer's
 * loopback is refused before it connects, and recorded. Returns the record and a function that removes the tripwire.
 */
export function outgoingTripwire(): { attempts: string[]; restore: () => void } {
  const attempts: string[] = [];
  const proto = net.Socket.prototype as unknown as { connect: (...a: unknown[]) => unknown };
  const original = proto.connect;
  const loopback = (h: unknown) => h === undefined || h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]';
  proto.connect = function patched(this: net.Socket, ...args: unknown[]) {
    const first = args[0];
    const opts = (Array.isArray(first) ? first[0] : first) as { host?: string; port?: number; path?: string } | number | string;
    const host = typeof opts === 'object' && opts !== null ? opts.host : typeof args[1] === 'string' ? args[1] : undefined;
    const isPipe = typeof opts === 'object' && opts !== null && typeof opts.path === 'string';
    if (!isPipe && !loopback(host)) {
      attempts.push(String(host));
      process.nextTick(() => this.destroy(new Error(`tripwire: no connection to ${String(host)} from this test`)));
      return this;
    }
    return original.apply(this, args);
  };
  return { attempts, restore: () => { proto.connect = original; } };
}
