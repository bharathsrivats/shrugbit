/**
 * The standby server's door: one address, behind Caddy, on the person's own server.
 *
 * - `/open`: the person types the standby passphrase (on the phone, or anywhere) and picks how long it stays open (1 to 12 hours).
 * - OAuth 2.1 for the apps, exactly the flow the Mac's phone mode and the hosted tier use (`connect/oauth.ts`: metadata, registration
 * (no client metadata document: refused without a fetch), PKCE S256 only, `iss` on the redirect, tokens bound to this address), with one difference: the
 * approval page creates nothing. It offers only the standby connections the person made on the Mac, and the passphrase must be typed
 * on it. The app's token is tied to that one standby connection, and dies with it.
 * - `/mcp`: the app's reads, answered by core.ts.
 * - `/healthz`: `{"status":"ok"}` and nothing else.
 *
 * Tokens are kept only as hashes, on the server's disk. Nothing here writes anything about the person's notes.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  Codes, OAuthError, authorizationServerMetadata, checkAuthorizeRequest, protectedResourceMetadata, readOAuthForm, registerClient, rememberApproved, s256, sameResource, validVerifier,
} from '../connect/oauth.js';
import { DEFAULT_LEASE_HOURS, MAX_LEASE_HOURS, StandbyCore } from './core.js';
import { addressKey } from '../secure/address-key.js';

export const ACCESS_TTL_MS = 3600_000;
export const REFRESH_TTL_MS = 30 * 24 * 3600_000;
const MAX_BODY = 64 * 1024;
/*
 * App registrations are not counted. AUD21-11 once found a flood pushing out a real app
 * mid-approval; registration now stores nothing (connect/oauth.ts registerClient returns a signed id), so there is nothing to push out,
 * and an hourly count could only be filled by a stranger to keep the owner's app out. The app is written down at code redemption.
 */

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const b64url = (b: Buffer) => b.toString('base64url');
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

interface TokenRec { hash: string; kind: 'access' | 'refresh'; slot: string; clientId: string; resource: string; exp: number; family: string; used?: boolean }

