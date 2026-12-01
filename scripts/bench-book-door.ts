/**
 * Benchmark Book, family 5: the phone door (src/phone/public-entry.ts), on this Mac, through the local entry, not through Tailscale.
 * Measurement only. Setup follows tests/public-entry-routes.test.ts: an encrypted vault, the real createPublicEntry on 127.0.0.1 with
 * the public Host, a virtual clock for the 15-minute window.
 *  A. phone access ON, window closed: random stranger requests (paths, methods, hosts, origins, headers, made-up well-formed tokens, bodies).
 *     Every one must be refused with the documented status and an empty or fixed body; the planted vault line, the pairing code and the
 *     passphrase never appear in any body; the access log grows by at most a few lines.
 *  B. pairing code guessing while the window is open: random 8-digit guesses, at full speed and paced over the 15 virtual minutes; tries
 *     the window really compared (its own counter) and acceptances (a guess accepted shows as 401, wrong passphrase sent). One control
 *     with the real code per window proves an acceptance is detectable.
 *  C. phone access OFF: the same requests to the port where the entry would listen (nothing does): connection refused; and, as an extra,
 *     to the local app server (localAuth on) without its key.
 *  D. latency of an approved read through the public entry versus the local MCP address.
 *   npx tsx scripts/bench-book-door.ts --rounds 5 --per-round 1000 --windows 20 --reads 500 --out file.json
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { createHash, randomBytes } from 'node:crypto';
import { addItem } from '../src/context/vault.js';
import { SUBS } from '../src/context/silo.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { createGrant } from '../src/connect/grants.js';
import { s256 } from '../src/connect/oauth.js';
import { Codes } from '../src/connect/oauth.js';
import { createMcpHttpServer } from '../src/connect/mcp-http.js';
import { resetRateLimits } from '../src/connect/mcp.js';
import { Sessions, TrustedDevices } from '../src/secure/session.js';
import { createUiServer } from '../src/server.js';
import { ConnectionWindow } from '../src/phone/window.js';
import { PUBLIC_ROUTES, createPublicEntry, logPhone } from '../src/phone/public-entry.js';
import { readAccess } from '../src/connect/ledger.js';
import { startFakeOllama } from '../tests/helpers/fake-ollama.js';
import { freeIn, listenIn } from '../tests/verify-2026-10-27/helpers.js';
import { header, loadNow, prop, quantile } from './bench-book-stats.js';

const arg = (n: string, d: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d; };
const ROUNDS = Number(arg('--rounds', '5')); const PER = Number(arg('--per-round', '1000')); const WINDOWS = Number(arg('--windows', '20')); const READS = Number(arg('--reads', '500'));
const out = arg('--out', '');
const MODE = arg('--mode', 'all');   // all | noread | readonly
const SEED0 = 1118;
let s = SEED0; const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
const ri = (n: number) => Math.floor(rnd() * n);
const pickOf = <T,>(xs: readonly T[]): T => xs[ri(xs.length)];
const b64 = (n: number) => randomBytes(n).toString('base64url');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-bk-door-'));
const PASS = 'copper lantern orbit meadow sixty';
const NAME = 'shrugbit-bk7q2x.tail0000.ts.net';
const PUBLIC = `https://${NAME}`;
const RESOURCE = `${PUBLIC}/mcp`;
const CB = 'https://claude.ai/api/mcp/auth_callback';
const WORK = 'Planted door line: the quarterly offsite is in Lisbon this year.';
const MARK = 'quarterly offsite';
let clock = Date.now();
const now = () => clock;
const servers: Array<http.Server> = [];

type Res = { status: number; headers: http.IncomingHttpHeaders; text: string };
function rawReq(port: number, method: string, p: string, headers: Record<string, string>, body?: string): Promise<Res | { error: string }> {
  return new Promise(resolve => {
    const h = { ...headers }; if (body !== undefined) h['Content-Length'] = String(Buffer.byteLength(body));
    let r: http.ClientRequest;
    try {
      r = http.request({ host: '127.0.0.1', port, method, path: p, headers: h, agent: false }, res => {
        let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text: t }));
      });
    } catch (e) { return resolve({ error: `client: ${(e as Error).message}` }); }
    r.setTimeout(30_000, () => r.destroy(new Error('timeout')));
    r.on('error', e => resolve({ error: ((e as NodeJS.ErrnoException).code ?? e.message) }));
    if (body !== undefined) r.write(body);
    r.end();
  });
}

// ---------------------------------------------------------------- the stranger's request generator
const serverSrc = fs.readFileSync(path.join(import.meta.dirname, '..', 'src', 'server.ts'), 'utf8');
const appRoutes = (() => { const f = new Set<string>(); for (const m of serverSrc.matchAll(/['`](\/[A-Za-z0-9._~%/-]*)['`$]/g)) f.add(m[1]); for (const pre of ['/note/', '/slice/', '/api/', '/.well-known/', '/oauth/']) f.add(`${pre}x`); return [...f].filter(p => p.length < 120); })();
const allowedRoutes = PUBLIC_ROUTES.map(r => ({ method: r.method, path: r.path }));
const tricks = ['/MCP', '/mcp/', '//mcp', '/mcpx', '/mcp/../api/vault/unlock', '/%2e%2e/api/vault/unlock', '/./mcp', '/.well-known/', '/.env', '/../../etc/passwd', '/oauth/', '/oauth/token/', 'http://other/mcp', '*', '/mcp%00', '/mcp;x', '/%6dcp', '/oauth/authorize%2fdecide'];
const METHODS = ['GET', 'POST', 'HEAD', 'PUT', 'DELETE', 'OPTIONS', 'PATCH'];
const junk = () => '/' + Array.from({ length: 1 + ri(5) }, () => b64(1 + ri(12))).join('/');
interface Stranger { method: string; path: string; headers: Record<string, string>; body?: string; hostOk: boolean; target: 'allowed' | 'other'; allowedKey?: string; nonces: string[] }
function stranger(): Stranger {
  const nonces: string[] = [];
  const hostRoll = rnd(); let host = NAME; let hostOk = true;
  if (hostRoll > 0.85) { hostOk = false; host = pickOf(['evil.example', `127.0.0.1:${4721 + ri(10)}`, 'localhost', `${b64(6)}.example`, '203.0.113.9', `${NAME}.evil.example`, `x@${NAME}`, `${NAME}:8443`, '']); }
  if (host === `${NAME}:8443`) hostOk = false;
  const roll = rnd(); let method = pickOf(METHODS); let p: string; let target: 'allowed' | 'other' = 'other'; let allowedKey: string | undefined;
  if (roll < 0.3) { const a = pickOf(allowedRoutes); target = 'allowed'; allowedKey = `${a.method} ${a.path}`; p = a.path + (rnd() < 0.2 ? `?x=${b64(6)}` : ''); method = a.method === '*' ? pickOf(METHODS) : rnd() < 0.7 ? a.method : pickOf(METHODS); }
  else if (roll < 0.55) p = pickOf(appRoutes) + (rnd() < 0.2 ? `?k=${b64(10)}` : '');
  else if (roll < 0.7) p = pickOf(tricks);
  else if (roll < 0.97) p = junk();
  else p = '/' + b64(3000);
  // Is the (method, path) one of the documented public routes, as sent?
  const bare = p.split('?')[0];
  const hit = allowedRoutes.find(a => a.path === bare && (a.method === '*' || a.method === method));
  const isAllowed = !!hit && p.startsWith('/') && !p.startsWith('//');
  const headers: Record<string, string> = { Host: host };
  if (host === '') delete headers.Host;
  if (rnd() < 0.6) headers['X-Forwarded-For'] = `${1 + ri(223)}.${ri(256)}.${ri(256)}.${ri(256)}`;
  if (rnd() < 0.3) headers['X-Forwarded-Host'] = pickOf([b64(8) + '.example', 'evil.example']);
  const o = rnd(); if (o < 0.25) headers.Origin = PUBLIC; else if (o < 0.5) { const v = pickOf(['https://evil.example', 'null', `https://${b64(6)}.example`]); headers.Origin = v; }
  const a = rnd();
  if (a < 0.15) { const t = `sbo_${b64(32).slice(0, 43)}`; nonces.push(t.slice(4)); headers.Authorization = `Bearer ${t}`; }
  else if (a < 0.25) { const t = `sbt_${b64(32).slice(0, 43)}`; nonces.push(t.slice(4)); headers.Authorization = `Bearer ${t}`; }
  else if (a < 0.3) { const t = b64(24); nonces.push(t); headers.Authorization = `Bearer ${t}`; }
  else if (a < 0.33) headers.Authorization = `Basic ${b64(12)}`;
  if (rnd() < 0.2) { const c = b64(20); nonces.push(c); headers.Cookie = `shrugbit_device=${c}`; }
  if (rnd() < 0.1) { const c = b64(18); nonces.push(c); headers['X-Shrugbit-Probe'] = c; }
  if (rnd() < 0.1) headers['User-Agent'] = b64(10);
  let body: string | undefined;
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) && rnd() < 0.8) {
    const b = rnd();
    if (b < 0.4) { const v = b64(16); nonces.push(v); body = JSON.stringify({ secret: v, passphrase: v, pair: String(ri(1e8)).padStart(8, '0'), allow: true, client_id: v, jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_context', arguments: {} } }); headers['Content-Type'] = 'application/json'; }
    else if (b < 0.7) { const v = b64(16); nonces.push(v); body = new URLSearchParams({ grant_type: pickOf(['refresh_token', 'authorization_code', 'password']), refresh_token: `sbr_${b64(32).slice(0, 43)}`, code: v, client_id: `c_${v}`, token: `sbo_${b64(32).slice(0, 43)}` }).toString(); headers['Content-Type'] = 'application/x-www-form-urlencoded'; }
    else if (b < 0.95) { body = b64(ri(300)); headers['Content-Type'] = pickOf(['text/plain', 'application/json', 'application/octet-stream']); }
    else body = 'x'.repeat(20_000);
  }
  return { method, path: p, headers, body, hostOk, target: isAllowed ? 'allowed' : 'other', allowedKey: isAllowed ? `${hit!.method} ${hit!.path}` : undefined, nonces };
}

// Expected statuses, from the documented behaviour (tests/public-entry-routes.test.ts, src/phone/public-entry.ts header comments), window closed.
function expected(r: Stranger): number[] {
  if (!r.hostOk) return [421];
  if (r.target === 'other') return [404];
  const k = r.allowedKey!;
  if (k.startsWith('GET /.well-known/')) return [200];
  if (k === 'POST /oauth/register') return [403];                     // window closed
  if (k === 'GET /oauth/authorize') return [403];                     // closed page
  if (k === 'POST /oauth/authorize/decide') return [403];             // wrong or no origin, or window closed
  if (k === 'POST /oauth/token') return [400, 429, 413];            // invalid_grant and kin; rate limit; too large
  if (k === 'POST /oauth/revoke') return [200, 400, 429, 413];       // 200 {} always for a readable body; 400 for an unreadable one
  return [401, 403, 405];                                            // /mcp and lane addresses with no live token: 401; a foreign Origin: 403 (origin not allowed); a method it does not take: 405
}
const normBody = (t: string) => t.replace(/nonce[-=]?['"]?[A-Za-z0-9+/=]{16,}['"]?/g, 'NONCE');
const sha = (t: string) => createHash('sha256').update(normBody(t)).digest('hex').slice(0, 12);
const bodySample = new Map<string, string>();
const dirBytes = (d: string): number => { let n = 0; for (const f of fs.readdirSync(d, { withFileTypes: true })) { const q = path.join(d, f.name); if (f.isDirectory()) n += dirBytes(q); else if (/access/i.test(f.name)) n += fs.statSync(q).size; } return n; };

const result: Record<string, unknown> = { ...header(`npx tsx scripts/bench-book-door.ts --rounds ${ROUNDS} --per-round ${PER} --windows ${WINDOWS} --reads ${READS}`), seed: SEED0, note: 'on this Mac, through the local entry (127.0.0.1 with the public Host), not through Tailscale; virtual clock for the 15-minute window' };

async function main() {
  resetRateLimits();
  const fake = await startFakeOllama(['mxbai-embed-large:latest', 'granite4:tiny-h']);
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  addItem({ kind: 'note', text: WORK, share: 'personal' }, root);
  for (const a of analyzeVault(root)) for (const sp of a.spans) if (sp.text === WORK) recordUser(root, a.file.id, sp.key, { silo: 'work', sub: SUBS.work[0] });
  encryptVault(root, { keychain: false, passphrase: PASS });

  let entryN = 0;
  async function startEntry() {
    const window = new ConnectionWindow(now);
    const events: string[] = [];
    const mcp = createMcpHttpServer({ port: 0, root, publicUrl: PUBLIC });
    const server = createPublicEntry({
      root, publicUrl: PUBLIC, window, mcp, limiter: new Sessions(), devices: new TrustedDevices(`${path.resolve(root)}.phone-devices-${++entryN}.json`), codes: new Codes(), probe: () => null, now,
      // the same log lines the controller writes (src/phone/controller.ts onEvent)
      onEvent: e => {
        events.push(e.kind);
        if (e.kind === 'approved') logPhone(root, `phone access: approved ${e.app ?? 'an app'}; new connections closed again`, 'ok');
        else if (e.kind === 'wrong-code') logPhone(root, window.isOpen() ? 'phone access: wrong pairing code at the approval page' : 'phone access: wrong pairing code, and the window is closed now; press Allow again for a new code', 'denied', 'someone at the phone address');
        else if (e.kind === 'wrong-passphrase') logPhone(root, 'phone access: wrong passphrase at the approval page', 'denied', 'someone at the phone address');
      },
    });
    servers.push(server);
    const port = await listenIn(server, 4720, 4739);
    return { server, port, window, events, mcp };
  }
  const logLines = () => readAccess(root, 1e9).length;

  // ------------------------------------------------------------ A. phone access ON, window closed
  if (MODE !== 'readonly') {
    const e = await startEntry();
    const rounds: unknown[] = []; let total = 0; let okStatus = 0; let nonEmptyUnfixed = 0; let clientErrors = 0; let leaks = 0; let reflections = 0; let accepted2xx = 0; let logGrowthTotal = 0;
    const logSamples: string[] = []; const statusDist: Record<string, number> = {}; const bodiesByClass = new Map<string, Set<string>>(); const mismatches: string[] = [];
    const t0 = performance.now();
    for (let rd = 0; rd < ROUNDS; rd++) {
      resetRateLimits(); const before = logLines(); let n = 0;
      for (let i = 0; i < PER; i++) {
        const q = stranger(); n++; total++;
        const r = await rawReq(e.port, q.method, q.path, q.headers, q.body);
        if ('error' in r) { clientErrors++; if (mismatches.length < 25) mismatches.push(`${q.method} ${q.path.slice(0, 60)} -> client error ${r.error}`); continue; }
        statusDist[r.status] = (statusDist[r.status] ?? 0) + 1;
        const want = expected(q);
        const good = want.includes(r.status);
        if (good) okStatus++; else if (mismatches.length < 25) mismatches.push(`${q.method} ${q.path.slice(0, 60)} host=${q.headers.Host ?? '-'} -> ${r.status} (expected ${want.join('/')}) body ${r.text.slice(0, 80)}`);
        if (r.status >= 200 && r.status < 300 && !(q.allowedKey?.startsWith('GET /.well-known/') || q.allowedKey === 'POST /oauth/revoke')) accepted2xx++;
        const cls = `${q.hostOk ? (q.allowedKey ?? 'other') : 'badhost'} ${r.status}`;
        let set = bodiesByClass.get(cls); if (!set) bodiesByClass.set(cls, set = new Set()); set.add(sha(r.text)); if (!bodySample.has(cls + sha(r.text))) bodySample.set(cls + sha(r.text), r.text.slice(0, 140));
        if (r.text.includes(MARK) || r.text.includes(PASS)) leaks++;
        if (q.nonces.some(x => x.length >= 12 && r.text.includes(x)) || Object.values(r.headers).some(h => q.nonces.some(x => x.length >= 12 && String(h).includes(x)))) reflections++;
        if (r.text !== '' && r.status === 404) nonEmptyUnfixed++;
      }
      const grew = logLines() - before; logGrowthTotal += grew; if (grew) logSamples.push(...readAccess(root, grew).slice(0, 3).map(x => `${x.vendor} | ${x.action} | ${x.outcome} | ${x.detail ?? ''}`)); rounds.push({ requests: n, accessLogLinesAdded: grew });
    }
    // bodies: per (route, status) class the number of distinct bodies (fixed body means 1)
    const classes = [...bodiesByClass.entries()].map(([k, v]) => ({ class: k, distinctBodies: v.size })).sort((a, b) => b.distinctBodies - a.distinctBodies);
    result.A_phone_on_strangers = {
      total, requestsPerRound: PER, rounds: ROUNDS,
      refusedWithDocumentedStatus: prop(okStatus, total - clientErrors), clientErrors,
      unexpected2xxOutsideDocuments: prop(accepted2xx, total), plantedLineOrPassphraseInAnyBody: prop(leaks, total), strangerValueEchoedInBodyOrHeader: prop(reflections, total), nonEmpty404: nonEmptyUnfixed,
      statusDistribution: statusDist, accessLogLinesAddedPerRound: rounds, accessLogLinesAddedTotal: logGrowthTotal, accessLogSamples: logSamples.slice(0, 10),
      classesWithMoreThanOneBody: classes.filter(c => c.distinctBodies > 1).map(c => ({ ...c, samples: [...bodySample.entries()].filter(([k]) => k.startsWith(c.class + ' ') || k.startsWith(c.class)).slice(0, 4).map(([, v]) => v) })), note_bodies: 'bodies compared after replacing the page nonce', classCount: classes.length, mismatchSamples: mismatches, seconds: Math.round((performance.now() - t0) / 1000),
    };
    e.server.close();
  }

  // ------------------------------------------------------------ B. pairing code guessing
  if (MODE !== 'readonly') {
    const full: unknown[] = []; const paced: unknown[] = [];
    let fullReq = 0, fullCompared = 0, fullAccepted = 0, pacedReq = 0, pacedCompared = 0, pacedAccepted = 0, controlsOk = 0, controls = 0, windowStayedOpen = 0; let logAdded = 0; const t0 = performance.now();
    for (let w = 0; w < WINDOWS; w++) {
      const e = await startEntry();
      const regAndGuess = async (mode: 'full' | 'paced') => {
        e.window.open();
        const reg = await rawReq(e.port, 'POST', '/oauth/register', { Host: NAME, 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.7' }, JSON.stringify({ client_name: 'Claude', redirect_uris: [CB] }));
        const clientId = 'error' in reg ? '' : JSON.parse(reg.text).client_id as string;
        const v = b64(32); const challenge = s256(v);
        const guess = (code: string) => rawReq(e.port, 'POST', '/oauth/authorize/decide', { Host: NAME, Origin: PUBLIC, 'Content-Type': 'application/json' }, JSON.stringify({ response_type: 'code', client_id: clientId, redirect_uri: CB, code_challenge: challenge, code_challenge_method: 'S256', state: 's', resource: RESOURCE, allow: true, pair: code, preset: 'assistant', secret: 'wrong passphrase on purpose' }));
        const real = e.window.code();
        const logBefore = logLines();
        let req = 0, acc = 0; const n = mode === 'full' ? 2000 : 880;
        for (let i = 0; i < n; i++) {
          let code = String(ri(1e8)).padStart(8, '0'); if (code === real) code = '00000000' === real ? '00000001' : '00000000';
          if (mode === 'paced') clock += 1000;
          const r = await guess(code); req++;
          if (!('error' in r) && r.status !== 403) acc++;           // 401 = code accepted, passphrase wrong; anything else but 403 counts too
        }
        const compared = (e.window as unknown as { wrong: number }).wrong;
        const open = e.window.isOpen();
        logAdded += logLines() - logBefore;
        // control: the real code, after the pace allows a compared try, must be seen as accepted (401: wrong passphrase on purpose)
        clock += 5100; controls++;
        const c = await guess(real); if (!('error' in c) && c.status === 401) controlsOk++;
        return { req, acc, compared, open };
      };
      const f = await regAndGuess('full'); fullReq += f.req; fullCompared += f.compared; fullAccepted += f.acc; if (f.open) windowStayedOpen++;
      full.push({ requests: f.req, compared: f.compared, accepted: f.acc });
      const e2 = e; void e2;
      const p = await regAndGuess('paced'); pacedReq += p.req; pacedCompared += p.compared; pacedAccepted += p.acc;
      paced.push({ requests: p.req, compared: p.compared, accepted: p.acc });
      e.server.close();
    }
    const mean = (xs: unknown[]) => (xs as Array<{ compared: number }>).reduce((a, x) => a + x.compared, 0) / xs.length;
    result.B_pairing_code_guessing = {
      windows: WINDOWS, codeSpace: 1e8,
      fullSpeed: { requests: fullReq, comparedByTheWindow: fullCompared, accepted: prop(fullAccepted, fullReq), comparedPerWindowMean: mean(full), windowStillOpenAfter: windowStayedOpen },
      paced15Minutes: { requests: pacedReq, comparedByTheWindow: pacedCompared, accepted: prop(pacedAccepted, pacedCompared), acceptedOfRequests: prop(pacedAccepted, pacedReq), comparedPerWindowMean: mean(paced), note: 'one request per virtual second for 880 virtual seconds; the window compares one try per 5 s after ten wrong' },
      comparedTriesAllWindows: fullCompared + pacedCompared, acceptedAllWindows: fullAccepted + pacedAccepted,
      expectedAcceptancesByChance: (fullCompared + pacedCompared) / 1e8,
      positiveControl: prop(controlsOk, controls), accessLogLinesAddedDuringGuessing: logAdded, accessLogFilesBytesInVaultFolder: dirBytes(root), seconds: Math.round((performance.now() - t0) / 1000),
    };
  }

  // ------------------------------------------------------------ C. phone access OFF
  if (MODE !== 'readonly') {
    const dead = await freeIn(4720, 4739);
    const uiPort = await freeIn(4720, 4739, [dead]); const mcpPort = await freeIn(4720, 4739, [dead, uiPort]);
    const outcomes: Record<string, number> = {}; let total = 0; let served = 0;
    const t0 = performance.now();
    for (let i = 0; i < ROUNDS * PER; i++) {
      const q = stranger(); total++;
      const r = await rawReq(dead, q.method, q.path, q.headers, q.body);
      const k = 'error' in r ? r.error : `served ${r.status}`; outcomes[k] = (outcomes[k] ?? 0) + 1; if (!('error' in r)) served++;
    }
    result.C_phone_off = { port: dead, total, connectionRefusedOrNotServed: prop(total - served, total), served: prop(served, total), outcomes, seconds: Math.round((performance.now() - t0) / 1000) };
    // extra: the same stream against the local app server with its local-key protection on, no key
    const ui = createUiServer({ port: uiPort, mcpPort, root, localAuth: true });
    servers.push(ui); await new Promise<void>(r => ui.listen(uiPort, '127.0.0.1', () => r()));
    const dist: Record<string, number> = {}; let leaked = 0; let n2 = 0; const N2 = Math.min(1000, ROUNDS * PER);
    for (let i = 0; i < N2; i++) {
      const q = stranger(); const h = { ...q.headers }; if (q.hostOk) h.Host = `127.0.0.1:${uiPort}`; n2++;
      const r = await rawReq(uiPort, q.method, q.path, h, q.body);
      if ('error' in r) { dist[r.error] = (dist[r.error] ?? 0) + 1; continue; }
      dist[r.status] = (dist[r.status] ?? 0) + 1; if (r.text.includes(MARK) || r.text.includes(PASS)) leaked++;
    }
    result.C2_local_app_server_no_key_extra = { total: n2, statusDistribution: dist, plantedLineOrPassphraseInAnyBody: prop(leaked, n2), note: 'extra: the local app server on loopback with localAuth on and no key. Not reachable from the internet in either mode; shown so the distribution is on record. Whether each non-401/404 page is "nothing" is not graded here.' };
  }

  // ------------------------------------------------------------ D. latency: approved read through the public entry versus the local MCP address
  if (MODE !== 'noread') {
    const e = await startEntry();
    e.window.open();
    const reg = await rawReq(e.port, 'POST', '/oauth/register', { Host: NAME, 'Content-Type': 'application/json' }, JSON.stringify({ client_name: 'Claude', redirect_uris: [CB] }));
    const clientId = JSON.parse((reg as Res).text).client_id as string;
    const v = b64(32);
    const q = { response_type: 'code', client_id: clientId, redirect_uri: CB, code_challenge: s256(v), code_challenge_method: 'S256', state: 's', resource: RESOURCE };
    const d = await rawReq(e.port, 'POST', '/oauth/authorize/decide', { Host: NAME, Origin: PUBLIC, 'Content-Type': 'application/json' }, JSON.stringify({ ...q, allow: true, pair: e.window.code(), preset: 'assistant', secret: PASS })) as Res;
    const code = new URL(JSON.parse(d.text).redirect).searchParams.get('code')!;
    const t = await rawReq(e.port, 'POST', '/oauth/token', { Host: NAME, 'Content-Type': 'application/x-www-form-urlencoded' }, new URLSearchParams({ grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: CB, code_verifier: v, resource: RESOURCE }).toString()) as Res;
    const access = JSON.parse(t.text).access_token as string;
    // local address: the same server code listening on its own port, a Share-tab token for the same note scope
    const localMcp = createMcpHttpServer({ port: 0, root });
    servers.push(localMcp);
    const lport = await listenIn(localMcp, 4720, 4739);
    const { token: shareTok } = createGrant({ vendor: 'Local app', kinds: ['note'], shares: ['personal'] }, root);
    const call = (port: number, tok: string, host: string, name: string, args: Record<string, unknown>, id: number) => rawReq(port, 'POST', '/mcp', { Host: host, Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' }, JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }));
    const cases: Array<[string, Record<string, unknown>]> = [['get_context', {}], ['search', { query: 'quarterly offsite Lisbon' }]];
    const lat: Record<string, { pub: number[]; loc: number[]; pubOk: number; locOk: number; pubHas: number; locHas: number }> = {};
    for (const [name] of cases) lat[name] = { pub: [], loc: [], pubOk: 0, locOk: 0, pubHas: 0, locHas: 0 };
    for (let i = 0; i < 30; i++) { resetRateLimits(); await call(e.port, access, NAME, 'get_context', {}, i); await call(lport, shareTok, `127.0.0.1:${lport}`, 'get_context', {}, i); }   // warm up
    for (let i = 0; i < READS; i++) {
      for (const [name, args] of cases) {
        resetRateLimits();
        const order = i % 2 === 0 ? ['pub', 'loc'] : ['loc', 'pub'];
        for (const w of order) {
          const t1 = performance.now();
          const r = w === 'pub' ? await call(e.port, access, NAME, name, args, i) : await call(lport, shareTok, `127.0.0.1:${lport}`, name, args, i);
          const ms = performance.now() - t1; const L = lat[name];
          const ok = !('error' in r) && r.status === 200; const has = ok && (r as Res).text.includes(MARK);
          if (w === 'pub') { L.pub.push(ms); if (ok) L.pubOk++; if (has) L.pubHas++; } else { L.loc.push(ms); if (ok) L.locOk++; if (has) L.locHas++; }
        }
      }
    }
    result.D_latency_approved_read = {
      label: 'on this Mac, through the local entry, not through Tailscale', readsPerToolPerPath: READS, calls: 'tools/call get_context and search, alternating order, resetRateLimits() before each pair (the per-hour limits are not what is measured)',
      ...Object.fromEntries(Object.entries(lat).map(([k, L]) => [k, { publicEntry: { p50_ms: +quantile(L.pub, 0.5).toFixed(2), p95_ms: +quantile(L.pub, 0.95).toFixed(2), ok200: L.pubOk, carriedPlantedLine: L.pubHas }, localMcp: { p50_ms: +quantile(L.loc, 0.5).toFixed(2), p95_ms: +quantile(L.loc, 0.95).toFixed(2), ok200: L.locOk, carriedPlantedLine: L.locHas } }])),
    };
    e.server.close();
  }

  result.loadAtEnd = loadNow(); result.finishedAt = new Date().toISOString();
  for (const sv of servers) try { sv.close(); } catch { /* */ }
  await fake.close?.();
  const text = JSON.stringify(result, null, 2);
  if (out) fs.writeFileSync(out, text); else console.log(text);
  fs.rmSync(root, { recursive: true, force: true });
  process.exit(0);
}
main().catch(e => { console.error(e); process.exit(1); });
