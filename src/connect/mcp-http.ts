import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';
import { ConnectionsDamaged, authenticate, endedOnThisComputer, loadGrants, grantActive, laneMatches, type Grant } from './grants.js';
import { accessTokenInfo, grantForAccess, remoteKeyFileRefusal } from './oauth.js';
import { LaneSessions, laneMetadataPath, laneOfTarget, lanePath, type LaneId, type LaneSession } from './lanes.js';
import { homePaths, shrugbitHome } from '../home.js';
import { vaultStatus } from '../secure/vault-fs.js';
import { VaultError } from '../secure/crypto.js';
import { appendAccess } from './ledger.js';
import { ALL_VERSIONS, MODERN_VERSIONS, SUPPORTED_VERSIONS, handleMcp, modernMetaProblem, requestEra } from './mcp.js';
import { keepIdleConnections } from '../keep-alive.js';

export interface McpHttpOptions {
  port: number;
  host?: string;
  root?: string;
  /** Browser origins allowed to call. Default none: server-to-server clients send no Origin. */
  allowedOrigins?: string[];
  /** Remote mode: the vault's public https address. Apps may then sign in with OAuth (oauth.ts). */
  publicUrl?: string;
  /**
   * The public address is phone mode's door to the person's own computer (src/phone), not a vault on a rented server. A key
   * file there is the person's own setting, like the Keychain, so it is not refused: only a hosted vault never opens from
   * one (S12a-4). Found by the people simulator: with a key file set, the door signed an app in and then
   * answered every read "Shrugbit is locked. Its owner opens it by signing in at https://<name>.ts.net".
   */
  ownComputer?: boolean;
  /** Host names the owner declared this server answers at besides its own (`--allow-host`, the host of SHRUGBIT_PUBLIC_URL): behind Caddy or a tunnel. */
  allowHosts?: string[];
  /** Where the person's own page is served (for the link a proof request hands back). Default: the standard page port. */
  uiUrl?: string;
}

const MAX_BODY = 1024 * 1024;
export const HEADERS_TIMEOUT_MS = 10_000;
export const REQUEST_TIMEOUT_MS = 20_000;

function send(res: http.ServerResponse, status: number, body?: unknown, headers: Record<string, string> = {}): void {
  // The same floor as the vault's pages: an answer here is never a page to frame or run.
  const base = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", 'Referrer-Policy': 'no-referrer', ...headers };
  if (body === undefined) {
    res.writeHead(status, base);
    res.end();
    return;
  }
  res.writeHead(status, { 'Content-Type': 'application/json', ...base });
  res.end(JSON.stringify(body));
}

function readBody(req: http.IncomingMessage): Promise<string | null> {
  return new Promise(resolve => {
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    req.on('data', (c: Buffer) => {
      if (done) return;
      size += c.length;
      if (size > MAX_BODY) { done = true; resolve(null); req.resume(); return; }
      chunks.push(c);
    });
    req.on('end', () => { if (!done) { done = true; resolve(Buffer.concat(chunks).toString('utf8')); } });
    req.on('error', () => { if (!done) { done = true; resolve(null); } });
  });
}

/** Header values a client could not send as plain text arrive as =?base64?...?=. */
function headerText(v: string | string[] | undefined): string | null {
  if (typeof v !== 'string') return null;
  const m = /^=\?base64\?([A-Za-z0-9+/=]*)\?=$/.exec(v.trim());
  if (!m) return v;
  try { return Buffer.from(m[1], 'base64').toString('utf8'); } catch { return null; }
}

function rpcError(res: http.ServerResponse, status: number, id: unknown, code: number, message: string, data?: unknown): void {
  const rid = typeof id === 'string' || typeof id === 'number' ? id : null;
  send(res, status, { jsonrpc: '2.0', id: rid, error: { code, message, ...(data !== undefined ? { data } : {}) } });
}

function denied(root: string | undefined, detail: string, g?: Pick<Grant, 'id' | 'vendor' | 'agent' | 'lane'>): void {
  // Best effort: the log is sealed with the vault, so while it is locked a refusal cannot be written. It is still a refusal.
  // A key used at another lane's address names its connection (lanes.ts): the person sees which lane tried to cross.
  const who = g ? { grantId: g.id, vendor: g.vendor, ...(g.agent ? { agent: g.agent } : {}), ...(g.lane ? { lane: g.lane } : {}) } : { grantId: null, vendor: 'unknown' };
  try { appendAccess({ ...who, surface: 'mcp-http', action: 'auth', ids: [], bytes: 0, outcome: 'denied', detail }, root); } catch { /* locked */ }
}