/** Hash-only token store, one file. A refresh token used twice ends its whole family. */
export class TokenStore {
  constructor(private file: string, private now: () => number) {}
  private load(): TokenRec[] {
    let raw: string;
    try { raw = fs.readFileSync(this.file, 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []; throw e; }
    const j = JSON.parse(raw) as { v?: number; tokens?: TokenRec[] };
    if (j.v !== 1 || !Array.isArray(j.tokens)) throw new Error('the standby sign-in file is damaged; no app can sign in until it is repaired');
    return j.tokens;
  }
  private save(t: TokenRec[]): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ v: 1, tokens: t.filter(x => x.exp > this.now()) }), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }
  private find(list: TokenRec[], token: string, kind: TokenRec['kind']): TokenRec | null {
    const h = Buffer.from(sha(token), 'hex');
    let hit: TokenRec | null = null;
    for (const t of list) { const b = Buffer.from(t.hash, 'hex'); if (t.kind === kind && b.length === h.length && timingSafeEqual(b, h)) hit = t; }
    return hit;
  }
  issue(slot: string, clientId: string, resource: string, family = b64url(randomBytes(12))) {
    const access = `sbsa_${b64url(randomBytes(32))}`;
    const refresh = `sbsr_${b64url(randomBytes(32))}`;
    const n = this.now();
    const list = this.load();
    list.push({ hash: sha(access), kind: 'access', slot, clientId, resource, exp: n + ACCESS_TTL_MS, family });
    list.push({ hash: sha(refresh), kind: 'refresh', slot, clientId, resource, exp: n + REFRESH_TTL_MS, family });
    this.save(list);
    return { access_token: access, refresh_token: refresh, token_type: 'Bearer' as const, expires_in: Math.floor(ACCESS_TTL_MS / 1000), scope: 'shrugbit' };
  }
  slotFor(token: string, resource: string): string | null {
    if (!/^sbsa_[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const t = this.find(this.load(), token, 'access');
    return t && t.exp > this.now() && sameResource(t.resource, resource) ? t.slot : null;
  }
  refresh(token: string, clientId: string, state: (slot: string) => 'ended' | 'paused' | 'live') {
    const list = this.load();
    const t = /^sbsr_[A-Za-z0-9_-]{43}$/.test(token) ? this.find(list, token, 'refresh') : null;
    if (!t || t.exp <= this.now() || t.clientId !== clientId) throw new OAuthError('invalid_grant', 'the refresh token is not valid');
    const st = state(t.slot);
    if (st === 'ended') { this.save(list.filter(x => x.slot !== t.slot)); throw new OAuthError('invalid_grant', 'this standby connection was ended by its owner'); }
    // Paused on the Mac (AUD21-1): refused, and the sign-in is kept, so a resume on the Mac lets the app back in without a new approval.
    if (st === 'paused') throw new OAuthError('temporarily_unavailable', 'this standby connection is paused on its owner\'s Mac', 503);
    if (t.used) { this.save(list.filter(x => x.family !== t.family)); throw new OAuthError('invalid_grant', 'the refresh token was already used; this sign-in has been ended'); }
    t.used = true;
    for (const x of list) if (x.family === t.family && x.kind === 'refresh' && x.used) x.exp = Math.max(x.exp, this.now() + REFRESH_TTL_MS);
    this.save(list.filter(x => !(x.family === t.family && x.kind === 'access')));
    return this.issue(t.slot, clientId, t.resource, t.family);
  }
  /** Ends one sign-in: every token of the family a code's redemption started (W6 F3). */
  dropFamily(family: string): void { const l = this.load(); if (l.some(x => x.family === family)) this.save(l.filter(x => x.family !== family)); }
  dropSlot(slot: string): void { const l = this.load(); if (l.some(x => x.slot === slot)) this.save(l.filter(x => x.slot !== slot)); }
  revoke(token: string): void {
    const l = this.load();
    const t = this.find(l, token, token.startsWith('sbsr_') ? 'refresh' : 'access');
    if (t) this.save(l.filter(x => (t.kind === 'refresh' ? x.family !== t.family : x.hash !== t.hash)));
  }
}

export interface StandbyHttpOptions { core: StandbyCore; publicUrl: string; stateDir: string; now?: () => number }

function page(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title>`
    + '<style>body{font:17px/1.45 system-ui,sans-serif;max-width:34rem;margin:0 auto;padding:16px;color:#111;background:#fff}input,select,button{font:inherit;padding:10px;width:100%;box-sizing:border-box;margin:6px 0}button{background:#111;color:#fff;border:0;border-radius:8px}.note{color:#555;font-size:15px}label{display:block;margin-top:12px}@media (prefers-color-scheme:dark){body{background:#111;color:#eee}button{background:#eee;color:#111}.note{color:#aaa}}</style>'
    + `</head><body><h1>${esc(title)}</h1>${body}</body></html>`;
}

const STANDBY_NOTE = '<p class="note">This is the standby copy on your own server. It holds only what your Mac already lets each standby app read, without the areas you opened only until a date, it is read-only, and it cannot answer questions (the model is on your Mac). Your Mac stays the original.</p>';

export function createStandbyHttp(o: StandbyHttpOptions): http.Server {
  const now = o.now ?? (() => Date.now());
  const pub = new URL(o.publicUrl);
  if (pub.protocol !== 'https:') throw new Error('The standby address must be https (Caddy in front).');
  const origin = pub.origin;
  const mcpResource = `${origin}/mcp`;
  const oauthRoot = path.join(o.stateDir, 'oauth');
  const tokens = new TokenStore(path.join(o.stateDir, 'tokens.json'), now);
  const codes = new Codes();
  const tickets = new Map<string, { bound: string; exp: number }>();
  // The address that tried a passphrase: the last X-Forwarded-For entry, which Caddy writes itself; else the connection's own.
  const who = (req: http.IncomingMessage): string => {
    const xff = String(req.headers['x-forwarded-for'] ?? '').split(',').map(x => x.trim()).filter(Boolean);
    // Counted by addressKey: an IPv6 address by its /64, an IPv4-mapped one as its IPv4.
    return addressKey((xff.at(-1) ?? req.socket.remoteAddress ?? 'unknown').slice(0, 64));
  };

  const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY', 'Strict-Transport-Security': 'max-age=31536000' };
  const json = (res: http.ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}) => {
    res.writeHead(status, { ...headers, 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", 'Content-Type': 'application/json', ...extra });
    res.end(JSON.stringify(body));
  };
  const html = (res: http.ServerResponse, status: number, body: string) => {
    // Pages say same-origin, not no-referrer: under no-referrer a browser sends "Origin: null" with a plain form post (Fetch,
    // "serializing a request origin"), and the Origin check below would refuse the person's own form. Nothing goes to another site.
    res.writeHead(status, { ...headers, 'Referrer-Policy': 'same-origin', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'", 'Content-Type': 'text/html; charset=utf-8' });
    res.end(body);
  };
  const readBody = (req: http.IncomingMessage) => new Promise<string | null>(resolve => {
    const chunks: Buffer[] = []; let size = 0; let done = false;
    req.on('data', (c: Buffer) => { if (done) return; size += c.length; if (size > MAX_BODY) { done = true; resolve(null); req.resume(); return; } chunks.push(c); });
    req.on('end', () => { if (!done) { done = true; resolve(Buffer.concat(chunks).toString('utf8')); } });
    req.on('error', () => { if (!done) { done = true; resolve(null); } });
  });
  // A form post must come from this address's own page (no other site can make the person's browser approve anything).
  const sameOrigin = (req: http.IncomingMessage) => req.headers.origin === origin;
  const unauthorized = (res: http.ServerResponse, why: string) => json(res, 401, { error: 'invalid_token', error_description: why }, { 'WWW-Authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"` });

  const openPage = (msg = '') => page('Open the standby copy', `${STANDBY_NOTE}${msg ? `<p><strong>${esc(msg)}</strong></p>` : ''}`
    + `<form method="post" action="/open"><label for="p">Standby passphrase</label><input id="p" name="passphrase" type="password" autocomplete="current-password" required>`
    + `<label for="h">Stay open for</label><select id="h" name="hours">${[1, 2, 4, 8, 12].map(h => `<option value="${h}"${h === DEFAULT_LEASE_HOURS ? ' selected' : ''}>${h} hour${h > 1 ? 's' : ''}</option>`).join('')}</select>`
    + '<button type="submit">Open</button></form>'
    + `<p class="note">When the time runs out, the key is wiped from this server's memory and apps are told it is locked. Up to ${MAX_LEASE_HOURS} hours.</p>`);

  const closePage = (msg = '') => page('The standby copy is open', `${STANDBY_NOTE}${msg ? `<p><strong>${esc(msg)}</strong></p>` : ''}`
    + '<form method="post" action="/close"><label for="p">Standby passphrase</label><input id="p" name="passphrase" type="password" autocomplete="current-password" required><button type="submit">Close now</button></form>'
    + '<p class="note">Closing needs the standby passphrase, so nobody else can shut your apps out. It also closes by itself when its time runs out.</p>');

  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', origin);
      const host = (req.headers.host ?? '').toLowerCase();
      if (host !== pub.host.toLowerCase()) { res.writeHead(421, headers); res.end(); return; }
      const p = url.pathname;
      if (req.method === 'GET' && p === '/healthz') return json(res, 200, { status: 'ok' });
      if (req.method === 'GET' && (p === '/.well-known/oauth-protected-resource' || p === '/.well-known/oauth-protected-resource/mcp')) return json(res, 200, { ...protectedResourceMetadata(origin), resource_name: 'Shrugbit standby copy (read-only)' });
      if (req.method === 'GET' && p === '/.well-known/oauth-authorization-server') return json(res, 200, authorizationServerMetadata(origin, { documents: false }));

      if (p === '/open' && req.method === 'GET') {
        const st = o.core.status();
        // Whether it is open, and nothing else: the times are shown only to whoever just typed the passphrase.
        return html(res, 200, st.open ? closePage() : openPage());
      }
      if (p === '/open' && req.method === 'POST') {
        if (!sameOrigin(req)) return html(res, 403, page('Refused', '<p>This form only works from its own page.</p>'));
        const raw = await readBody(req);
        if (raw === null) return html(res, 413, page('Refused', '<p>Too large.</p>'));
        const f = Object.fromEntries(new URLSearchParams(raw));
        const r = o.core.unlock(f.passphrase ?? '', Number(f.hours ?? DEFAULT_LEASE_HOURS), who(req));
        if (!r.ok) return html(res, 401, openPage(r.why));
        // The close token goes only to whoever just typed the passphrase: their Close now button works without typing it again.
        const ct = o.core.issueCloseToken();
        return html(res, 200, page('The standby copy is open', `${STANDBY_NOTE}<p>Open until ${esc(r.ends)}. Your connected apps can read it now.</p>`
          + `<form method="post" action="/close"><input type="hidden" name="close_token" value="${esc(ct ?? '')}"><button type="submit">Close now</button></form>`));
      }
      if (p === '/close' && req.method === 'POST') {
        // AUD21-2: the Origin header alone proved nothing (a script sets it to anything), so anyone could close the copy
        // over and over. Closing now needs the close token handed to whoever just opened it, or the standby passphrase; wrong tries
        // count toward the same pause as wrong passphrases.
        if (!sameOrigin(req)) return html(res, 403, page('Refused', '<p>This form only works from its own page.</p>'));
        const raw = await readBody(req);
        if (raw === null) return html(res, 413, page('Refused', '<p>Too large.</p>'));
        const f = Object.fromEntries(new URLSearchParams(raw));
        const r = o.core.closeWith({ token: f.close_token, passphrase: f.passphrase }, who(req));
        if (!r.ok) return html(res, 401, closePage(r.why));
        return html(res, 200, page('Closed', r.already ? '<p>It was already closed. Apps are told it is locked.</p>' : '<p>The key is wiped from this server\'s memory. Apps are told it is locked.</p>'));
      }

      if (p === '/oauth/register' && req.method === 'POST') {
        const raw = await readBody(req);
        if (raw === null) return json(res, 413, { error: 'invalid_client_metadata' });
        let body: Record<string, unknown>;
        try { body = JSON.parse(raw) as Record<string, unknown>; } catch { return json(res, 400, { error: 'invalid_client_metadata' }); }
        try { return json(res, 201, registerClient(body, oauthRoot)); } catch (e) { return json(res, 400, { error: 'invalid_client_metadata', error_description: (e as Error).message }); }
      }
      if (p === '/oauth/authorize' && (req.method === 'GET' || req.method === 'POST')) {
        let q: Record<string, string>;
        if (req.method === 'POST') {
          if (!sameOrigin(req)) return html(res, 403, page('Refused', '<p>This form only works from its own page.</p>'));
          const raw = await readBody(req);
          if (raw === null) return html(res, 413, page('Refused', '<p>Too large.</p>'));
          q = Object.fromEntries(new URLSearchParams(raw));
        } else q = Object.fromEntries(url.searchParams);
        let checked;
        // As on the phone door, a client id that is an address is refused without fetching it, so a stranger cannot make
        // this server fetch an address of their choosing before any passphrase.
        try { checked = await checkAuthorizeRequest(q, oauthRoot, mcpResource, { registeredOnly: true }); } catch (e) { return html(res, 400, page('This app cannot connect', `<p>${esc((e as Error).message)}</p>`)); }
        if (checked.lane) return html(res, 400, page('This app cannot connect', '<p>Lanes are not on the standby copy in this version.</p>'));
        const hidden = ['response_type', 'client_id', 'redirect_uri', 'code_challenge', 'code_challenge_method', 'state', 'resource'].map(k => q[k] !== undefined ? `<input type="hidden" name="${k}" value="${esc(q[k])}">` : '').join('');
        // Two steps, so nothing about the person shows to a stranger: the passphrase first (the slot list is never on a page before it),
        // then a choice among the standby connections, carried by a one-time ticket bound to this app's request (two minutes).
        const form = (msg: string, ticket: string | null) => {
          const slots = ticket ? o.core.slots() : [];
          const body = ticket
            ? `<input type="hidden" name="ticket" value="${esc(ticket)}"><label for="s">Which standby connection</label><select id="s" name="slot">${slots.map(s => `<option value="${esc(s.slot)}">${esc(s.label)} (follows your Mac connection for ${esc(s.vendor)})</option>`).join('')}</select>`
            : '<label for="p">Standby passphrase</label><input id="p" name="passphrase" type="password" autocomplete="current-password" required>';
          return page(`Connect ${checked.client.client_name}`, `${STANDBY_NOTE}${msg ? `<p><strong>${esc(msg)}</strong></p>` : ''}<p>${esc(checked.client.client_name)} asks to read your standby copy. It gets exactly what the standby connection you choose gets on your Mac, read-only. Standby connections are made on your Mac only (shrugbit standby add).</p><p>If the copy is closed, typing the passphrase here also opens it for 8 hours. You can close it sooner on this server's /open page.</p>`
            + `<form method="post" action="/oauth/authorize">${hidden}${body}<button type="submit" name="decision" value="allow">${ticket ? 'Allow' : 'Continue'}</button><button type="submit" name="decision" value="deny">Deny</button></form>`);
        };
        if (req.method === 'GET') return html(res, 200, form('', null));
        const back = new URL(checked.redirectUri);
        if (q.state) back.searchParams.set('state', q.state);
        back.searchParams.set('iss', origin);
        if (q.decision !== 'allow') { back.searchParams.set('error', 'access_denied'); res.writeHead(302, { ...headers, Location: back.toString() }); res.end(); return; }
        const bound = `${checked.client.client_id}\u0000${checked.redirectUri}\u0000${q.code_challenge}`;
        if (!q.ticket) {
          // The passphrase every time an app is approved: an open copy alone never lets a new app in.
          const r = o.core.confirm(q.passphrase ?? '', who(req));
          if (!r.ok) return html(res, 401, form(r.why, null));
          const ticket = b64url(randomBytes(24));
          const t = now();
          for (const [k, v] of tickets) if (v.exp <= t) tickets.delete(k);
          if (tickets.size > 50) tickets.clear();
          tickets.set(sha(ticket), { bound, exp: t + 120_000 });
          return html(res, 200, form('', ticket));
        }
        const rec = tickets.get(sha(q.ticket));
        tickets.delete(sha(q.ticket ?? ''));
        if (!rec || rec.exp <= now() || rec.bound !== bound) return html(res, 401, form('That took too long or did not come from this page. Type the passphrase again.', null));
        const slot = o.core.slots().find(s => s.slot === q.slot);
        if (!slot) return html(res, 400, form('Choose one of your standby connections. Type the passphrase again.', null));
        const code = codes.issue({ clientId: checked.client.client_id, clientName: checked.client.client_name, redirectUri: checked.redirectUri, challenge: q.code_challenge, resource: checked.resource, preset: `standby:${slot.slot}` });
        back.searchParams.set('code', code);
        res.writeHead(302, { ...headers, Location: back.toString() }); res.end(); return;
      }
      if (p === '/oauth/token' && req.method === 'POST') {
        const raw = await readBody(req);
        try {
          if (raw === null) throw new OAuthError('invalid_request', 'too large');
          const f = readOAuthForm(raw, String(req.headers['content-type'] ?? ''));
          if (f.grant_type === 'authorization_code') {
            const rec = f.code ? codes.redeem(f.code) : null;
            // A code used a second time (W6 F3, OAuth 2.1 section 4.1.3): the sign-in its first use made ends, every token of it.
            if (!rec && f.code) {
              const again = codes.reused(f.code);
              if (again?.grantId) { tokens.dropFamily(again.grantId); throw new OAuthError('invalid_grant', 'the code was already used; the sign-in it made has been ended'); }
            }
            if (!rec || rec.clientId !== f.client_id || rec.redirectUri !== f.redirect_uri || !rec.preset.startsWith('standby:')) throw new OAuthError('invalid_grant', 'the code is not valid for this app and address');
            if (!validVerifier(f.code_verifier) || s256(f.code_verifier) !== rec.challenge) throw new OAuthError('invalid_grant', 'the code verifier does not match');
            if (f.resource && !sameResource(f.resource, rec.resource)) throw new OAuthError('invalid_target', 'the code was issued for another server');
            const slot = rec.preset.slice('standby:'.length);
            const st = o.core.slotState(slot);
            if (st === 'ended') throw new OAuthError('invalid_grant', 'this standby connection was ended by its owner');
            if (st === 'paused') throw new OAuthError('invalid_grant', 'this standby connection is paused on its owner\'s Mac');
            // Approved and redeemed: only now is the signed registration written down (W6 F1; registration stores nothing).
            rememberApproved(rec.clientId, oauthRoot);
            const family = randomBytes(12).toString('base64url');
            codes.madeGrant(f.code, family);
            return json(res, 200, tokens.issue(slot, rec.clientId, rec.resource, family));
          }
          if (f.grant_type === 'refresh_token') return json(res, 200, tokens.refresh(f.refresh_token ?? '', f.client_id ?? '', s => o.core.slotState(s)));
          throw new OAuthError('unsupported_grant_type', 'use authorization_code or refresh_token');
        } catch (e) {
          if (e instanceof OAuthError) return json(res, e.status, { error: e.code, error_description: e.message });
          return json(res, 500, { error: 'server_error' });
        }
      }
      if (p === '/oauth/revoke' && req.method === 'POST') {
        const raw = await readBody(req);
        try { const f = readOAuthForm(raw ?? '', String(req.headers['content-type'] ?? '')); if (f.token) tokens.revoke(f.token); } catch { /* RFC 7009: always 200 */ }
        return json(res, 200, {});
      }

      if (p === '/mcp') {
        if (req.method !== 'POST') { res.writeHead(405, { ...headers, Allow: 'POST' }); res.end(); return; }
        const auth = String(req.headers.authorization ?? '');
        const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
        const slot = token ? tokens.slotFor(token, mcpResource) : null;
        if (!slot) return unauthorized(res, 'sign in again');
        // Ended: refused and its tokens dropped. Paused on the Mac: answered below with the plain "paused" refusal, tokens kept.
        if (o.core.slotState(slot) === 'ended') { o.core.refuseEnded(slot); tokens.dropSlot(slot); return unauthorized(res, 'this standby connection was ended by its owner'); }
        const raw = await readBody(req);
        if (raw === null) return json(res, 413, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Request too large' } });
        // The key is tested again once the body is in: a token dropped or expired while the body was on its way is not served.
        if (tokens.slotFor(token, mcpResource) !== slot) return unauthorized(res, 'sign in again');
        let msg: unknown;
        try { msg = JSON.parse(raw); } catch { return json(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
        if (Array.isArray(msg)) return json(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Batches are not supported' } });
        const out = o.core.handle(msg, slot);
        if (out === null) { res.writeHead(202, headers); res.end(); return; }
        if (out.error?.code === -32001 && !o.core.isOpen()) return json(res, 503, out, { 'Retry-After': '600' });
        return json(res, 200, out);
      }
      if (req.method === 'GET' && p === '/') { res.writeHead(303, { ...headers, Location: '/open' }); res.end(); return; }
      json(res, 404, { error: 'not found' });
    } catch {
      if (!res.headersSent) json(res, 500, { error: 'The standby server could not answer. Nothing was sent.' });
      else res.end();
    }
  });
}
