/**
 * OAuth 2.1 for apps that connect over the internet to a vault served
 * from a cloud server. Remote mode only (SHRUGBIT_PUBLIC_URL); on this computer apps use the tokens from the Apps page.
 *
 * What the clients need:
 * protected-resource metadata (RFC 9728) and authorization-server metadata (RFC 8414); a 401 from /mcp that points at the
 * former; client registration by Dynamic Client Registration (RFC 7591) or by a Client ID Metadata Document (an https URL
 * as client_id, fetched here); authorization code with PKCE S256 only; `iss` on the redirect (RFC 9207); tokens bound to
 * the resource (RFC 8707); refresh tokens rotated on every use; form-encoded token requests; `invalid_grant` on a bad grant.
 *
 * What Shrugbit adds: every approval creates an ordinary connection (grants.ts) with a preset the person picks on the consent
 * page, so everything the app may read is the same gate as for any other app; tokens are stored only as hashes, in the
 * vault (sealed with it); access tokens last an hour; a refresh token used twice (a sign of theft) revokes the connection.
 */
import path from 'node:path';
import https from 'node:https';
import dns from 'node:dns/promises';
import net from 'node:net';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { ensureHome } from '../home.js';
import { readTextIfExists, writeText } from '../secure/vault-fs.js';
import { withFileLock } from '../sentinel/chain.js';
import { RevokeNotSaved, createGrant, grantActive, loadGrants, revokeGrant } from './grants.js';
import { revokedHere } from './revoked-tokens.js';
import { steadyNow } from '../secure/steady-clock.js';
import { presetInput, type PresetId } from './presets.js';
import { laneInput, laneLabel, laneOfResource, laneResource, lanePath, laneTemplate, type LaneId } from './lanes.js';
import type { Silo } from '../context/silo.js';
import { REGISTRATION_WINDOW_MS } from './registration-limit.js';

export const ACCESS_TTL_MS = 3600_000;
export const REFRESH_TTL_MS = 30 * 24 * 3600_000;
const CODE_TTL_MS = 60_000;
/**
 * The most approved apps the sign-in file keeps. Since the review's second round a registration stores nothing
 * (see registerClient): only an app the owner approved and that redeemed its code is written here, so a stranger cannot fill it.
 * Room is made only from apps older than an hour with no code waiting; when there is none, the new one is refused (429).
 */
export const MAX_CLIENTS = 400;
/** A registration this recent, or one with an approval code waiting to be redeemed, is never dropped to make room. */
export const CLIENT_KEEP_MS = REGISTRATION_WINDOW_MS;

export interface OAuthClient { client_id: string; client_name: string; redirect_uris: string[]; created: string; kind: 'dcr' | 'cimd'; used?: string; /** The name as sent held invisible or direction marks (removed from client_name). */ name_marks?: boolean }
interface TokenRec { hash: string; kind: 'access' | 'refresh'; grantId: string; clientId: string; resource: string; exp: number; family: string; used?: boolean }
/** `regKey`: the secret that signs registrations (hex), made on first use, kept in the vault with the rest of this file. */
interface Store { v: 1; clients: OAuthClient[]; tokens: TokenRec[]; regKey?: string }

const file = (root?: string) => path.join(ensureHome(root).root, 'connect', 'oauth.json');
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const b64url = (b: Buffer) => b.toString('base64url');

function load(root?: string): Store {
  const raw = readTextIfExists(file(root));
  if (raw === null) return { v: 1, clients: [], tokens: [] };
  try {
    const j = JSON.parse(raw) as Store;
    if (j.v !== 1 || !Array.isArray(j.clients) || !Array.isArray(j.tokens)) throw new Error('bad');
    return j;
  } catch { throw new Error('the connection sign-in file is damaged; no app can sign in until it is repaired'); }
}
/**
 * Two clocks, by use. Deciding whether something is still live uses steadyNow (a date set back revives
 * nothing). Anything written or deleted uses the raw date: pruning by a clock that ran ahead after a mistaken forward jump deleted every
 * other app's renewal token for good, and lifetimes stamped from it outlived a restart. A caller's own `now` (tests, replays) is used
 * for both, as before. While the steady clock is ahead the result is a refusal, never a deletion.
 */
/*
 * Every read-change-write of the sign-in file runs under its file lock: the HTTP server and the stdio server
 * are two processes, and without it one could write over the other's change (a refresh token marked used put back to unused, a
 * revoked family's tokens restored). Re-entered in the same call (a refresh issues the new pair) it is taken once. A lock that
 * cannot be taken in 5 s throws: the sign-in or renewal is refused, nothing is written.
 */
const heldLocks = new Set<string>();
function underLock<R>(root: string | undefined, fn: () => R): R {
  const lock = `${file(root)}.lock`;
  if (heldLocks.has(lock)) return fn();
  heldLocks.add(lock);
  try { return withFileLock(lock, fn, 'the connection sign-in file is busy in another Shrugbit process; try again'); } finally { heldLocks.delete(lock); }
}
const liveNow = (now?: number) => now ?? steadyNow();
const writeNow = (now?: number) => now ?? Date.now();
function save(root: string | undefined, s: Store, now = Date.now()): void {
  writeText(file(root), JSON.stringify({ ...s, tokens: s.tokens.filter(t => t.exp > now) }));
}

