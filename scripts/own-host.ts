/**
 * How a script acts as the person's browser (2026-11-28, G4-1). The browser key's cookie is set only on Shrugbit's own host,
 * `<random>.localhost:<port>`, so a script opens the link with that Host, takes the cookie from the 200 answer, and sends every call
 * there, exactly as a browser does. No script builds the cookie by hand. Connections go to 127.0.0.1 only.
 */
import http from 'node:http';
import { readLocalHost, readLocalKey } from '../src/secure/local-key.js';

export interface Answer { status: number; text: string; headers: http.IncomingHttpHeaders }

/** One request to 127.0.0.1:<port> with the Host the caller names (a plain fetch cannot set it). */
export function rawAs(port: number, host: string, method: 'GET' | 'POST', route: string, headers: Record<string, string> = {}, body: string | null = null, timeoutMs = 120_000): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: route, agent: false, headers: { Host: host, ...headers, ...(body !== null ? { 'Content-Length': String(Buffer.byteLength(body)) } : {}) } }, r => {
      let text = '';
      r.setEncoding('utf8');
      r.on('data', c => { text += c; });
      r.on('error', reject);
      r.on('end', () => resolve({ status: r.statusCode ?? 0, text, headers: r.headers }));
    });
    const timer = setTimeout(() => req.destroy(new Error(`no answer in ${timeoutMs} ms`)), timeoutMs);
    req.on('close', () => clearTimeout(timer));
    req.on('error', reject);
    req.end(body ?? undefined);
  });
}

/** This vault's own host with its port, as the server sets it. */
export function ownHostOf(root: string, port: number): string {
  const h = readLocalHost(root);
  if (!h) throw new Error('this vault has no own host name yet');
  return `${h}:${port}`;
}

/** The live cookie an answer sets ('' when it sets none; an older cookie's clearing, Max-Age=0, is not one). */
export const cookieOf = (headers: http.IncomingHttpHeaders): string => (headers['set-cookie'] ?? []).filter(c => !/Max-Age=0/i.test(c)).map(c => c.split(';')[0]).join('; ');

export class PersonBrowser {
  cookie = '';
  private opening: Promise<void> | null = null;
  constructor(readonly port: number, readonly root: string) {}
  get host(): string { return ownHostOf(this.root, this.port); }
  get origin(): string { return `http://${this.host}`; }
  /** The open link on the own host, as `shrugbit open` ends: 200 and the cookie, or an error. */
  async open(next = '/'): Promise<Answer> {
    const a = await rawAs(this.port, this.host, 'GET', `/open?k=${readLocalKey(this.root)}&next=${encodeURIComponent(next)}`);
    const cookie = cookieOf(a.headers);
    if (a.status !== 200 || !cookie) throw new Error(`the open link on the own host answered ${a.status} and set ${cookie ? 'a' : 'no'} cookie`);
    this.cookie = cookie;
    return a;
  }
  private async ready(): Promise<void> {
    if (this.cookie) return;
    this.opening ??= this.open().then(() => undefined).finally(() => { this.opening = null; });
    await this.opening;
  }
  /** One call as the page makes it (opens first when this browser has not been let in). */
  async post(route: string, body: unknown = {}, timeoutMs = 120_000): Promise<Answer & { ms: number }> {
    await this.ready();
    const t = performance.now();
    const a = await rawAs(this.port, this.host, 'POST', route, { Cookie: this.cookie, Origin: this.origin, 'Content-Type': 'application/json' }, JSON.stringify(body), timeoutMs);
    return { ...a, ms: performance.now() - t };
  }
  async get(route: string): Promise<Answer> {
    await this.ready();
    return rawAs(this.port, this.host, 'GET', route, { Cookie: this.cookie });
  }
}
