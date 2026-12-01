/**
 * The public entry (phone mode, 2026-10-27): the only door Tailscale Funnel opens to this Shrugbit from the internet. A
 * second listener, on 127.0.0.1 only (Tailscale's own service on this Mac forwards to it), that answers exactly what a
 * remote connector (Claude, ChatGPT) needs and nothing else:
 *
 *   GET  /.well-known/oauth-protected-resource      where to sign in (RFC 9728), also at .../mcp
 *   GET  /.well-known/oauth-authorization-server    how to sign in (RFC 8414)
 *   POST /oauth/register                            an app registers itself (only while new connections are allowed; nothing stored)
 *   GET  /oauth/authorize                           the approval page (only while new connections are allowed)
 *   POST /oauth/authorize/decide                    the person approves with the vault passphrase, or denies
 *   POST /oauth/token                               an approved app gets, and later renews, its tokens
 *   POST /oauth/revoke                              an app gives a token back
 *   ANY  /mcp                                       approved apps read, through the same gate as every other app
 *   ANY  /mcp/lane/<lane>                           one lane of an agent reads (lanes.ts: shopping, work, health, travel,
 *                                                   money, family, companion, general), with a key made for that lane only
 *   GET  /.well-known/oauth-protected-resource/mcp/lane/<lane>   each lane's own sign-in document (RFC 9728)
 *
 * Every other address and method, every page of the app, every /api call, the setup pages, the browser-key /open link,
 * answers 404 with an empty body: the same answer whether or not the main app knows the address.
 *
 * New connections need the person's press of "Allow a new connection" on their Mac within the last 15 minutes (window.ts).
 * Approving takes the vault passphrase, checked without unlocking anything (passphrase-check.ts) and counted like remote
 * mode's sign-in: 10 wrong in 15 minutes per browser that approved before, and 10 for all other browsers together.
 * The count is this listener's own: nothing a stranger types reaches the app on the Mac.
 *
 * Pages here are plain: no status line (what left this device today), no workspace name, no navigation.
 */
import http from 'node:http';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { vaultStatus } from '../secure/vault-fs.js';
import { Sessions, TrustedDevices, deviceCookie } from '../secure/session.js';
import { Codes, OAuthError, approvalScope, authorizationServerMetadata, checkAuthorizeRequest, protectedResourceMetadata, readOAuthForm, rememberClient, revokeToken, tokenGrant, tokenIsLive } from '../connect/oauth.js';
import { PRESETS, getPreset } from '../connect/presets.js';
import { LANE_METADATA_PATHS, LANE_PATHS, laneMetadataPath, laneOfMetadataPath, laneOfTarget } from '../connect/lanes.js';
import { appendAccess } from '../connect/ledger.js';
import { ConnectionsDamaged, authenticate, grantActive, loadGrants } from '../connect/grants.js';
import { keepIdleConnections } from '../keep-alive.js';
import { renderConsent, renderOAuthError, sameNameWarning } from '../ui/oauth.js';
import { renderAskLink, renderFaceIdEnroll, renderPublicClosed } from '../ui/phone.js';
import { steadyNow } from '../secure/steady-clock.js';
import { isStatelessId, issueStatelessClient, resolveStatelessClient } from './stateless-client.js';
import { ASK_LINK_PATHS, askLinkOn, askLinks, grantFromLink } from './ask-link.js';
import { areaWords, reasonWarning } from '../connect/ask-door.js';
import { passphraseOpens } from './passphrase-check.js';
import { FaceIdError, approvalBinding, type PhoneFaceId } from './faceid.js';
import type { ConnectionWindow } from './window.js';

/** The addresses the public entry answers, with their methods. Anything else is 404. */
export const PUBLIC_ROUTES: ReadonlyArray<{ method: string; path: string }> = [
  { method: 'GET', path: '/.well-known/oauth-protected-resource' },
  { method: 'GET', path: '/.well-known/oauth-protected-resource/mcp' },
  { method: 'GET', path: '/.well-known/oauth-authorization-server' },
  { method: 'POST', path: '/oauth/register' },
  { method: 'GET', path: '/oauth/authorize' },
  { method: 'POST', path: '/oauth/authorize/decide' },
  // Face ID on the phone (faceid.ts): set up with a code shown on the Mac, then used in place of the typed passphrase.
  { method: 'GET', path: '/oauth/faceid/enroll' },
  { method: 'POST', path: '/oauth/faceid/enroll/begin' },
  { method: 'POST', path: '/oauth/faceid/enroll/finish' },
  { method: 'POST', path: '/oauth/faceid/begin' },
  // One app's ask approved on the phone with Face ID (ask-link.ts, EXPERIMENTAL): 404 unless the person turned it on at the Mac.
  { method: 'GET', path: ASK_LINK_PATHS.page },
  { method: 'POST', path: ASK_LINK_PATHS.begin },
  { method: 'POST', path: ASK_LINK_PATHS.decide },
  { method: 'POST', path: '/oauth/token' },
  { method: 'POST', path: '/oauth/revoke' },
  { method: '*', path: '/mcp' },
  // Lanes (lanes.ts): each lane's own address and its own sign-in document, every one named here exactly.
  ...LANE_PATHS.map(path => ({ method: '*', path })),
  ...LANE_METADATA_PATHS.map(path => ({ method: 'GET', path })),
];