/**
 * Refusals of a key nobody knows, per vault: one line a minute with a count, however many arrive. A stranger with no key could
 * otherwise write without limit into the person's sealed log, and push real reads off the table they read (300 lines in under a second). The count goes in the next line written, so a burst with nothing after it stays unwritten.
 */
const STRANGER_WINDOW_MS = 60_000;
const strangers = new Map<string, { at: number; more: number }>();
function strangerDenied(root: string | undefined, detail: string, now = Date.now()): void {
  const k = path.resolve(root ?? shrugbitHome());
  const s = strangers.get(k);
  if (s && now - s.at < STRANGER_WINDOW_MS) { s.more++; return; }
  strangers.set(k, { at: now, more: 0 });
  denied(root, s?.more ? `${detail} (and ${s.more} more just before)` : detail);
}

/**
 * Refusals of a known key (one used at another lane's address, or one whose connection is paused, revoked or ended): one line a
 * minute per connection and reason, with a count, as for strangers (200 such requests wrote 200 lines in 0.7 s).
 */
const knownRefused = new Map<string, { at: number; more: number }>();
function knownDenied(root: string | undefined, detail: string, g: Pick<Grant, 'id' | 'vendor' | 'agent' | 'lane'>, now = Date.now()): void {
  const k = `${path.resolve(root ?? shrugbitHome())}\u0000${g.id}\u0000${detail}`;
  const s = knownRefused.get(k);
  if (s && now - s.at < STRANGER_WINDOW_MS) { s.more++; return; }
  if (knownRefused.size >= 10_000) knownRefused.clear();
  knownRefused.set(k, { at: now, more: 0 });
  denied(root, s?.more ? `${detail} (and ${s.more} more just before)` : detail, g);
}

/**
 * Admission. Every app's call is answered on the same event loop as the person's own page, and the work of a
 * call (reading and judging the vault) runs without a pause. 550 calls at once from one app's key held the person's page for 8 to 13 s and
 * the health probe past 5 s; 16 steady clients on 2,000 notes kept /healthz over 2 s a third of the time. Now:
 * - the work of an app's call starts one at a time, each start on a later turn of the event loop, so the person's page, /healthz and every
 * other request that arrived meanwhile are answered between two calls (they never wait behind a whole queue);
 * - the turns go round the connections in order, so one app's burst does not make another app wait behind all of it;
 * - one connection may have at most PER_KEY calls in progress, all apps together at most WAITING waiting, and a call that waited
 * MAX_WAIT_MS for its turn is not started: each such call is refused at once in words ("busy"), with nothing read and nothing shared.
 * What an answered call contains is not changed: admission only decides when (or whether) the same call runs.
 */
export const ADMISSION = { PER_KEY: 16, WAITING: 128, MAX_WAIT_MS: 10_000 };
export const BUSY_MESSAGE = 'Shrugbit is busy, so nothing was shared. Try again in a moment.';
interface Turn { at: number; go: (started: boolean) => void }
const inProgress = new Map<string, number>();
const turns = new Map<string, Turn[]>();
let waiting = 0;
let pumping = false;
/** Counts of this process's admission, numbers only, in memory: for tests and the load harness (never sent to an app). */
export const admissionStats = { started: 0, refusedBusy: 0, refusedLate: 0, maxWaitMs: 0 };

function pump(): void {
  pumping = false;
  const now = Date.now();
  for (const [key, q] of turns) {
    // A call that waited too long is refused now; refusals cost nothing, so they are all made on this turn.
    while (q.length && now - q[0].at > ADMISSION.MAX_WAIT_MS) { waiting--; admissionStats.refusedLate++; q.shift()!.go(false); }
    if (!q.length) { turns.delete(key); continue; }
    const t = q.shift()!;
    waiting--;
    // This connection goes to the back of the round.
    turns.delete(key);
    if (q.length) turns.set(key, q);
    admissionStats.started++;
    admissionStats.maxWaitMs = Math.max(admissionStats.maxWaitMs, now - t.at);
    t.go(true);
    break;
  }
  if (waiting > 0 && !pumping) { pumping = true; setImmediate(pump); }
}

