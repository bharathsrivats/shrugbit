/**
 * The key that lets a browser into Shrugbit on this computer (2026-10-20). Until then the local server checked only the
 * Origin header, which any program can write: an independent red-team read an Iron Chest value, a private note and minted
 * an app token with one `curl` from another process. Now every page and call needs a cookie holding this key. The key lives
 * in a file only this account can read; Shrugbit hands it to the browser once, through a link it opens itself (the menu-bar
 * app, `shrugbit open`, or the link printed when it starts). No password: another account, a sandboxed app or a web page
 * cannot read the file, so it cannot get in.
 *
 * 2026-11-28 (green audit 4, G4-1): browsers send a cookie on `localhost` to every port, so whatever else listened on
 * `http://localhost:<another port>` (a Docker container, another app, another account on this Mac) got the key the moment the
 * browser visited it, and a web page can cause that visit with one redirect. Now the browser's cookie lives only on a host of its
 * own, `<32 random hex>.localhost:<port>` (a second file, `local-host`, readable by this account only), which a browser sends to no
 * other host; the key is replaced once when that host is first made, so a key already copied from an old cookie opens nothing.
 * Every page on plain `localhost` that has no key says how to get in and nothing more: no script, no own-host name. Only the open
 * link's page (the request already proved the key) carries one fixed script, which moves the browser on to the own host.
 */
import fs from 'node:fs';
import path from 'node:path';
import type http from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';

const FILE = 'local-key';
const HOST_FILE = 'local-host';
const VALID = /^[0-9a-f]{64}$/;
const VALID_HOST = /^[0-9a-f]{32}$/;

export const localKeyFile = (home: string) => path.join(home, FILE);
export const localHostFile = (home: string) => path.join(home, HOST_FILE);

/** This vault's own browser host name (without the port), or null when there is none or it is not well formed. */
export function readLocalHost(home: string): string | null {
  try {
    const h = fs.readFileSync(localHostFile(home), 'utf8').trim();
    return VALID_HOST.test(h) ? `${h}.localhost` : null;
  } catch {
    return null;
  }
}

/** The one place the browser's cookie is set and the open link finally lands: `<random>.localhost:<port>`. */
export const localOrigin = (host: string, port: number) => `http://${host}:${port}`;

/** This vault's key, made on first use (readable by this account only). */
export function ensureLocalKey(home: string): string {
  const existing = readLocalKey(home);
  if (existing && readLocalHost(home)) return existing;
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  if (existing) {
    // A key from before the own host (G4-1): browsers held it as a cookie on plain localhost and sent it to every port, so it
    // is replaced, and only then is the host made (a stop in between replaces it again on the next start, which loosens nothing).
    // The new key reaches the file in one rename: a reader sees the old or the new. The old key is not kept: it opens nothing now.
    // The temporary name is one the backup and the vault's file lists already leave out (`local-key.damaged-`).
    const f = localKeyFile(home);
    const tmp = `${f}.damaged-new-${process.pid}`;
    fs.writeFileSync(tmp, `${randomBytes(32).toString('hex')}\n`, { mode: 0o600 });
    fs.renameSync(tmp, f);
    fs.chmodSync(f, 0o600);
    ensureLocalHostFile(home);
    const now = readLocalKey(home);
    if (!now) throw new Error('the local key could not be replaced; start Shrugbit again');
    return now;
  }
  const key = randomBytes(32).toString('hex');
  try {
    fs.writeFileSync(localKeyFile(home), `${key}\n`, { mode: 0o600, flag: 'wx' });
  } catch (e) {
    // Two processes starting at once: the first one's key stands.
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    const won = readLocalKey(home);
    if (won) { ensureLocalHostFile(home); return won; }
    // There but not a key (2026-10-22: turning encryption on used to seal it). A new key only means each browser opens
    // Shrugbit once more with the new link, which loosens nothing; the old file is kept beside it, not deleted. A file
    // written in the last two seconds may be another process's half-written key, so that case is still refused.
    const f = localKeyFile(home);
    if (Date.now() - fs.statSync(f).mtimeMs < 2000) throw new Error('the local key file is being written; start Shrugbit again in a moment');
    fs.renameSync(f, `${f}.damaged-${new Date().toISOString().replace(/[:.]/g, '-')}`);
    return ensureLocalKey(home);
  }
  fs.chmodSync(localKeyFile(home), 0o600);
  ensureLocalHostFile(home);
  return readLocalKey(home) ?? key;
}

/** Makes the own host's file once (readable by this account only); a second process starting at once keeps the first one's. */
function ensureLocalHostFile(home: string): void {
  if (readLocalHost(home)) return;
  try {
    fs.writeFileSync(localHostFile(home), `${randomBytes(16).toString('hex')}\n`, { mode: 0o600, flag: 'wx' });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    if (readLocalHost(home)) return;
    // There but not a host name: kept beside, and a new one made.
    const f = localHostFile(home);
    fs.renameSync(f, `${f}.damaged-${new Date().toISOString().replace(/[:.]/g, '-')}`);
    fs.writeFileSync(f, `${randomBytes(16).toString('hex')}\n`, { mode: 0o600, flag: 'wx' });
  }
  fs.chmodSync(localHostFile(home), 0o600);
}

export function readLocalKey(home: string): string | null {
  try {
    const k = fs.readFileSync(localKeyFile(home), 'utf8').trim();
    return VALID.test(k) ? k : null;
  } catch {
    return null;
  }
}

/** Cookies on localhost are shared by every port, so each Shrugbit (a workspace, the practice vault) has its own name. */
export const localCookieName = (port: number) => `shrugbit_local_${port}`;

/** Set only on the own host (no Domain: a browser sends it back to that host alone, never to plain localhost or its other ports). */
export function localCookie(port: number, key: string): string {
  return `${localCookieName(port)}=${key}; HttpOnly; SameSite=Lax; Path=/; Max-Age=34560000`;
}

/** Tells a browser to forget the cookie an older Shrugbit left on plain localhost (its key is replaced; this only tidies). */
export const staleLocalCookie = (port: number) => `${localCookieName(port)}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`;

/** Whether the request carries this Shrugbit's key. Compared in constant time. */
export function hasLocalKey(req: http.IncomingMessage, port: number, key: string): boolean {
  const name = localCookieName(port);
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k !== name) continue;
    const got = Buffer.from(v.join('='));
    const want = Buffer.from(key);
    return got.length === want.length && timingSafeEqual(got, want);
  }
  return false;
}

export function sameKey(given: unknown, key: string): boolean {
  if (typeof given !== 'string') return false;
  const a = Buffer.from(given);
  const b = Buffer.from(key);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Only a path on this same Shrugbit may follow the key: never another site. */
export function safeNext(next: unknown): string {
  return typeof next === 'string' && /^\/(?![/\\])[^\s]*$/.test(next) && !/^\/\.\.?(\/|$)/.test(next) ? next : '/';
}

/** The link that opens this Shrugbit in a browser and hands it the key. */
export function openLink(port: number, key: string, next = '/'): string {
  return `http://localhost:${port}/open?k=${key}&next=${encodeURIComponent(safeNext(next))}`;
}