export interface PublicEntryOptions {
  root: string;
  /** This Mac's public address, https://<name>.ts.net, from Tailscale. */
  publicUrl: string;
  window: ConnectionWindow;
  /** The MCP server for this public address (createMcpHttpServer with publicUrl), not listening: requests are handed to it. */
  mcp: http.Server;
  /** Wrong passphrases, counted per browser that approved before and for all others together (remote mode's rule). */
  limiter: Sessions;
  devices: TrustedDevices;
  codes: Codes;
  /** The self-test's one-time value: the metadata answer echoes it, so Shrugbit knows the answer came through Tailscale to here. */
  probe: () => string | null;
  /** Each approval and each wrong passphrase, for the person's log. */
  onEvent?: (e: { kind: 'approved' | 'passkey-approved' | 'wrong-passphrase' | 'wrong-passkey' | 'wrong-code' | 'denied'; app?: string; phone?: string }) => void;
  /** Face ID for approving (faceid.ts). Left out: the page offers only the passphrase, and nothing under /oauth/faceid answers. */
  faceid?: PhoneFaceId;
  now?: () => number;
}

/**
 * Face ID begins per minute, for one listener (green audit G-3, 2026-11-28; was 30). A begin stores nothing now (faceid.ts: the challenge
 * is signed, not kept), so this only bounds the work. It is shared, because the door cannot tell callers apart: a sender who keeps more
 * than ten a second arriving can delay the person's Face ID while they keep it up (the passphrase still works); it clears a minute after.
 */
export const FACEID_BEGINS_PER_MINUTE = 600;
/** Token and revoke requests per minute, for one listener (2026-11-07, launch audit: always open and unlimited, each one reading the vault). */
export const TOKEN_REQUESTS_PER_MINUTE = 120;
/**
 * Registration requests per minute, for one listener (night audit A-3, 2026-11-28). Registrations store nothing (stateless-client.ts),
 * so this only bounds the work (one HMAC each). It is shared, because the door cannot tell callers apart: a sender who keeps more than
 * ten requests a second arriving, for as long as they keep it up, can delay the person's registration; it clears one minute after
 * they stop, and nothing they sent is kept.
 */
export const REGISTER_REQUESTS_PER_MINUTE = 600;

/**
 * Share-tab keys (`sbt_...`) tried against /mcp or a lane address, per minute, for one listener (green audit PH-2, 2026-11-28). Each one
 * made the door read the vault's connection list to see whether a key made for this Mac had been copied out; 1,500 tries were 1,500
 * 401s and about 9,000 file reads on the Mac's own event loop. Over the cap the door answers 429 without reading anything. Only a bare
 * counter is kept (nothing the sender chose). A real sign-in key (`sbo_...`) never reaches this check, so it is never counted or slowed.
 */
export const COPIED_KEY_CHECKS_PER_MINUTE = 120;

/** How long the ask addresses wait for a body before answering as an address that does not exist (referee R-1, 2026-11-27). */
export const ASK_BODY_WAIT_MS = 5000;

function readBody(req: http.IncomingMessage, limit: number, waitMs?: number): Promise<string | null> {
  return new Promise(resolve => {
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    if (waitMs !== undefined) { const t = setTimeout(() => { if (!done) { done = true; resolve(null); req.resume(); } }, waitMs); t.unref(); req.on('close', () => clearTimeout(t)); req.on('end', () => clearTimeout(t)); }
    req.on('data', (c: Buffer) => {
      if (done) return;
      size += c.length;
      if (size > limit) { done = true; resolve(null); req.resume(); return; }
      chunks.push(c);
    });
    req.on('end', () => { if (!done) { done = true; resolve(Buffer.concat(chunks).toString('utf8')); } });
    req.on('error', () => { if (!done) { done = true; resolve(null); } });
  });
}

const same = (a: string, b: string) => {
  const x = createHash('sha256').update(a).digest();
  const y = createHash('sha256').update(b).digest();
  return timingSafeEqual(x, y);
};

