// The browser's key cookie is set only on Shrugbit's own host, `<random>.localhost:<port>`. A test that lets a
// browser in therefore sends /open with that Host and takes the cookie from the 200 answer; on plain localhost it gets none.
import http from 'node:http';
import { expect } from 'vitest';
import { readLocalHost, readLocalKey } from '../../src/secure/local-key.js';

export type OpenAnswer = { status: number; headers: http.IncomingHttpHeaders; body: string; setCookie: string[]; cookie: string };

/** One GET /open from outside any browser, to 127.0.0.1:<port>, with the Host the caller names. */
export function getOpen(port: number, openPath: string, host: string, extra: Record<string, string> = {}): Promise<OpenAnswer> {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: openPath, headers: { Host: host, ...extra } }, r => {
      let body = ''; r.setEncoding('utf8'); r.on('data', c => { body += c; });
      r.on('end', () => {
        const setCookie = (r.headers['set-cookie'] ?? []) as string[];
        resolve({ status: r.statusCode ?? 0, headers: r.headers, body, setCookie, cookie: setCookie.filter(c => !/Max-Age=0/i.test(c)).map(c => c.split(';')[0]).join('; ') });
      });
    }).on('error', reject);
  });
}

/** The vault's own host with its port, as the server sets it. Throws when the vault has none (the test would be wrong, not lenient). */
export function ownHostOf(root: string, port: number): string {
  const h = readLocalHost(root);
  if (!h) throw new Error('this vault has no own host name yet');
  return `${h}:${port}`;
}

/** Opens the way Shrugbit lets a browser in: /open with the right key on the own host. Expects the 200 page that sets the cookie. */
export async function openOnOwnHost(port: number, root: string, next = '/'): Promise<OpenAnswer> {
  const a = await getOpen(port, `/open?k=${readLocalKey(root)}&next=${encodeURIComponent(next)}`, ownHostOf(root, port));
  if (a.status !== 200 || !a.cookie) throw new Error(`the open link on the own host gave ${a.status} and ${a.setCookie.length} cookies`);
  return a;
}

/** The same link on plain localhost: it must set NO live cookie (a stale-cookie clearing, Max-Age=0, is allowed and filtered out). */
export async function openOnPlainLocalhost(port: number, root: string, next = '/'): Promise<OpenAnswer> {
  return getOpen(port, `/open?k=${readLocalKey(root)}&next=${encodeURIComponent(next)}`, `localhost:${port}`);
}

/**
 * Lets a test browser in the way Shrugbit now does: the own host gets the 200 page and the cookie, and (kept from the old checks that
 * nothing leaks) the same link on plain localhost gets NO live cookie. Returns the cookie pair, `shrugbit_local_<port>=<key>`.
 */
export async function letBrowserIn(port: number, root: string, next = '/'): Promise<string> {
  const plain = await openOnPlainLocalhost(port, root, next);
  expect(plain.cookie, 'plain localhost must get no cookie').toBe('');
  expect(plain.setCookie.filter(c => !/Max-Age=0/i.test(c)), 'plain localhost must set no live cookie').toEqual([]);
  const own = await openOnOwnHost(port, root, next);
  expect(own.status).toBe(200);
  return own.cookie;
}

/**
 * For a test that has only the open link (the demo hands out one, not its vault folder): the link on plain localhost gives the own
 * host's name in its page (as it does for a browser) and no cookie; then the same link on that host gives the cookie.
 */
export async function letBrowserInByLink(openUrl: string): Promise<{ plain: OpenAnswer; own: OpenAnswer; cookie: string }> {
  const u = new URL(openUrl);
  const port = Number(u.port);
  const plain = await getOpen(port, u.pathname + u.search, u.host);
  expect(plain.cookie, 'plain localhost must get no cookie').toBe('');
  const host = /data-host="([0-9a-f]{32}\.localhost:\d+)"/.exec(plain.body)?.[1];
  if (!host) throw new Error('the open link on plain localhost did not name the own host');
  const own = await getOpen(port, u.pathname + u.search, host);
  return { plain, own, cookie: own.cookie };
}

/**
 * The browser key is taken only on the own host: a test that sends the key sends it there, as a browser does.
 * `http://<random>.localhost:<port>`: fetch resolves *.localhost to this computer, and a raw http.request to 127.0.0.1 names it as Host.
 */
export function ownOriginOf(root: string, port: number): string {
  return `http://${ownHostOf(root, port)}`;
}