/**
 * Remote mode refuses a key file: after every restart a hosted vault stays locked until its owner
 * signs in with the passphrase. SHRUGBIT_VAULT_KEY_FILE opens a vault by itself at start (secure/vault-fs.ts), which is right
 * for a server of the person's own with no login session, and wrong on a rented one: whoever restarts it, or copies its
 * disk, would get an open vault. Returns the plain reason when both are set, else null.
 */
export function remoteKeyFileRefusal(publicUrl = process.env.SHRUGBIT_PUBLIC_URL, keyFile = process.env.SHRUGBIT_VAULT_KEY_FILE): string | null {
  if (!publicUrl || !keyFile) return null;
  return 'SHRUGBIT_VAULT_KEY_FILE cannot be used with SHRUGBIT_PUBLIC_URL: a hosted vault stays locked after every restart until its owner signs in with the passphrase, so it never opens from a key file on the server. Remove SHRUGBIT_VAULT_KEY_FILE and start Shrugbit again.';
}

/** The same server address, ignoring a trailing slash (apps send the address the person typed). */
export const sameResource = (a: string, b: string) => a.replace(/\/+$/, '') === b.replace(/\/+$/, '');

// ---------- redirect URIs ----------

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** An https address, or a loopback http address (a desktop client such as Claude Code), with no fragment. */
export function validRedirect(u: string): boolean {
  let x: URL;
  try { x = new URL(u); } catch { return false; }
  if (x.hash || x.username || x.password) return false;
  if (x.protocol === 'https:') return true;
  return x.protocol === 'http:' && LOOPBACK.has(x.hostname);
}

/** Exact match; a loopback address matches on any port (RFC 8252, and Claude Code picks a new port each session). */
export function redirectMatches(registered: string[], given: string): boolean {
  if (registered.includes(given)) return true;
  let g: URL;
  try { g = new URL(given); } catch { return false; }
  if (g.protocol !== 'http:' || !LOOPBACK.has(g.hostname)) return false;
  return registered.some(r => { try { const x = new URL(r); return x.protocol === 'http:' && LOOPBACK.has(x.hostname) && x.hostname === g.hostname && x.pathname === g.pathname && x.search === g.search; } catch { return false; } });
}

// ---------- clients ----------

/**
 * An app's name as the approval page shows it: compatibility forms folded (NFKC), every
 * control and invisible formatting character removed (direction overrides, zero-width marks), so a name cannot be made to
 * read as another, and "Cl\u200baude" is checked as "Claude" by the spoof warning.
 */
export function cleanClientName(raw: string): string {
  return raw.normalize('NFKC').replace(/\p{Cf}+/gu, '').replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
}

/** Dynamic Client Registration (RFC 7591): a public client (no secret), its name and redirect addresses. */
/*
 * Registration stores nothing. A stranger's flood first evicted the owner's registration, then,
 * once eviction was stopped, filled the hourly count so the owner's app could not register at all. Now the client id is the
 * registration itself, signed: `s.<payload>.<mac>`, payload = base64url(JSON [name, return addresses, name had marks, issued at ms]),
 * mac = HMAC-SHA256 under a secret kept in this file (made once, sealed with the vault). Nothing is written and nothing is counted, so
 * there is no store and no count for a stranger to fill. The id is checked at every later step (signature, at most 30 days old, at
 * most SIGNED_ID_MAX characters, its fields read again by readRegistration); the app is written to the file only when the owner has
 * approved it and its code is redeemed (tokenGrant). The same as the phone door's (phone/stateless-client.ts), with a key that lasts.
 */
export const SIGNED_PREFIX = 's.';
export const SIGNED_ID_MAX = 4096;
export const SIGNED_CLIENT_TTL_MS = 30 * 24 * 3600_000;
const signedMac = (key: string, payload: string) => createHmac('sha256', Buffer.from(key, 'hex')).update(`shrugbit-client-v1\0${payload}`).digest();
const goodKey = (k: unknown): k is string => typeof k === 'string' && /^[0-9a-f]{64}$/.test(k);
function registrationKey(root?: string): string {
  const s = load(root);
  if (goodKey(s.regKey)) return s.regKey;
  return underLock(root, () => {
    const now = load(root);
    if (goodKey(now.regKey)) return now.regKey;
    const regKey = randomBytes(32).toString('hex');
    save(root, { ...now, regKey });
    return regKey;
  });
}

/** Dynamic Client Registration (RFC 7591): a public client (no secret), its name and redirect addresses, as a signed id; nothing is stored. */
export function registerClient(body: Record<string, unknown>, root?: string, now = new Date()): OAuthClient {
  const r = readRegistration(body);
  const payload = Buffer.from(JSON.stringify([r.client_name, r.redirect_uris, r.name_marks ? 1 : 0, now.getTime()]), 'utf8').toString('base64url');
  if (payload.length > SIGNED_ID_MAX) throw new OAuthError('invalid_client_metadata', 'the registration is too large');
  const clientId = `${SIGNED_PREFIX}${payload}.${signedMac(registrationKey(root), payload).toString('base64url')}`;
  if (clientId.length > SIGNED_ID_MAX) throw new OAuthError('invalid_client_metadata', 'the registration is too large');
  return { client_id: clientId, ...r, created: now.toISOString(), kind: 'dcr' };
}