export function createPublicEntry(o: PublicEntryOptions): http.Server {
  const pub = new URL(o.publicUrl);
  if (pub.protocol !== 'https:' || pub.pathname !== '/' || pub.search || pub.hash) throw new Error('the public address must be a bare https address');
  const origin = pub.origin;
  const host = pub.host.toLowerCase();
  const mcpResource = `${origin}/mcp`;
  // Never behind what this process has seen (night audit A-5, 2026-11-27): counts and token checks do not get time back from a date set back.
  const now = o.now ?? steadyNow;
  let registerRequests: number[] = [];
  // The door's own stateless client ids (night audit A-3): checked against the open window's key, never looked up on disk.
  const stateless = { owns: isStatelessId, resolve: (id: string) => resolveStatelessClient(id, o.window.registrationKey(), now()) };
  let tokenRequests: number[] = [];
  let faceidBegins: number[] = [];

  // Every answer carries the floor (2026-10-27, verification suite: the JSON, 404 and 421 answers had no frame-ancestors);
  // pages replace the policy with their own, nonce-pinned one.
  const base = (extra: Record<string, string> = {}) => ({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Strict-Transport-Security': 'max-age=31536000', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", 'X-Frame-Options': 'DENY', ...extra });
  const notFound = (res: http.ServerResponse) => { res.writeHead(404, base({ 'Content-Length': '0' })); res.end(); };
  const json = (res: http.ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}) => {
    res.writeHead(status, base({ 'Content-Type': 'application/json', ...extra }));
    res.end(JSON.stringify(body));
  };
  const html = (res: http.ServerResponse, status: number, render: (nonce: string) => string) => {
    const nonce = randomBytes(16).toString('base64');
    const body = render(nonce);
    res.writeHead(status, base({
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`,
      'X-Frame-Options': 'DENY',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), hid=()',
    }));
    res.end(body);
  };
  const oauthFail = (res: http.ServerResponse, e: unknown) => {
    if (e instanceof OAuthError) return json(res, e.status, { error: e.code, error_description: e.message });
    return json(res, 500, { error: 'server_error', error_description: 'internal error' });
  };
  let copiedKeyWin = { start: 0, count: 0 };
  const locked = () => { const v = vaultStatus(o.root); return v.encrypted && !v.unlocked; };
  const closedNote = 'New connections are closed. On your Mac, open Shrugbit, go to Phone, press "Allow a new connection", then try again within 15 minutes.';
  const lockedNote = 'Shrugbit is locked on its Mac. Its owner opens it there.';
  /** The Host Tailscale forwards (the public name). A program on this Mac may also call with Tailscale's forwarded host. */
  const rightHost = (req: http.IncomingMessage) => {
    const h = String(req.headers.host ?? '').toLowerCase();
    if (h === host || h === `${host}:443`) return true;
    const port = (req.socket.localPort ?? 0).toString();
    const fwd = String(req.headers['x-forwarded-host'] ?? '').toLowerCase();
    return (h === `127.0.0.1:${port}` || h === `localhost:${port}`) && (fwd === host || fwd === `${host}:443`);
  };

  const server = http.createServer(async (req, res) => {
    try {
      if (!rightHost(req)) { res.writeHead(421, base({ 'Content-Length': '0' })); res.end(); return; }
      let url: URL;
      try { url = new URL(req.url ?? '/', origin); } catch { return notFound(res); }
      const p = url.pathname;
      // The target exactly as sent (2026-10-27, verification suite): "/./mcp", "//x/mcp" and "http://other/mcp" were read as
      // one of the nine addresses after the URL parser tidied them. Only a target that already is one is answered.
      const raw = req.url ?? '';
      if (!raw.startsWith('/') || raw.startsWith('//') || raw.split('?')[0] !== p) { req.resume(); return notFound(res); }
      const m = req.method ?? '';

      // A lane's own address (lanes.ts), named exactly: the check above already refused any target that is not one as sent.
      const lane = p === '/mcp' ? null : laneOfTarget(raw) ?? undefined;
      if (lane !== undefined) {
        // Only tokens this address issued (OAuth access tokens). A Share-tab token was made for an app on this Mac and is
        // never accepted from the internet. Asked without one, the answer points at the sign-in documents (RFC 9728): each
        // lane's own, which names the lane's address as the resource its key must be for.
        const auth = String(req.headers.authorization ?? '');
        if (!/^Bearer sbo_[A-Za-z0-9_-]{43}$/.test(auth)) {
          req.resume();
          // A real Share key tried from the internet is worth a line in the person's record: it has been copied somewhere.
          const token = /^Bearer (sbt_\S{1,200})$/.exec(auth)?.[1];
          if (token) {
            const t0 = now();
            if (t0 - copiedKeyWin.start >= 60_000) copiedKeyWin = { start: t0, count: 0 };
            if (++copiedKeyWin.count > COPIED_KEY_CHECKS_PER_MINUTE) return json(res, 429, { error: 'too_many_requests' }, { 'Retry-After': '60' });
          }
          const copied = token ? authenticate(token, o.root) : null;
          if (copied) { try { appendAccess({ grantId: copied.id, vendor: copied.vendor, surface: 'mcp-http', action: 'auth', ids: [], bytes: 0, outcome: 'denied', detail: 'a key made for this Mac, tried from the internet' }, o.root); } catch { /* locked */ } }
          const meta = lane ? laneMetadataPath(lane) : '/.well-known/oauth-protected-resource';
          return json(res, 401, { error: 'unauthorized' }, { 'WWW-Authenticate': `Bearer resource_metadata="${origin}${meta}"${/^Bearer\s+\S/i.test(auth) ? ', error="invalid_token"' : ''}` });
        }
        o.mcp.emit('request', req, res);
        return;
      }

      if (m === 'GET' && (p === '/.well-known/oauth-protected-resource' || p === '/.well-known/oauth-protected-resource/mcp')) {
        const want = o.probe();
        const got = req.headers['x-shrugbit-probe'];
        const echo: Record<string, string> = want && typeof got === 'string' && same(got, want) ? { 'X-Shrugbit-Probe': want } : {};
        return json(res, 200, protectedResourceMetadata(origin), echo);
      }
      if (m === 'GET' && laneOfMetadataPath(p)) return json(res, 200, protectedResourceMetadata(origin, laneOfMetadataPath(p)!));
      if (m === 'GET' && p === '/.well-known/oauth-authorization-server') return json(res, 200, authorizationServerMetadata(origin, { documents: false }));

      if (m === 'POST' && p === '/oauth/register') {
        const raw = await readBody(req, 16 * 1024);
        if (!o.window.isOpen()) return json(res, 403, { error: 'access_denied', error_description: closedNote });
        if (locked()) return json(res, 503, { error: 'temporarily_unavailable', error_description: lockedNote }, { 'Retry-After': '60' });
        // Every request is counted, whatever it holds, before any work is done on it; nothing about it is kept beyond the minute.
        const t0 = now();
        registerRequests = registerRequests.filter(t => t0 - t < 60_000);
        if (registerRequests.length >= REGISTER_REQUESTS_PER_MINUTE) return json(res, 429, { error: 'too_many_requests', error_description: 'too many registrations; try again in a minute' }, { 'Retry-After': '60' });
        registerRequests.push(t0);
        if (raw === null) return json(res, 413, { error: 'invalid_client_metadata', error_description: 'the request is too large' });
        let body: Record<string, unknown>;
        try { const j: unknown = JSON.parse(raw); if (typeof j !== 'object' || j === null || Array.isArray(j)) throw new Error('x'); body = j as Record<string, unknown>; } catch { return json(res, 400, { error: 'invalid_client_metadata', error_description: 'the body must be JSON' }); }
        try {
          // Nothing is written (night audit A-3): the id is signed with this window's key and dies with the window. The client is
          // saved only by a successful approval (/oauth/authorize/decide), after the pairing code and the passphrase or Face ID.
          const key = o.window.registrationKey();
          if (!key) return json(res, 403, { error: 'access_denied', error_description: closedNote });
          const c = issueStatelessClient(body, key, now());
          if (c === 'too-large') return json(res, 400, { error: 'invalid_client_metadata', error_description: 'the registration is too large for the phone address; connect this app on the Mac itself' });
          return json(res, 201, { client_id: c.client_id, client_id_issued_at: Math.floor(Date.parse(c.created) / 1000), client_name: c.client_name, redirect_uris: c.redirect_uris, token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] });
        } catch (e) { return oauthFail(res, e); }
      }

      if (m === 'GET' && p === '/oauth/authorize') {
        if (!o.window.isOpen()) return html(res, 403, n => renderPublicClosed('closed', n));
        if (locked()) return html(res, 503, n => renderPublicClosed('locked', n));
        const q = Object.fromEntries(url.searchParams);
        try {
          // Registered apps only (/oauth/register, open only while new connections are allowed): nothing is fetched from here.
          const { client, redirectUri, lane } = await checkAuthorizeRequest(q, o.root, mcpResource, { registeredOnly: true, stateless });
          if (!o.window.isOpen()) return html(res, 403, n => renderPublicClosed('closed', n));
          const keep = ['response_type', 'client_id', 'redirect_uri', 'code_challenge', 'code_challenge_method', 'state', 'resource', 'scope'];
          // No list of the person's connections on this page (night audit A-1, 2026-11-27): whoever loads it has shown no code yet, and a
          // same-name warning told a stranger which connection names exist and the address each comes back to.
          return html(res, 200, n => renderConsent({ known: [], clientName: client.client_name, nameMarks: !!client.name_marks, redirectHost: new URL(redirectUri).host, kind: client.kind, clientId: client.client_id, params: Object.fromEntries(keep.filter(k => q[k] !== undefined).map(k => [k, q[k]])), presets: PRESETS, phone: true, lane, faceid: !!o.faceid }, n));
        } catch (e) { return html(res, 400, n => renderOAuthError((e as Error).message, n, { bare: true })); }
      }

      // ---- Face ID (faceid.ts) ----
      if (m === 'GET' && p === '/oauth/faceid/enroll') {
        if (!o.faceid) return notFound(res);
        if (locked()) return html(res, 503, n => renderPublicClosed('locked', n));
        // One page for everyone, whether or not a setup waits, and never the phone's name (night audit A-2 and A-4, 2026-11-27): the name
        // the person typed on the Mac comes back only from the begin step, to whoever typed the right setup code.
        return html(res, 200, n => renderFaceIdEnroll({ name: null }, n));
      }
      if (m === 'POST' && (p === '/oauth/faceid/enroll/begin' || p === '/oauth/faceid/enroll/finish')) {
        if (!o.faceid) { req.resume(); return notFound(res); }
        if (req.headers.origin !== origin) { req.resume(); return json(res, 403, { error: 'cross-origin request refused' }); }
        const raw = await readBody(req, 16 * 1024);
        if (locked()) return json(res, 503, { error: lockedNote });
        if (raw === null) return json(res, 413, { error: 'request too large' });
        let body: Record<string, unknown>;
        try { const j: unknown = JSON.parse(raw); if (typeof j !== 'object' || j === null || Array.isArray(j)) throw new Error('x'); body = j as Record<string, unknown>; } catch { return json(res, 400, { error: 'invalid JSON' }); }
        try {
          if (p.endsWith('/begin')) return json(res, 200, o.faceid.beginEnroll(body.code));
          return json(res, 200, { ok: true, name: o.faceid.finishEnroll(body.code, body) });
        } catch (e) { if (e instanceof FaceIdError) return json(res, e.status, { error: e.message }); throw e; }
      }
      if (m === 'POST' && p === '/oauth/faceid/begin') {
        if (!o.faceid) { req.resume(); return notFound(res); }
        if (req.headers.origin !== origin) { req.resume(); return json(res, 403, { error: 'cross-origin request refused' }); }
        const raw = await readBody(req, 16 * 1024);
        if (!o.window.isOpen()) return json(res, 403, { error: closedNote });
        if (locked()) return json(res, 503, { error: lockedNote });
        if (raw === null) return json(res, 413, { error: 'request too large' });
        faceidBegins = faceidBegins.filter(t => now() - t < 60_000);
        if (faceidBegins.length >= FACEID_BEGINS_PER_MINUTE) return json(res, 429, { error: 'Too many Face ID requests. Wait a minute, or type your passphrase.' });
        faceidBegins.push(now());
        let body: Record<string, unknown>;
        try { const j: unknown = JSON.parse(raw); if (typeof j !== 'object' || j === null || Array.isArray(j)) throw new Error('x'); body = j as Record<string, unknown>; } catch { return json(res, 400, { error: 'invalid JSON' }); }
        const q = Object.fromEntries(Object.entries(body).filter(([, v]) => typeof v === 'string')) as Record<string, string>;
        let checked: Awaited<ReturnType<typeof checkAuthorizeRequest>>;
        try { checked = await checkAuthorizeRequest(q, o.root, mcpResource, { registeredOnly: true, stateless }); } catch (e) { return json(res, 400, { error: (e as Error).message }); }
        if (!o.window.isOpen()) return json(res, 403, { error: closedNote });
        const ask = o.faceid.beginApproval(approvalBinding({ clientId: checked.client.client_id, redirectUri: checked.redirectUri, codeChallenge: q.code_challenge, state: q.state ?? '', resource: checked.resource }));
        // The same answer whether or not any phone has Face ID here, and no passkey ids (green audit G-2, 2026-11-28; the ask-link begin does
        // the same). With none set up, the challenge is kept nowhere and every answer to it is refused.
        return json(res, 200, { challenge: ask?.challenge ?? o.faceid.decoyChallenge('none'), rpId: pub.hostname, allow: [] });
      }

      // ---- One ask, approved on the phone with Face ID (ask-link.ts, EXPERIMENTAL) ----
      const askPath = (m === 'GET' && p === ASK_LINK_PATHS.page) || (m === 'POST' && (p === ASK_LINK_PATHS.begin || p === ASK_LINK_PATHS.decide));
      if (askPath) {
        // Referee R-1 (2026-11-27): a POST is answered the same way whether the switch is on or off, and never by how long the door
        // waits. One not from the page's own origin is refused before any body is read; one from it has its body read the same way in
        // both states (at most 16 KB, at most ASK_BODY_WAIT_MS), and only then does the switch matter.
        let early: string | null = null;
        if (m === 'POST') {
          if (req.headers.origin !== origin) { req.resume(); if (o.faceid && askLinkOn(o.root)) askLinks(o.root).junk(o.root); return notFound(res); }
          early = await readBody(req, 16 * 1024, ASK_BODY_WAIT_MS);
        }
        // Off, or no Face ID on this door: exactly the answer of an address that does not exist.
        if (!o.faceid || !askLinkOn(o.root)) { req.resume(); return notFound(res); }
        const links = askLinks(o.root);
        // Junk (a link that does not work) is counted on its own and never refuses a live link: a stranger who knows this address cannot
        // keep the person's real link refused. Its log lines are folded: one per minute, then the count of the rest.
        const junk = (): void => { links.junk(o.root); };
        const gone = 'This link does not work: it was used, it is older than 10 minutes, or phone access was stopped. Nothing was opened.';
        if (m === 'GET') {
          req.resume();
          const t = url.searchParams.get('t');
          const v = links.view(t);
          // A link that does not work answers exactly like an address that does not exist, switch on or off (night audit A-4, 2026-11-27).
          if (!v) { junk(); return notFound(res); }
          if (locked()) return html(res, 503, n => renderPublicClosed('locked', n));
          if (!links.countView(t)) return html(res, 429, n => renderAskLink(null, n));
          logPhone(o.root, 'phone ask link: page opened', 'ok', v.vendor);
          return html(res, 200, n => renderAskLink({ vendor: v.vendor, areaWords: areaWords(v.areas), days: v.days, reason: v.reason, warning: v.reason ? reasonWarning(v.reason) : null, until: new Date(v.until).toISOString().slice(11, 16) + ' UTC' }, n));
        }
        // Badly formed requests are junk too: counted and folded into the record (one line a minute, then a count), never a way around the count. The count bounds the log, not the answer: every one of them answers 404, so a stranger who sends many learns nothing and the person's live link is never refused for it.
        // Without a live link in the body, every request (too large, too slow, not JSON, a dead link) is junk and answers exactly like
        // an address that does not exist, switch on or off (night audit A-4, 2026-11-27).
        const raw = early;
        let body: Record<string, unknown> | null = null;
        try { const j: unknown = raw === null ? null : JSON.parse(raw); if (typeof j === 'object' && j !== null && !Array.isArray(j)) body = j as Record<string, unknown>; } catch { body = null; }
        if (!body || !links.view(body.t)) { junk(); return notFound(res); }
        if (locked()) return json(res, 503, { error: lockedNote });
        if (p === ASK_LINK_PATHS.begin) {
          const b = links.forBegin(body.t);
          if ('refused' in b) { logPhone(o.root, 'phone ask link: Face ID refused (too many tries, link ended)', 'denied', 'someone at the phone address'); return json(res, 404, { error: gone }); }
          // The same answer whether or not Face ID is set up, and no passkey ids: the phone finds its own passkey for this address. With
          // none set up, the challenge is kept nowhere and every answer to it is refused.
          const ask = o.faceid.beginApproval(b.binding);
          logPhone(o.root, ask ? 'phone ask link: Face ID asked for' : 'phone ask link: Face ID asked for, but no phone has Face ID for this address', ask ? 'ok' : 'denied', 'someone at the phone address');
          return json(res, 200, { challenge: ask?.challenge ?? o.faceid.decoyChallenge('none'), rpId: pub.hostname, allow: [] });
        }
        // Decide: the link is taken first, so any answer, right or wrong, uses it up.
        const l = links.take(body.t);
        if (!l) { logPhone(o.root, 'phone ask link: approval refused (link does not work)', 'denied', 'someone at the phone address'); return json(res, 404, { error: gone }); }
        const v = o.faceid.verifyApproval(body.faceid, l.bindingValue);
        if (!v.ok) { logPhone(o.root, 'phone ask link: approval refused (Face ID)', 'denied', l.vendor, v.why); o.onEvent?.({ kind: 'wrong-passkey' }); return json(res, 401, { error: `${v.why} This link is used up. Answer on your Mac.` }); }
        let done: ReturnType<typeof grantFromLink>;
        try { done = grantFromLink(o.root, l); } catch { done = { ok: false, why: 'Shrugbit could not save your answer. Answer on your Mac.' }; }
        if (!done.ok) { logPhone(o.root, 'phone ask link: approval refused (ask check)', 'denied', l.vendor, done.why); return json(res, 409, { error: done.why }); }
        logPhone(o.root, `phone ask link: approved with Face ID on "${v.name}"`, 'ok', l.vendor, `${done.areas.join(', ')} until ${done.until.slice(0, 10)}`);
        return json(res, 200, { ok: true, message: `Approved. ${l.vendor} can read your ${areaWords(done.areas)} notes until ${done.until.slice(0, 10)}. You can end it sooner on your Mac, on the Share page.` });
      }

      if (m === 'POST' && p === '/oauth/authorize/decide') {
        if (req.headers.origin !== origin) { req.resume(); return json(res, 403, { error: 'cross-origin request refused' }); }
        const raw = await readBody(req, 16 * 1024);
        if (!o.window.isOpen()) return json(res, 403, { error: closedNote });
        if (locked()) return json(res, 503, { error: lockedNote });
        if (raw === null) return json(res, 413, { error: 'request too large' });
        let body: Record<string, unknown>;
        try { const j: unknown = JSON.parse(raw); if (typeof j !== 'object' || j === null || Array.isArray(j)) throw new Error('x'); body = j as Record<string, unknown>; } catch { return json(res, 400, { error: 'invalid JSON' }); }
        const q = Object.fromEntries(Object.entries(body).filter(([, v]) => typeof v === 'string')) as Record<string, string>;
        let checked: Awaited<ReturnType<typeof checkAuthorizeRequest>>;
        try { checked = await checkAuthorizeRequest(q, o.root, mcpResource, { registeredOnly: true, stateless }); } catch (e) { return json(res, 400, { error: (e as Error).message }); }
        // From here on nothing waits: the window, the count, the passphrase and the code are one step no other request can
        // come between (the passphrase check is synchronous by design).
        if (!o.window.isOpen()) return json(res, 403, { error: closedNote });
        if (locked()) return json(res, 503, { error: lockedNote });
        const back = new URL(checked.redirectUri);
        if (q.state) back.searchParams.set('state', q.state);
        back.searchParams.set('iss', origin);
        if (body.allow !== true) {
          o.onEvent?.({ kind: 'denied', app: checked.client.client_name });
          back.searchParams.set('error', 'access_denied');
          return json(res, 200, { redirect: back.toString() });
        }
        // A lane's address makes that lane only (lanes.ts); /mcp makes the preset the person picked, as before.
        const scope = approvalScope(checked.lane, body, id => !!getPreset(id)?.remote);
        if ('refused' in scope) return json(res, 400, { error: scope.refused });
        // The pairing code shown on the Mac comes first: a request without it never reaches the shared count of wrong passphrases, so
        // a stranger who found this address cannot use that count up and lock the owner out. After ten wrong codes the window stays open and takes one try every five seconds (window.ts).
        if (!o.window.checkCode(typeof body.pair === 'string' ? body.pair : '')) {
          o.onEvent?.({ kind: 'wrong-code' });
          return json(res, 403, { error: o.window.isOpen() ? (o.window.waiting() ? 'That is not the pairing code shown on your Mac, or it came too soon after another try. After several wrong tries this door takes one try every five seconds: wait a few seconds and try again.' : 'That is not the pairing code shown on your Mac.') : closedNote });
        }
        const bucket = o.devices.bucket(req);
        const limitKey = `paired:${bucket}`;
        if (!o.limiter.allowed(limitKey, now())) return json(res, 429, { error: 'Too many wrong passphrases. Try again in 15 minutes.' });
        // Face ID, when the page sent an answer: it takes the place of the typed passphrase and nothing else. A refused answer counts like a
        // wrong passphrase (same count, same pause), and the person is sent back to typing it, never to anything weaker.
        let phoneName: string | null = null;
        if (body.faceid !== undefined) {
          const v = o.faceid ? o.faceid.verifyApproval(body.faceid, approvalBinding({ clientId: checked.client.client_id, redirectUri: checked.redirectUri, codeChallenge: q.code_challenge, state: q.state ?? '', resource: checked.resource })) : { ok: false as const, why: 'Face ID is not available.' };
          if (!v.ok) {
            o.limiter.failed(limitKey, now());
            o.onEvent?.({ kind: 'wrong-passkey' });
            return json(res, 401, { error: `${v.why} Try again, or type your passphrase.` });
          }
          phoneName = v.name;
        } else {
          const secret = typeof body.secret === 'string' ? body.secret : '';
          if (!passphraseOpens(o.root, secret)) {
            o.limiter.failed(limitKey, now());
            o.onEvent?.({ kind: 'wrong-passphrase' });
            return json(res, 401, { error: 'That is not this vault\'s passphrase.' });
          }
        }
        // The same-name warning (sameNameWarning), shown only to whoever has given the pairing code and the passphrase or Face ID (night
        // audit A-1, 2026-11-27): on the page it told a stranger which connection names exist and where they come back to. The person
        // reads it here and approves again to go ahead; nothing is issued until then.
        const twin = sameNameWarning(checked.client.client_name, back.host, loadGrants(o.root).filter(g => grantActive(g)));
        if (twin && body.sameName !== true) return json(res, 200, { confirm: `${twin} Press Approve again only if you set this app up yourself.` });
        // The app's registration is written only now, after the pairing code and the passphrase or Face ID (night audit A-3). If it
        // cannot be written, nothing is issued.
        if (isStatelessId(checked.client.client_id)) {
          try { rememberClient(checked.client, o.root); } catch { return json(res, 503, { error: 'Shrugbit could not save this app\'s registration, so nothing was approved. Try again.' }); }
        }
        const code = o.codes.issue({ clientId: checked.client.client_id, clientName: checked.client.client_name, redirectUri: checked.redirectUri, challenge: q.code_challenge, resource: checked.resource, ...scope });
        // One approval, then the window shuts: the next app needs another press on the Mac.
        o.window.close('used');
        o.onEvent?.(phoneName !== null ? { kind: 'passkey-approved', app: checked.client.client_name, phone: phoneName } : { kind: 'approved', app: checked.client.client_name });
        back.searchParams.set('code', code);
        const cookies: Record<string, string> = bucket === 'unknown' ? { 'Set-Cookie': deviceCookie(o.devices.add(), '/oauth/authorize/decide') } : {};
        return json(res, 200, { redirect: back.toString() }, cookies);
      }

      if (m === 'POST' && (p === '/oauth/token' || p === '/oauth/revoke')) {
        // Open while phone access is on, so limited like registration: at most TOKEN_REQUESTS_PER_MINUTE requests a minute from
        // everyone without a live token together. A request that carries a live token of this vault (an approved app renewing,
        // or giving a token back) neither uses up nor waits on that count, so a stranger's flood cannot stop an approved app.
        // Over the count, a request is refused before the vault is read unless its form names a well-formed token; such a
        // request costs one read of the sign-in file (tokenIsLive: nothing used up or changed) and is refused if not live.
        tokenRequests = tokenRequests.filter(t => now() - t < 60_000);
        const full = tokenRequests.length >= TOKEN_REQUESTS_PER_MINUTE;
        const stamp = now();
        if (!full) tokenRequests.push(stamp);
        const tooMany = () => json(res, 429, { error: 'too_many_requests', error_description: 'too many token requests; try again in a minute' }, { 'Retry-After': '60' });
        const raw = await readBody(req, 16 * 1024);
        let f: Record<string, string> | null = null;
        try { f = raw === null ? null : readOAuthForm(raw, String(req.headers['content-type'] ?? '')); } catch { f = null; }
        const offered = f ? (p === '/oauth/revoke' ? f.token : f.grant_type === 'refresh_token' ? f.refresh_token : undefined) : undefined;
        const wellFormed = typeof offered === 'string' && /^sb[ro]_[A-Za-z0-9_-]{43}$/.test(offered);
        if (full && !wellFormed) return tooMany();
        if (raw === null) return json(res, 413, { error: 'invalid_request', error_description: 'the request is too large' });
        // After a restart or a lock, nothing is read, used up or revoked: apps are told to come back.
        if (locked()) return json(res, 503, { error: 'temporarily_unavailable', error_description: lockedNote }, { 'Retry-After': '60' });
        const vouched = wellFormed && tokenIsLive(offered, o.root, now());
        if (full && !vouched) return tooMany();
        if (vouched && !full) { const i = tokenRequests.lastIndexOf(stamp); if (i >= 0) tokenRequests.splice(i, 1); }
        try {
          if (!f) f = readOAuthForm(raw, String(req.headers['content-type'] ?? ''));
          if (p === '/oauth/revoke') { if (f.token) revokeToken(f.token, o.root); return json(res, 200, {}); }
          return json(res, 200, tokenGrant(f, { codes: o.codes, root: o.root, mcpResource, vendor: name => `${name.slice(0, 44)} (phone access)`, laneVendorExtra: 'phone access' }));
        } catch (e) { return oauthFail(res, e); }
      }

      req.resume();
      return notFound(res);
    } catch (e) {
      // The list of connections cannot be read: a plain refusal at the door, the same as any other refused request (2026-11-06).
      if (e instanceof ConnectionsDamaged && !res.headersSent) { const body = 'Shrugbit cannot check which apps are connected, so the door is shut until the person repairs it.'; res.writeHead(503, base({ 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': String(Buffer.byteLength(body)) })); res.end(body); return; }
      if (!res.headersSent) { res.writeHead(500, base({ 'Content-Length': '0' })); res.end(); } else res.end();
    }
  });
  server.headersTimeout = 20_000;
  server.requestTimeout = 60_000;
  return keepIdleConnections(server);
}

/** For the person's log: the access log when it can be written (the vault is open), and nothing otherwise. */
export function logPhone(root: string, action: string, outcome: 'ok' | 'denied' | 'error', vendor = 'you', detail?: string): void {
  try { appendAccess({ grantId: null, vendor, surface: 'mcp-http', action, ids: [], bytes: 0, outcome, ...(detail ? { detail } : {}) }, root); } catch { /* locked: the event still happened, and stopping never waits for the log */ }
}
