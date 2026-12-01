import http from 'node:http';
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
   * one (S12a-4). Found by the people simulator (2026-10-28): with a key file set, the door signed an app in and then
   * answered every read "Shrugbit is locked. Its owner opens it by signing in at https://<name>.ts.net".
   */
  ownComputer?: boolean;
  /** Where the person's own page is served (for the link a proof request hands back). Default: the standard page port. */
  uiUrl?: string;
}

const MAX_BODY = 1024 * 1024;
export const HEADERS_TIMEOUT_MS = 10_000;
export const REQUEST_TIMEOUT_MS = 20_000;

function send(res: http.ServerResponse, status: number, body?: unknown, headers: Record<string, string> = {}): void {
  // The same floor as the vault's pages (2026-10-27, scripts/headers-audit.ts): an answer here is never a page to frame or run.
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

/** Header values a client could not send as plain text arrive as =?base64?...?= (MCP 2026-07-28, streamable-http). */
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
 * otherwise write without limit into the person's sealed log, and push real reads off the table they read (2026-10-30, red
 * team: 300 lines in under a second). The count goes in the next line written, so a burst with nothing after it stays unwritten.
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
 * minute per connection and reason, with a count, as for strangers (2026-11-26, audit: 200 such requests wrote 200 lines in 0.7 s).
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

export function createMcpHttpServer(opts: McpHttpOptions): http.Server {
  const allowedOrigins = new Set(opts.allowedOrigins ?? []);
  // Sessions of connections with several lanes (soft lanes, lanes.ts), in memory only.
  const laneSessions = new LaneSessions();
  // A client that sends its request slowly is cut off: the headers within 10 s, the whole request (at most 1 MB) within 20 s, checked
  // every 2 s. Node's defaults were 60 s and 300 s, checked every 30 s. The answer itself is not timed: a local model may take longer.
  return keepIdleConnections(http.createServer({ headersTimeout: HEADERS_TIMEOUT_MS, requestTimeout: REQUEST_TIMEOUT_MS, connectionsCheckingInterval: 2_000 }, async (req, res) => {
    try {
      // Served over the internet (behind the HTTPS proxy): every answer tells the browser to use HTTPS only.
      if (opts.publicUrl) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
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
      // An OAuth key's connection is held to this computer's list of ended connections too, like a Share-tab token (AUDF2-5).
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
      // The connection is looked up again by handleMcp: the body may have arrived long after the key was checked.
      const reply = await handleMcp(msg, { root: opts.root, grant, surface: 'mcp-http', session, fromKey: true, ...(opts.uiUrl ? { uiUrl: opts.uiUrl } : {}), ...(opts.publicUrl && opts.ownComputer ? { phoneOrigin: new URL(opts.publicUrl).origin } : {}) });
      if (reply === null) return send(res, 202);
      if (grant.lanes?.length && era.method === 'initialize' && !era.modern && !reply.error) extra['Mcp-Session-Id'] = laneSessions.create(randomBytes(24).toString('base64url'), grant.id).id;
      // 2026-07-28: an unknown method is a 404 (with its JSON-RPC error); other errors travel in a 200 as before.
      if (era.modern && reply.error?.code === -32601) return send(res, 404, reply);
      if (era.modern && (reply.error?.code === -32022 || reply.error?.code === -32020)) return send(res, 400, reply);
      return send(res, 200, reply, extra);
    } catch (e) {
      // Refused in words when the list of connections cannot be read (2026-11-06), never a bare "internal error".
      if (e instanceof ConnectionsDamaged) return send(res, 503, { error: 'Shrugbit cannot check which apps are connected, so it refuses every app until the person repairs it.' });
      // A vault locked while the request was being answered is a locked vault, said in words like the same lock found at the start of
      // a request (2026-11-07, launch audit: a lock landing mid-request gave apps a bare "internal error").
      if (e instanceof VaultError && e.code === 'locked') return send(res, 503, { jsonrpc: '2.0', id: null, error: { code: -32003, message: 'Shrugbit is locked. Its owner opens it to continue.' } }, { 'Retry-After': '30' });
      return send(res, 500, { error: 'internal error' });
    }
  }));
}

export function startMcpHttp(opts: McpHttpOptions): Promise<{ server: http.Server; port: number }> {
  // Refused at start with the plain reason, as `shrugbit serve` does (S12a-4); a server built directly still answers "locked".
  // Before the vault is registered (2026-11-26, gate round 72): registering it reads SHRUGBIT_VAULT_KEY_FILE and would open it.
  const keyFile = opts.publicUrl ? remoteKeyFileRefusal(opts.publicUrl) : null;
  if (keyFile) return Promise.reject(new Error(keyFile));
  // The chokepoint (2026-11-26): this process is present in the vault before it serves anything, so no switch runs under it.
  homePaths(opts.root ?? shrugbitHome());
  const server = createMcpHttpServer(opts);
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port, opts.host ?? '127.0.0.1', () => {
      resolve({ server, port: (server.address() as AddressInfo).port });
    });
  });
}