/** The client a signed id stands for: right signature, not older than 30 days (nor from the future), fields that pass again; else null. */
export function signedClient(clientId: string, root?: string, now = Date.now()): OAuthClient | null {
  if (typeof clientId !== 'string' || clientId.length > SIGNED_ID_MAX || !clientId.startsWith(SIGNED_PREFIX)) return null;
  const parts = clientId.slice(SIGNED_PREFIX.length).split('.');
  if (parts.length !== 2 || !/^[A-Za-z0-9_-]+$/.test(parts[0]) || !/^[A-Za-z0-9_-]{43}$/.test(parts[1])) return null;
  let key: string | undefined;
  try { key = load(root).regKey; } catch { return null; }
  if (!goodKey(key)) return null;
  const want = signedMac(key, parts[0]);
  const got = Buffer.from(parts[1], 'base64url');
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const j: unknown = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    if (!Array.isArray(j) || j.length !== 4 || typeof j[0] !== 'string' || !Array.isArray(j[1]) || !Number.isSafeInteger(j[3])) return null;
    const at = j[3] as number;
    if (at > now + 60_000 || now - at > SIGNED_CLIENT_TTL_MS) return null;
    const r = readRegistration({ client_name: j[0], redirect_uris: j[1] });
    return { client_id: clientId, client_name: r.client_name, redirect_uris: r.redirect_uris, created: new Date(at).toISOString(), kind: 'dcr', ...(j[2] === 1 ? { name_marks: true } : {}) };
  } catch { return null; }
}

/** Writes an approved app whose id is signed to the sign-in file, once its code is redeemed (no-op for any other id). */
export function rememberApproved(clientId: string, root?: string): void {
  if (!clientId.startsWith(SIGNED_PREFIX)) return;
  if (load(root).clients.some(c => c.client_id === clientId)) return;
  const c = signedClient(clientId, root);
  if (c) rememberClient(c, root);
}

/**
 * A registration's fields, checked exactly as registerClient checks them, with nothing read or written. The phone door uses it to
 * answer a registration without storing anything.
 */
export function readRegistration(body: Record<string, unknown>): { client_name: string; redirect_uris: string[]; name_marks?: true } {
  const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris.filter((x): x is string => typeof x === 'string') : [];
  if (!uris.length || uris.length > 10 || !uris.every(validRedirect)) throw new OAuthError('invalid_redirect_uri', 'redirect_uris must be 1 to 10 https or loopback addresses');
  const method = body.token_endpoint_auth_method;
  if (method !== undefined && method !== 'none') throw new OAuthError('invalid_client_metadata', 'only public clients (token_endpoint_auth_method none) are supported');
  const name = typeof body.client_name === 'string' ? cleanClientName(body.client_name) : '';
  const marks = typeof body.client_name === 'string' && /\p{Cf}/u.test(body.client_name);
  return { client_name: name || 'An app', redirect_uris: uris, ...(marks ? { name_marks: true as const } : {}) };
}

/** Writes one client to the sign-in file (the phone door: only after a full approval). */
export function rememberClient(client: OAuthClient, root?: string): void { underLock(root, () => rememberClientIn(load(root), client, root)); }

function rememberClientIn(s: Store, client: OAuthClient, root?: string, now = Date.now()): void {
  // Claude registers a new client on every fresh connection: room is made from the oldest registrations, never used ones first.
  let clients = [...s.clients.filter(c => c.client_id !== client.client_id), client];
  if (clients.length > MAX_CLIENTS) {
    // Kept whatever happens (W6 F1): this one, any registered or used within the hour (a date that cannot be read, or one ahead of
    // now, counts as recent), and any with an approval code waiting. A stranger's flood can then only be refused, never evict.
    const recent = (iso: string | undefined) => { const t = iso === undefined ? NaN : Date.parse(iso); return Number.isNaN(t) ? iso !== undefined : now - t < CLIENT_KEEP_MS; };
    const kept = (c: OAuthClient) => c === client || recent(c.created) || recent(c.used) || codeWaiting(c.client_id);
    const room = clients.filter(c => !kept(c)).sort((a, b) => Number(!!a.used) - Number(!!b.used) || (Date.parse(a.created) || 0) - (Date.parse(b.created) || 0));
    const over = clients.length - MAX_CLIENTS;
    if (room.length < over) throw new OAuthError('temporarily_unavailable', 'too many apps registered in the last hour; try again later', 429);
    const gone = new Set(room.slice(0, over));
    clients = clients.filter(c => !gone.has(c));
  }
  save(root, { ...s, clients });
}