/** A place for one call of `key`: false at once when this connection already has PER_KEY calls in progress, or too many wait. */
// Counted by connection, after the key, its lane and its connection were checked: a revoked key or one used at
// another lane's address is refused for that reason (401, logged as such), never as "busy". An earlier version refused a key with PER_KEY
// calls in progress before looking it up again, which said "busy" to a key revoked meanwhile.
function enter(key: string): boolean {
  const n = inProgress.get(key) ?? 0;
  if (n >= ADMISSION.PER_KEY || waiting >= ADMISSION.WAITING) { admissionStats.refusedBusy++; return false; }
  inProgress.set(key, n + 1);
  return true;
}
function leave(key: string): void {
  const n = (inProgress.get(key) ?? 1) - 1;
  if (n <= 0) inProgress.delete(key); else inProgress.set(key, n);
}
/** Resolves true when the call may start (on a later turn of the event loop), false when it waited too long. */
function turn(key: string): Promise<boolean> {
  return new Promise(go => {
    const q = turns.get(key) ?? [];
    q.push({ at: Date.now(), go });
    turns.set(key, q);
    waiting++;
    if (!pumping) { pumping = true; setImmediate(pump); }
  });
}

/**
 * Requests a door in front of this server already checked the Host of (the phone's public door, src/phone/public-entry.ts, hands its
 * requests to a server that does not listen itself). Any other request is held to this server's own allowed Host list.
 */
const doorChecked = new WeakSet<http.IncomingMessage>();
export function hostCheckedByDoor(req: http.IncomingMessage): void { doorChecked.add(req); }

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);
const WILDCARD = new Set(['0.0.0.0', '::', '[::]']);
/** A host name or address as it appears in a Host header: lower case, an IPv6 address in brackets. */
const hostForm = (h: string) => { const x = h.trim().toLowerCase(); return x.includes(':') && !x.startsWith('[') ? `[${x}]` : x; };
/**
 * The names the owner declared for this server: `--allow-host` (comma-separated), and the host of SHRUGBIT_PUBLIC_URL,
 * for `shrugbit mcp --http` behind Caddy or a tunnel, which forwards the public name as the Host. A name with a port matches that port only;
 * a name without one matches it bare or with any port (a rebinding page chooses its own name, not the owner's).
 */
function declared(opts: McpHttpOptions): { exact: Set<string>; anyPort: Set<string> } {
  const exact = new Set<string>(), anyPort = new Set<string>();
  for (const raw of opts.allowHosts ?? []) {
    const h = raw.trim().toLowerCase();
    if (!h) continue;
    const m = /^(\[[^\]]+\]|[^:]+):(\d+)$/.exec(h);
    if (m) exact.add(`${hostForm(m[1])}:${m[2]}`); else anyPort.add(hostForm(h));
  }
  return { exact, anyPort };
}
/** The Host values this server answers, as the page's port does: a DNS-rebinding page sends its own name. */
function allowedHostsFor(server: http.Server, opts: McpHttpOptions): Set<string> {
  const out = new Set<string>();
  const a = server.address();
  const port = a && typeof a === 'object' ? a.port : null;
  if (port !== null) {
    for (const h of ['127.0.0.1', 'localhost', '[::1]']) out.add(`${h}:${port}`);
    const listen = (opts.host ?? '127.0.0.1').toLowerCase();
    if (WILDCARD.has(listen)) {
      // Listening beyond this machine (`shrugbit mcp --http --host 0.0.0.0`): this machine's addresses and names as other machines and
      // containers call it. Worked out on every request (not kept), so an address gained after a network change is answered at once.
      for (const list of Object.values(os.networkInterfaces())) for (const i of list ?? []) out.add(`${hostForm(i.address.replace(/%.*$/, ''))}:${port}`);
      const name = os.hostname().toLowerCase();
      const short = name.split('.')[0];
      for (const n of new Set([name, short, `${short}.local`, 'host.docker.internal'])) if (n) out.add(`${n}:${port}`);
    } else if (!LOOPBACK.has(listen)) out.add(`${hostForm(listen)}:${port}`);
  }
  if (opts.publicUrl) { const pub = new URL(opts.publicUrl); out.add(pub.host.toLowerCase()); if (!pub.port) out.add(`${pub.hostname.toLowerCase()}:443`); }
  return out;
}
function hostAllowed(server: http.Server, opts: McpHttpOptions, fixed: Set<string>, host: string): boolean {
  const h = host.toLowerCase();
  if (fixed.has(h)) return true;
  const d = declared(opts);
  if (d.exact.has(h)) return true;
  const bare = /^(\[[^\]]+\]|[^:]+)(?::\d+)?$/.exec(h)?.[1];
  if (bare && d.anyPort.has(bare)) return true;
  // A wildcard listener's addresses are looked up again now (see allowedHostsFor).
  return WILDCARD.has((opts.host ?? '').toLowerCase()) && allowedHostsFor(server, opts).has(h);
}