/** Client documents remembered for ten minutes; at most CIMD_CACHE_MAX, the oldest dropped first, so names sent by strangers cannot grow it without bound. */
export const CIMD_CACHE_MAX = 256;
const cimdCache = new Map<string, { at: number; client: OAuthClient | null }>();
function remember(clientId: string, entry: { at: number; client: OAuthClient | null }): void {
  cimdCache.delete(clientId);
  cimdCache.set(clientId, entry);
  while (cimdCache.size > CIMD_CACHE_MAX) cimdCache.delete(cimdCache.keys().next().value as string);
}
/** For tests: how many client documents are remembered. */
export const cimdCacheSize = () => cimdCache.size;

// Every range that is not the public internet (IANA special-purpose registries): private networks, loopback, link-local
// (including cloud metadata at 169.254.169.254), carrier-grade NAT, documentation, multicast, reserved, and the IPv6 forms
// that carry an IPv4 address (NAT64, 6to4, Teredo, IPv4-compatible). IPv4-mapped IPv6 is checked against the IPv4 rules.
// None of them serves a client
// document; the last two already fell outside 2000::/3 and are listed so the table reads as the registry does.
const NOT_PUBLIC = (() => {
  const b = new net.BlockList();
  for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.31.196.0', 24], ['192.52.193.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['192.175.48.0', 24], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) b.addSubnet(a, n, 'ipv4');
  for (const [a, n] of [['::', 96], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['100::', 64], ['100:0:0:1::', 64], ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['2620:4f:8000::', 48], ['3fff::', 20], ['5f00::', 16], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as const) b.addSubnet(a, n, 'ipv6');
  return b;
})();

// And only these can be public at all (fec0::1 and 4000::1 passed): IPv6 global unicast
// (2000::/3) and IPv4, which also covers IPv4-mapped IPv6 (checked against the IPv4 rules, like the list above).
const MAY_BE_PUBLIC = (() => { const b = new net.BlockList(); b.addSubnet('2000::', 3, 'ipv6'); b.addSubnet('0.0.0.0', 0, 'ipv4'); return b; })();

/** True for addresses on the public internet: never a private, local, metadata, reserved or tunnelled address. */
export function isPublicAddress(ip: string): boolean {
  const type = net.isIPv4(ip) ? 'ipv4' : net.isIPv6(ip) ? 'ipv6' : null;
  return type !== null && MAY_BE_PUBLIC.check(ip, type) && !NOT_PUBLIC.check(ip, type);
}

/**
 * A lookup that answers only the address already checked. Node 22 asks with { all: true } (it tries every address) and
 * refused the single-address answer, so no document was ever fetched: both shapes now.
 */
function pinnedLookup(address: string, family: number): NonNullable<https.RequestOptions['lookup']> {
  return ((_h: string, o: { all?: boolean }, cb: (...a: unknown[]) => void) => (o && o.all ? cb(null, [{ address, family }]) : cb(null, address, family))) as unknown as NonNullable<https.RequestOptions['lookup']>;
}

/** Fetches a small JSON document from a public https address, pinned to the address it was checked at (no rebinding), no redirects. */
export async function fetchPublicJson(url: string): Promise<unknown> {
  const u = new URL(url);
  if (u.protocol !== 'https:') throw new Error('not https');
  const addrs = await dns.lookup(u.hostname, { all: true });
  const ok = addrs.find(a => isPublicAddress(a.address));
  if (!ok || addrs.some(a => !isPublicAddress(a.address))) throw new Error('not a public address');
  return new Promise((resolve, reject) => {
    const req = https.request({ host: u.hostname, port: u.port || 443, path: `${u.pathname}${u.search}`, method: 'GET', headers: { Accept: 'application/json' }, timeout: 5000, lookup: pinnedLookup(ok.address, ok.family) }, res => {
      if (res.statusCode !== 200) { res.resume(); reject(new Error(`status ${res.statusCode}`)); return; }
      let size = 0;
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => { size += c.length; if (size > 64 * 1024) { req.destroy(new Error('too large')); return; } chunks.push(c); });
      res.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new Error('not JSON')); } });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end();
  });
}

/** A Client ID Metadata Document: the client_id is an https URL whose JSON names the client and its redirect addresses. */
export async function resolveClient(clientId: string, root?: string, fetcher: (url: string) => Promise<unknown> = fetchPublicJson, now = Date.now()): Promise<OAuthClient | null> {
  if (!clientId.startsWith('https://')) return load(root).clients.find(c => c.client_id === clientId) ?? signedClient(clientId, root, now);
  const hit = cimdCache.get(clientId);
  if (hit && now - hit.at < 10 * 60_000) return hit.client;
  let client: OAuthClient | null = null;
  try {
    const u = new URL(clientId);
    if (u.pathname === '/' || u.hash) throw new Error('a client id url needs a path');
    const doc = await fetcher(clientId) as Record<string, unknown>;
    const uris = Array.isArray(doc.redirect_uris) ? doc.redirect_uris.filter((x): x is string => typeof x === 'string') : [];
    if (doc.client_id === clientId && uris.length && uris.length <= 10 && uris.every(validRedirect)) {
      const name = typeof doc.client_name === 'string' ? cleanClientName(doc.client_name) : u.hostname;
      const marks = typeof doc.client_name === 'string' && /\p{Cf}/u.test(doc.client_name);
      client = { client_id: clientId, client_name: name || u.hostname, redirect_uris: uris, created: new Date(now).toISOString(), kind: 'cimd', ...(marks ? { name_marks: true } : {}) };
    }
  } catch { client = null; }
  remember(clientId, { at: now, client });
  return client;
}

// ---------- codes ----------

/**
 * The connection is created only when the app redeems the code, so an approval the app never completes leaves nothing behind.
 * A lane's code (lanes.ts) names its lane and the locked areas the person opened for it on the approval page.
 */
interface CodeRec { clientId: string; clientName: string; redirectUri: string; challenge: string; resource: string; preset: string; lane?: LaneId; open?: Silo[]; exp: number }

/**
 * Apps with an approval code issued and not yet redeemed or expired, across every Codes of this process (W6 F1): the sign-in file
 * never drops such an app's registration to make room, so the code the owner just approved can still be redeemed.
 */
const waitingCodes = new Map<string, number>();
function codeWaiting(clientId: string, now = steadyNow()): boolean {
  const exp = waitingCodes.get(clientId);
  if (exp === undefined) return false;
  if (exp > now) return true;
  waitingCodes.delete(clientId);
  return false;
}

/** How long a redeemed code is remembered, so a second use is seen as one (W6 F3), and the most remembered at once. */
const USED_CODE_MS = 10 * 60_000;
const USED_CODES_MAX = 10_000;

/**
 * Authorization codes: random, single use, one minute. Kept in memory: a restart means signing in again.
 * A code presented again after it was redeemed (the server SHOULD revoke every token
 * issued from it) is a copied code: `reused` names the connection its first redemption made, and the token endpoint revokes it.
 */
export class Codes {
  private m = new Map<string, CodeRec>();
  private used = new Map<string, { until: number; grantId?: string }>();
  issue(rec: Omit<CodeRec, 'exp'>, now = steadyNow()): string {
    const code = b64url(randomBytes(32));
    const exp = now + CODE_TTL_MS;
    this.m.set(sha(code), { ...rec, exp });
    waitingCodes.set(rec.clientId, Math.max(exp, waitingCodes.get(rec.clientId) ?? 0));
    return code;
  }
  redeem(code: string, now = steadyNow()): CodeRec | null {
    const k = sha(code);
    const r = this.m.get(k) ?? null;
    this.m.delete(k);
    if (r) {
      for (const [h, u] of this.used) if (u.until <= now) this.used.delete(h);
      while (this.used.size >= USED_CODES_MAX) this.used.delete(this.used.keys().next().value as string);
      this.used.set(k, { until: now + USED_CODE_MS });
    }
    return r && r.exp > now ? r : null;
  }
  /** Records the connection a code's redemption made, so a second use of the code can end it. */
  madeGrant(code: string, grantId: string): void {
    const u = this.used.get(sha(code));
    if (u) u.grantId = grantId;
  }
  /**
   * Whether this code was already redeemed: null when not (or too long ago to tell), else the connection its first redemption
   * made (undefined when that redemption failed and made none). The record is forgotten, so the revoke happens once.
   */
  reused(code: string, now = steadyNow()): { grantId?: string } | null {
    const k = sha(code);
    const u = this.used.get(k);
    if (!u || u.until <= now) return null;
    this.used.delete(k);
    return { grantId: u.grantId };
  }
}

export const s256 = (verifier: string) => b64url(createHash('sha256').update(verifier).digest());
export const validVerifier = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9._~-]{43,128}$/.test(v);

// ---------- tokens ----------

export class OAuthError extends Error {
  constructor(public code: string, message: string, public status = 400) { super(message); }
}

export function issueTokens(grantId: string, clientId: string, resource: string, root?: string, family = b64url(randomBytes(12)), nowIn?: number): { access_token: string; refresh_token: string; token_type: 'Bearer'; expires_in: number } {
  return underLock(root, () => {
    const now = writeNow(nowIn);
    const access = `sbo_${b64url(randomBytes(32))}`;
    const refresh = `sbr_${b64url(randomBytes(32))}`;
    const s = load(root);
    s.tokens.push({ hash: sha(access), kind: 'access', grantId, clientId, resource, exp: now + ACCESS_TTL_MS, family });
    s.tokens.push({ hash: sha(refresh), kind: 'refresh', grantId, clientId, resource, exp: now + REFRESH_TTL_MS, family });
    const client = s.clients.find(c => c.client_id === clientId);
    if (client) client.used = new Date(now).toISOString();
    save(root, s, now);
    return { access_token: access, refresh_token: refresh, token_type: 'Bearer', expires_in: Math.floor(ACCESS_TTL_MS / 1000) };
  });
}

function find(s: Store, token: string, kind: TokenRec['kind']): TokenRec | null {
  const h = Buffer.from(sha(token), 'hex');
  let hit: TokenRec | null = null;
  for (const t of s.tokens) { const b = Buffer.from(t.hash, 'hex'); if (t.kind === kind && b.length === h.length && timingSafeEqual(b, h)) hit = t; }
  return hit;
}