export function createMcpHttpServer(opts: McpHttpOptions): http.Server {
  const allowedOrigins = new Set(opts.allowedOrigins ?? []);
  let hosts: Set<string> | null = null;
  let hostsPort: unknown = undefined;
  // Sessions of connections with several lanes (soft lanes, lanes.ts), in memory only.
  const laneSessions = new LaneSessions();
  // A client that sends its request slowly is cut off: the headers within 10 s, the whole request (at most 1 MB) within 20 s, checked
  // every 2 s. Node's defaults were 60 s and 300 s, checked every 30 s. The answer itself is not timed: a local model may take longer.
  const server = keepIdleConnections(http.createServer({ headersTimeout: HEADERS_TIMEOUT_MS, requestTimeout: REQUEST_TIMEOUT_MS, connectionsCheckingInterval: 2_000 }, async (req, res) => {
    try {
      // Served over the internet (behind the HTTPS proxy): every answer tells the browser to use HTTPS only.
      if (opts.publicUrl) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
      // DNS rebinding guard, as on the page's port: a Host this server does not answer at is refused before anything else.
      if (!doorChecked.has(req)) {
        const a = server.address();
        const port = a && typeof a === 'object' ? a.port : null;
        if (!hosts || hostsPort !== port) { hosts = allowedHostsFor(server, opts); hostsPort = port; }
        if (!hostAllowed(server, opts, hosts, String(req.headers.host ?? ''))) { req.resume(); return send(res, 421, { error: 'misdirected request' }); }
      }
      const url = new URL(req.url ?? '/', 'http://placeholder');
      // `/mcp` as always, or a lane's own address (lanes.ts), judged on the target exactly as sent: nothing tidied first.
      let lane: LaneId | null = null;
      if (url.pathname !== '/mcp') {
        const named = laneOfTarget(req.url ?? '');
        if (!named) return send(res, 404, { error: 'not found' });
        lane = named;
      }
      // On a server the vault opens when its owner signs in (after every restart); the key is never on the server's disk.
      const locked = () => send(res, 503, { jsonrpc: '2.0', id: null, error: { code: -32003, message: opts.publicUrl ? `Shrugbit is locked. Its owner opens it by signing in at ${new URL(opts.publicUrl).origin}.` : 'Shrugbit is locked on this computer. Unlock it to continue.' } }, { 'Retry-After': '60' });
      // A hosted vault with a key file set stays locked whatever the key file holds (S12a-4), and is not touched at all here:
      // reading its status, or writing a refusal to its log, would let the key file open it. Apps are told it is locked.
      if (opts.publicUrl && !opts.ownComputer && remoteKeyFileRefusal(opts.publicUrl)) return locked();

      const origin = req.headers.origin;
      if (origin !== undefined && !allowedOrigins.has(origin)) {
        // A request with a foreign Origin needs no token to get here, so it is a stranger's refusal like the others: one line a minute.
        strangerDenied(opts.root, 'origin not allowed');
        return send(res, 403, { error: 'origin not allowed' });
      }
      if (req.method !== 'POST') return send(res, 405, { error: 'method not allowed' }, { Allow: 'POST' });

      // A locked vault answers nothing. Checked before the token, which is itself stored encrypted.
      const vs = vaultStatus(opts.root ?? shrugbitHome());
      if (vs.encrypted && !vs.unlocked) return locked();
      // On a server, a vault without a passphrase (not set up yet) answers nothing, whatever token an app holds.
      if (opts.publicUrl && !vs.encrypted) {
        return send(res, 503, { jsonrpc: '2.0', id: null, error: { code: -32003, message: `Shrugbit on this server is not set up yet. Its owner sets it up at ${new URL(opts.publicUrl).origin}/setup.` } }, { 'Retry-After': '60' });
      }

      const auth = req.headers.authorization ?? '';
      const m = /^Bearer\s+(\S+)$/i.exec(auth);
      const base = opts.publicUrl ? new URL(opts.publicUrl).origin : null;
      // An OAuth access token (remote mode) stands for a connection, bound to the address it was issued for (RFC 8707): this
      // server's /mcp, or one lane's address. Otherwise a Share-tab token, whose connection names the address it answers at.
      const resource = base ? `${base}${lane ? lanePath(lane) : '/mcp'}` : null;
      const oauthGrant = m && resource && m[1].startsWith('sbo_') ? grantForAccess(m[1], resource, opts.root) : null;
      // An OAuth key's connection is held to this computer's list of ended connections too, like a Share-tab token.
      let grant = m ? (oauthGrant ? loadGrants(opts.root).find(g => g.id === oauthGrant && grantActive(g) && !endedOnThisComputer(g)) ?? null : authenticate(m[1], opts.root)) : null;
      // A key for one lane is refused at another lane's address and at /mcp, and a key for /mcp at every lane's (lanes.ts).
      let crossed: Grant | null = null;
      let inactive: Grant | null = null;
      if (grant && !laneMatches(grant, lane)) { crossed = grant; grant = null; }
      if (!grant && !crossed && m && resource && m[1].startsWith('sbo_')) {
        // An OAuth key issued for another address of this server: the same refusal, logged under its own connection.
        const other = accessTokenInfo(m[1], opts.root);
        const known = other ? loadGrants(opts.root).find(g => g.id === other.grantId) ?? null : null;
        // A key at its own address, refused: its connection is paused, revoked or ended. It crossed nothing.
        if (known && other!.resource === resource) inactive = known; else crossed = known;
      }
      if (!grant) {
        if (crossed) knownDenied(opts.root, `a key for ${crossed.lane ? lanePath(crossed.lane as LaneId) : '/mcp'} used at ${lane ? lanePath(lane) : '/mcp'}`, crossed);
        else if (inactive) knownDenied(opts.root, 'this connection is paused, revoked or ended', inactive);
        else strangerDenied(opts.root, m ? 'invalid, expired or revoked token' : 'missing bearer token');
        // The pointer apps follow to find out how to sign in (RFC 9728); required by Claude's and ChatGPT's connectors. Each
        // lane's address has its own document, which names that address as the resource to ask a key for.
        const why = m ? ', error="invalid_token"' : '';
        const meta = `${base}${lane ? laneMetadataPath(lane) : '/.well-known/oauth-protected-resource'}`;
        return send(res, 401, { error: 'unauthorized' }, { 'WWW-Authenticate': base ? `Bearer resource_metadata="${meta}"${why}` : `Bearer realm="shrugbit"${why}` });
      }

      const ctype = req.headers['content-type'] ?? '';
      if (!ctype.toLowerCase().includes('application/json')) return send(res, 415, { error: 'content-type must be application/json' });

      const raw = await readBody(req);
      if (raw === null) return send(res, 413, { error: 'request too large' });
      // An OAuth key is tested again once the body is in: one revoked or expired while the body was on its way is not served (30 November
      // 2026). A connection revoked or paused meanwhile, with any kind of key, is refused further on with its own words (mcp.ts; tests/mcp-stalled-body.test.ts).
      const keyStill = !oauthGrant || grantForAccess(m![1], resource!, opts.root) === oauthGrant;
      if (!keyStill) { knownDenied(opts.root, 'this connection is paused, revoked or ended', grant); return send(res, 401, { error: 'unauthorized' }); }
      let msg: unknown;
      try {
        msg = JSON.parse(raw);
      } catch {
        return send(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      }
      if (Array.isArray(msg)) {
        return send(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Batch requests are not supported' } });
      }

      // Which era: decided from the body first (the v1 SDK client sends initialize with no version header), then the
      // headers are held to that era's rules. Every refusal carries a JSON-RPC error body: a bare 4xx would make a
      // client that speaks both eras conclude this server is handshake-only.
      const era = requestEra(msg);
      const id = typeof msg === 'object' && msg !== null ? (msg as { id?: unknown }).id : null;
      const headerVersion = headerText(req.headers['mcp-protocol-version']);
      if (era.modern) {
        if (headerVersion !== era.version) return rpcError(res, 400, id, -32020, 'Header mismatch: MCP-Protocol-Version must be present and equal the protocol version in params._meta');
        if (!MODERN_VERSIONS.includes(era.version!)) return rpcError(res, 400, id, -32022, 'Unsupported protocol version', { supported: ALL_VERSIONS, requested: era.version!.slice(0, 20) });
        if (headerText(req.headers['mcp-method']) !== era.method) return rpcError(res, 400, id, -32020, 'Header mismatch: Mcp-Method must be present and equal the method in the body');
        const named = era.method === 'resources/read' ? era.params.uri : era.method === 'tools/call' || era.method === 'prompts/get' ? era.params.name : undefined;
        if (named !== undefined && headerText(req.headers['mcp-name']) !== named) return rpcError(res, 400, id, -32020, 'Header mismatch: Mcp-Name must be present and equal the name in the body');
        const problem = modernMetaProblem(era.meta);
        if (problem) return rpcError(res, 400, id, -32602, `Invalid params: ${problem}`);
      } else if (headerVersion !== null) {
        if (MODERN_VERSIONS.includes(headerVersion)) return rpcError(res, 400, id, -32602, `Invalid params: a ${headerVersion} request carries its version in params._meta`);
        if (!SUPPORTED_VERSIONS.includes(headerVersion)) return rpcError(res, 400, id, -32022, 'Unsupported protocol version', { supported: ALL_VERSIONS, requested: headerVersion.slice(0, 20) });
      }

      // A connection with several lanes (soft lanes): its MCP session stays in the first lane a call names. The session is
      // started by initialize (handshake era); a session this server does not know is a 404, so the app starts a new one.
      let session: LaneSession | null = null;
      const extra: Record<string, string> = {};
      if (grant.lanes?.length && era.method !== 'initialize') {
        const sid = headerText(req.headers['mcp-session-id']);
        if (sid) {
          session = laneSessions.get(sid, grant.id);
          if (!session) return rpcError(res, 404, id, -32001, 'Session not found: start a new session');
        }
      }
      // Admission (above): a call beyond this connection's share, or one that waited too long, is refused in words, nothing read.
      const busy = () => { knownDenied(opts.root, 'busy: too many calls at once', grant); return rpcError(res, 503, id, -32003, BUSY_MESSAGE); };
      if (!enter(grant.id)) { res.setHeader('Retry-After', '5'); return busy(); }
      let reply: Awaited<ReturnType<typeof handleMcp>>;
      try {
        if (!(await turn(grant.id))) { res.setHeader('Retry-After', '5'); return busy(); }
        // The connection is looked up again by handleMcp: the body may have arrived long after the key was checked.
        reply = await handleMcp(msg, { root: opts.root, grant, surface: 'mcp-http', session, fromKey: true, ...(opts.uiUrl ? { uiUrl: opts.uiUrl } : {}), ...(opts.publicUrl && opts.ownComputer ? { phoneOrigin: new URL(opts.publicUrl).origin } : {}) });
      } finally { leave(grant.id); }
      if (reply === null) return send(res, 202);
      if (grant.lanes?.length && era.method === 'initialize' && !era.modern && !reply.error) extra['Mcp-Session-Id'] = laneSessions.create(randomBytes(24).toString('base64url'), grant.id).id;
      // An unknown method is a 404 (with its JSON-RPC error); other errors travel in a 200 as before.
      if (era.modern && reply.error?.code === -32601) return send(res, 404, reply);
      if (era.modern && (reply.error?.code === -32022 || reply.error?.code === -32020)) return send(res, 400, reply);
      return send(res, 200, reply, extra);
    } catch (e) {
      // Refused in words when the list of connections cannot be read, never a bare "internal error".
      if (e instanceof ConnectionsDamaged) return send(res, 503, { error: 'Shrugbit cannot check which apps are connected, so it refuses every app until the person repairs it.' });
      // A vault locked while the request was being answered is a locked vault, said in words like the same lock found at the start of
      // a request (a lock landing mid-request gave apps a bare "internal error").
      if (e instanceof VaultError && e.code === 'locked') return send(res, 503, { jsonrpc: '2.0', id: null, error: { code: -32003, message: 'Shrugbit is locked. Its owner opens it to continue.' } }, { 'Retry-After': '30' });
      return send(res, 500, { error: 'internal error' });
    }
  }));
  return server;
}

export function startMcpHttp(opts: McpHttpOptions): Promise<{ server: http.Server; port: number }> {
  // Refused at start with the plain reason, as `shrugbit serve` does (S12a-4); a server built directly still answers "locked".
  // Before the vault is registered: registering it reads SHRUGBIT_VAULT_KEY_FILE and would open it.
  const keyFile = opts.publicUrl ? remoteKeyFileRefusal(opts.publicUrl) : null;
  if (keyFile) return Promise.reject(new Error(keyFile));
  // The chokepoint: this process is present in the vault before it serves anything, so no switch runs under it.
  homePaths(opts.root ?? shrugbitHome());
  const server = createMcpHttpServer(opts);
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port, opts.host ?? '127.0.0.1', () => {
      resolve({ server, port: (server.address() as AddressInfo).port });
    });
  });
}