/** The connection an access token stands for, if the token is live and was issued for this resource. */
export function grantForAccess(token: string, resource: string, root?: string, now = steadyNow()): string | null {
  if (!/^sbo_[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const t = find(load(root), token, 'access');
  return t && t.exp > now && sameResource(t.resource, resource) ? t.grantId : null;
}

/**
 * For the access log only: the connection and address a live access token was issued for, whatever address it was used at.
 * Never grants anything (grantForAccess decides); it names the connection when a key is used at another lane's address.
 */
export function accessTokenInfo(token: string, root?: string, now = steadyNow()): { grantId: string; resource: string } | null {
  if (!/^sbo_[A-Za-z0-9_-]{43}$/.test(token)) return null;
  try {
    const t = find(load(root), token, 'access');
    return t && t.exp > now ? { grantId: t.grantId, resource: t.resource } : null;
  } catch { return null; }
}

/**
 * Whether a token is one this vault issued and could still honour: a refresh token that is live and not yet used, or a live
 * access token. Reads only; nothing is used up, rotated or revoked. A damaged or unreadable sign-in file answers false.
 * The public door uses it to let an approved app's renewal past the count that strangers fill (phone/public-entry.ts).
 */
export function tokenIsLive(token: string, root?: string, now = steadyNow()): boolean {
  const kind = /^sbr_[A-Za-z0-9_-]{43}$/.test(token) ? 'refresh' : /^sbo_[A-Za-z0-9_-]{43}$/.test(token) ? 'access' : null;
  if (!kind) return false;
  try {
    const t = find(load(root), token, kind);
    return !!t && t.exp > now && !t.used;
  } catch { return false; }
}

const hostOf = (u: string) => { try { return new URL(u).host.toLowerCase(); } catch { return ''; } };

/**
 * Refresh: rotate. A refresh token presented a second time means it was copied: the connection is revoked. `resource`: the
 * address the app names, which must be the one the token was issued for; when it names none, the token's own (a lane's key
 * stays that lane's; for a key made for /mcp nothing changes).
 */
export function refreshTokens(token: string, clientId: string, resource: string | null, root?: string, nowIn?: number): ReturnType<typeof issueTokens> {
  return underLock(root, () => {
    const now = liveNow(nowIn);
    const wrote = writeNow(nowIn);
    const s = load(root);
    const t = /^sbr_[A-Za-z0-9_-]{43}$/.test(token) ? find(s, token, 'refresh') : null;
    if (!t || t.exp <= now || t.clientId !== clientId || (resource !== null && !sameResource(t.resource, resource))) throw new OAuthError('invalid_grant', 'the refresh token is not valid');
    const g = loadGrants(root).find(x => x.id === t.grantId);
    // Ended on this computer, whatever this vault's own list says: a vault whose files were rolled back to a copy
    // from before the revoke still lists the connection as live, and its refresh token renewed it. Checked before the pause, so a
    // revoked app is never told to come back later. On the list: its tokens go, as for any revoked connection. A list that cannot
    // be read refuses the refresh and keeps the tokens (fail closed, nothing destroyed on a read error).
    if (g) {
      let ended: boolean;
      try { ended = revokedHere(g.tokenHash); } catch { throw new OAuthError('temporarily_unavailable', 'this computer\'s list of ended connections cannot be read; try again later', 503); }
      if (ended) {
        save(root, { ...s, tokens: s.tokens.filter(x => x.grantId !== t.grantId) }, wrote);
        throw new OAuthError('invalid_grant', 'the connection was revoked or has expired; connect again');
      }
    }
    // Paused by "Lock everything": come back later. Nothing is used up or deleted, so resuming lets the app straight back in.
    if (g && g.paused && !g.revoked) throw new OAuthError('temporarily_unavailable', 'the connection is paused by its owner; try again later', 503);
    // Ended only by the steady clock (a date that ran ahead): refused, and nothing is deleted.
    if (g && !grantActive(g, new Date(now)) && grantActive(g, new Date(wrote))) throw new OAuthError('invalid_grant', 'the connection has expired; connect again');
    if (!g || !grantActive(g, new Date(now))) {
      save(root, { ...s, tokens: s.tokens.filter(x => x.grantId !== t.grantId) }, wrote);
      throw new OAuthError('invalid_grant', 'the connection was revoked or has expired; connect again');
    }
    if (t.used) {
      // By itself, not by the person: a retry after a lost reply looks the same, so the notebook stays.
      // Stopped but not saved in the vault's list: refused all the same, and the owner's words (they name a file) never reach the app.
      try { revokeGrant(t.grantId, root, new Date(), { keepNotebook: true }); } catch (e) { if (!(e instanceof RevokeNotSaved && e.stopped)) throw e; }
      save(root, { ...s, tokens: s.tokens.filter(x => x.family !== t.family) }, wrote);
      throw new OAuthError('invalid_grant', 'the refresh token was already used; the connection has been revoked');
    }
    t.used = true;
    // A used refresh token is kept for as long as its family can still be used: every used token of the
    // family lives until the pair issued now runs out, and a later refresh moves them all on again. A copy presented at any
    // point while someone else holds a live token of the family is recognised as theft. They were kept for a day before, so
    // a copy that came back after 24 hours was refused without revoking anything, and whoever used it first kept the vault.
    for (const x of s.tokens) if (x.family === t.family && x.kind === 'refresh' && x.used) x.exp = Math.max(x.exp, wrote + REFRESH_TTL_MS);
    // Every access token of the family ends now too: only the newest pair is live.
    save(root, { ...s, tokens: s.tokens.filter(x => !(x.family === t.family && x.kind === 'access')) }, wrote);
    return issueTokens(t.grantId, clientId, t.resource, root, t.family, nowIn);
  });
}

/** RFC 7009: a revoked refresh token ends its whole family; an unknown token is not an error. */
export function revokeToken(token: string, root?: string, now = Date.now()): void {
  return underLock(root, () => {
    const s = load(root);
    const t = find(s, token, token.startsWith('sbr_') ? 'refresh' : 'access');
    if (!t) return;
    save(root, { ...s, tokens: s.tokens.filter(x => (t.kind === 'refresh' ? x.family !== t.family : x.hash !== t.hash)) }, now);
  });
}

// ---------- the endpoints' rules, shared by remote mode (server.ts) and phone mode (phone/public-entry.ts) ----------

/**
 * Checks an authorization request; throws an Error whose message is shown to the person. Never redirects to an address it
 * could not check: a request that fails here is answered on the vault's own page.
 */
export async function checkAuthorizeRequest(q: Record<string, string>, root: string, mcpResource: string, opts: { registeredOnly?: boolean; stateless?: { owns: (clientId: string) => boolean; resolve: (clientId: string) => OAuthClient | null } } = {}): Promise<{ client: OAuthClient; redirectUri: string; lane: LaneId | null; resource: string }> {
  if (q.response_type !== 'code') throw new Error('The app asked for an unsupported response type.');
  // registeredOnly (the phone door): a client id that is an address is refused without fetching anything, so a stranger cannot
  // make this computer fetch an address of their choosing (revealing where it is) before any pairing code has been checked.
  const document = !!q.client_id && q.client_id.startsWith('https://');
  // stateless: an id of the door's own stateless form is checked by the door alone (its window's
  // key), never looked up on disk, so one from a closed window is refused even after the same id was saved by an approval.
  const own = !!q.client_id && !!opts.stateless && opts.stateless.owns(q.client_id);
  const client = !q.client_id ? null : own ? opts.stateless!.resolve(q.client_id) : !(opts.registeredOnly && document) ? await resolveClient(q.client_id, root) : null;
  if (!client) throw new Error('The app is not registered, or its registration could not be read.');
  if (!q.redirect_uri || !redirectMatches(client.redirect_uris, q.redirect_uri)) throw new Error('The app asked to be sent back to an address it did not register.');
  if (q.code_challenge_method !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(q.code_challenge ?? '')) throw new Error('The app did not use PKCE (S256), which is required.');
  // The address the key will be for (RFC 8707): this vault's /mcp, or one lane's own address (lanes.ts).
  const lane = q.resource ? laneOfResource(q.resource, mcpResource) : null;
  if (lane === undefined) throw new Error('The app asked for a different server than this vault.');
  if ((q.state ?? '').length > 500) throw new Error('The request is malformed.');
  return { client, redirectUri: q.redirect_uri, lane, resource: lane ? laneResource(mcpResource, lane) : mcpResource };
}

/**
 * What the approval page's answer may make (remote mode and phone mode): for /mcp, the preset the person picked; for a lane's
 * address, that lane and nothing else, with only the locked areas its template is for, and only those the person ticked.
 * Returns the code's fields, or the plain reason it cannot be made.
 */
export function approvalScope(lane: LaneId | null, body: Record<string, unknown>, presetOk: (id: string) => boolean): { preset: string; lane?: LaneId; open?: Silo[] } | { refused: string } {
  if (!lane) {
    const preset = String(body.preset ?? 'assistant');
    return presetOk(preset) ? { preset } : { refused: 'choose what the app may read' };
  }
  const t = laneTemplate(lane)!;
  if (body.preset !== undefined && body.preset !== `lane:${lane}`) return { refused: `This address is the ${t.label} lane: it connects as that lane only.` };
  const asked = Array.isArray(body.open) ? body.open.filter((x): x is string => typeof x === 'string') : [];
  if (asked.some(x => !(t.mayOpen as string[]).includes(x))) return { refused: `The ${t.label} lane never reads that area.` };
  return { preset: `lane:${lane}`, lane, open: t.mayOpen.filter(s => asked.includes(s)) };
}

/** A token or revocation request's fields: form-encoded (what the specification asks for) or JSON (what some clients send). */
export function readOAuthForm(raw: string, contentType: string): Record<string, string> {
  try {
    if (contentType.includes('application/json')) {
      const j: unknown = JSON.parse(raw || '{}');
      if (typeof j !== 'object' || j === null || Array.isArray(j)) throw new Error('not an object');
      // Every field is text, as in a form: `code_verifier: ["<verifier>"]` was read as its text and accepted.
      // An array, object, number, true, false or null in any field refuses the whole request.
      const entries = Object.entries(j);
      if (entries.some(([, v]) => typeof v !== 'string')) throw new Error('a field is not text');
      return Object.fromEntries(entries) as Record<string, string>;
    }
    return Object.fromEntries(new URLSearchParams(raw));
  } catch { throw new OAuthError('invalid_request', 'the request body could not be read'); }
}

/**
 * The token endpoint: an authorization code (with its PKCE verifier, for the app and address it was issued to) becomes a
 * connection and its tokens; a refresh token is rotated. The connection exists only from here: an approval the app never
 * completes leaves nothing on the Apps page. `vendor` names the connection from the app's own name.
 */
export function tokenGrant(f: Record<string, string>, ctx: { codes: Codes; root: string; mcpResource: string; vendor?: (clientName: string) => string; laneVendorExtra?: string }): ReturnType<typeof issueTokens> & { scope: 'shrugbit' } {
  if (f.grant_type === 'authorization_code') {
    const rec = f.code ? ctx.codes.redeem(f.code) : null;
    if (!rec && f.code) {
      // A code used a second time (W6 F3): whoever holds a copy is not the only holder, so the connection the first use made ends, with
      // every token issued from it. As for a refresh token used twice, the notebook stays.
      const again = ctx.codes.reused(f.code);
      if (again?.grantId) {
        dropGrantTokens(again.grantId, ctx.root);
        try { revokeGrant(again.grantId, ctx.root, new Date(), { keepNotebook: true }); } catch (e) { if (!(e instanceof RevokeNotSaved && e.stopped)) throw e; }
        throw new OAuthError('invalid_grant', 'the code was already used; the connection it made has been revoked');
      }
    }
    if (!rec || rec.clientId !== f.client_id || rec.redirectUri !== f.redirect_uri) throw new OAuthError('invalid_grant', 'the code is not valid for this app and address');
    if (!validVerifier(f.code_verifier) || s256(f.code_verifier) !== rec.challenge) throw new OAuthError('invalid_grant', 'the code verifier does not match');
    if (f.resource && !sameResource(f.resource, rec.resource)) throw new OAuthError('invalid_target', 'the code was issued for another server');
    // A lane's code makes that lane's connection, for the agent that asked (lanes.ts); its key works only at the lane's address.
    const input = rec.lane
      ? laneInput(rec.lane, rec.clientName, { open: rec.open, vendorExtra: ctx.laneVendorExtra })
      : presetInput(rec.preset as PresetId, ctx.vendor ? ctx.vendor(rec.clientName) : rec.clientName);
    const { grant } = createGrant({ ...input, origin: 'manual', ...(rec.lane ? { agentHost: hostOf(rec.redirectUri) } : {}) }, ctx.root);
    ctx.codes.madeGrant(f.code, grant.id);
    // Approved and redeemed: only now is a signed registration written down (W6 F1), so the app stays known after its id's 30 days.
    rememberApproved(rec.clientId, ctx.root);
    return { ...issueTokens(grant.id, rec.clientId, rec.resource, ctx.root), scope: 'shrugbit' };
  }
  // A refresh that names no address keeps the token's own: a lane's key renews as that lane's (unchanged for /mcp).
  if (f.grant_type === 'refresh_token') return { ...refreshTokens(f.refresh_token ?? '', f.client_id ?? '', f.resource || null, ctx.root), scope: 'shrugbit' };
  throw new OAuthError('unsupported_grant_type', 'use authorization_code or refresh_token');
}

/** When a connection is revoked or expires, its tokens go with it. */
export function dropGrantTokens(grantId: string, root?: string): void {
  return underLock(root, () => {
    const s = load(root);
    if (s.tokens.some(t => t.grantId === grantId)) save(root, { ...s, tokens: s.tokens.filter(t => t.grantId !== grantId) });
  });
}

// ---------- metadata ----------

export function protectedResourceMetadata(publicUrl: string, lane: LaneId | null = null) {
  const base = publicUrl.replace(/\/+$/, '');
  // A lane's own document (RFC 9728, path-aware) names the lane's address as the resource, so the app asks for a key bound to it.
  if (lane) return { resource: `${base}${lanePath(lane)}`, authorization_servers: [base], scopes_supported: ['shrugbit'], bearer_methods_supported: ['header'], resource_name: `Shrugbit vault, ${laneLabel(lane)} lane` };
  return { resource: `${base}/mcp`, authorization_servers: [base], scopes_supported: ['shrugbit'], bearer_methods_supported: ['header'], resource_name: 'Shrugbit vault' };
}

export function authorizationServerMetadata(publicUrl: string, opts: { documents?: boolean } = {}) {
  const base = publicUrl.replace(/\/+$/, '');
  return {
    issuer: base,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/oauth/token`,
    registration_endpoint: `${base}/oauth/register`,
    revocation_endpoint: `${base}/oauth/revoke`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    client_id_metadata_document_supported: opts.documents ?? true,
    authorization_response_iss_parameter_supported: true,
    scopes_supported: ['shrugbit', 'offline_access'],
  };
}
