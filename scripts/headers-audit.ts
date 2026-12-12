// The security headers on every answer Shrugbit gives a browser or an app, checked one by one.
//
//./node_modules/.bin/tsx scripts/headers-audit.ts # a table, then a summary; exit 1 if a required check fails
//./node_modules/.bin/tsx scripts/headers-audit.ts --json out.json # every response with its headers and verdicts
//
// It starts Shrugbit the way a person does (`src/index.ts serve`) on free ports with a new vault in a temporary folder, takes
// the browser key the way the menu-bar app does (`src/index.ts open <port> --print`), adds a note and an app connection so
// the pages hold a person's data, then requests every page and API route named in src/server.ts (read from the source, so a
// new route is covered without editing this file), the answers to strangers (no key, wrong key, another Host, another site),
// 404 and 405, the app endpoint (/mcp) with and without a token, and every static page in site/. A second Shrugbit is started
// the way a rented server runs it (remote mode: SHRUGBIT_PUBLIC_URL and a setup code) for the setup, sign-in and sign-out
// cookies. Nothing is sent anywhere else: the model, demand board and shop addresses point at closed ports on this computer.
//
// The checks (required, unless the table says "gap", which is recommended):
// csp Content-Security-Policy present (required on pages and SVG; recommended on other answers with a body)
// scripts the policy lets no inline script run ('unsafe-inline' without a nonce or hash, or 'unsafe-eval', fails)
// frames frame-ancestors 'none' (required on pages and SVG)
// nosniff X-Content-Type-Options: nosniff on every answer with a body
// referrer Referrer-Policy: no-referrer (required on pages; recommended elsewhere)
// nostore Cache-Control: no-store on everything that holds the person's data
// cookies every Set-Cookie is HttpOnly and SameSite (and Secure in remote mode)
// banner no Server or X-Powered-By header naming the software or its version
// hsts Strict-Transport-Security on every answer in remote mode (a vault served over the internet)
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cookieOf, ownHostOf } from './own-host.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CHECKS = ['csp', 'scripts', 'frames', 'nosniff', 'referrer', 'nostore', 'cookies', 'banner', 'hsts'] as const;
export type Check = typeof CHECKS[number];
/** ok; FAIL: required and missing; gap: recommended and missing; '-': does not apply to this answer. */
export type Verdict = 'ok' | 'FAIL' | 'gap' | '-';
export interface Target { label: string; method: string; path: string; personal: boolean; remote?: boolean; note?: string }
export interface Answer { status: number; headers: http.IncomingHttpHeaders; body: Buffer }
export interface Row { target: Target; status: number; type: string; verdicts: Record<Check, { v: Verdict; why?: string }>; headers?: Record<string, string> }

const header = (h: http.IncomingHttpHeaders, name: string): string | undefined => {
  const v = h[name.toLowerCase()];
  return Array.isArray(v) ? v.join(', ') : v;
};

/** A policy's directives, by name (lower case), each a list of its values. */
export function directives(csp: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const part of csp.split(';')) {
    const [name, ...values] = part.trim().split(/\s+/);
    if (name && !out.has(name.toLowerCase())) out.set(name.toLowerCase(), values);
  }
  return out;
}

/** Whether a policy lets inline or evaluated script run. 'unsafe-inline' is ignored by browsers when a nonce or hash is present. */
export function scriptProblem(csp: string): string | null {
  const d = directives(csp);
  const src = d.get('script-src') ?? d.get('default-src');
  if (!src) return 'no script-src or default-src, so any script may run';
  if (src.includes("'unsafe-eval'")) return "script-src allows 'unsafe-eval'";
  const pinned = src.some(v => /^'(nonce|sha256|sha384|sha512)-/.test(v));
  if (src.includes("'unsafe-inline'") && !pinned) return "script-src allows 'unsafe-inline'";
  if (src.includes('*') || src.includes('data:') || src.includes('http:') || src.includes('https:')) return `script-src allows ${src.find(v => v === '*' || v === 'data:' || v === 'http:' || v === 'https:')}`;
  return null;
}

/** Every problem with one Set-Cookie line. */
export function cookieProblems(line: string, remote: boolean): string[] {
  const parts = line.split(';').map(s => s.trim().toLowerCase());
  const name = line.split('=')[0];
  const out: string[] = [];
  if (!parts.includes('httponly')) out.push(`${name} is not HttpOnly`);
  const ss = parts.find(p => p.startsWith('samesite='));
  if (!ss || !['samesite=lax', 'samesite=strict'].includes(ss)) out.push(`${name} has no SameSite=Lax or Strict`);
  if (remote && !parts.includes('secure')) out.push(`${name} is not Secure`);
  return out;
}

/** The verdict on one answer. */
export function evaluate(target: Target, a: Answer): Row {
  const type = (header(a.headers, 'content-type') ?? '').split(';')[0].trim() || (a.body.length ? 'unknown' : 'none');
  const renderable = type === 'text/html' || type === 'image/svg+xml';
  const hasBody = a.body.length > 0;
  const csp = header(a.headers, 'content-security-policy');
  const v = {} as Row['verdicts'];
  const need = (required: boolean, ok: boolean, why: string) => (ok ? { v: 'ok' as Verdict } : { v: (required ? 'FAIL' : 'gap') as Verdict, why });

  v.csp = renderable ? need(true, !!csp, 'no Content-Security-Policy') : hasBody ? need(false, !!csp, 'no Content-Security-Policy') : { v: '-' };
  if (csp) { const p = scriptProblem(csp); v.scripts = p ? { v: 'FAIL', why: p } : { v: 'ok' }; }
  else v.scripts = renderable ? { v: 'FAIL', why: 'no policy, so inline scripts would run' } : { v: '-' };
  const fa = csp ? directives(csp).get('frame-ancestors') : undefined;
  const framesOk = !!fa && fa.length === 1 && fa[0] === "'none'";
  v.frames = renderable ? need(true, framesOk, "no frame-ancestors 'none'") : hasBody ? need(false, framesOk, "no frame-ancestors 'none'") : { v: '-' };
  v.nosniff = hasBody ? need(true, (header(a.headers, 'x-content-type-options') ?? '').toLowerCase() === 'nosniff', 'no X-Content-Type-Options: nosniff') : { v: '-' };
  const refOk = (header(a.headers, 'referrer-policy') ?? '').toLowerCase() === 'no-referrer';
  v.referrer = renderable ? need(true, refOk, 'no Referrer-Policy: no-referrer') : (hasBody || (a.status >= 300 && a.status < 400)) ? need(false, refOk, 'no Referrer-Policy: no-referrer') : { v: '-' };
  const cc = (header(a.headers, 'cache-control') ?? '').toLowerCase();
  v.nostore = target.personal ? need(true, cc.split(',').map(s => s.trim()).includes('no-store'), `Cache-Control is "${cc || 'absent'}"`) : { v: '-' };
  const cookies = a.headers['set-cookie'] ?? [];
  const cp = cookies.flatMap(c => cookieProblems(c, !!target.remote));
  v.cookies = cookies.length === 0 ? { v: '-' } : cp.length ? { v: 'FAIL', why: cp.join('; ') } : { v: 'ok' };
  const banner = [header(a.headers, 'server'), header(a.headers, 'x-powered-by')].filter(Boolean);
  v.banner = banner.length ? { v: 'FAIL', why: `names its software: ${banner.join(', ')}` } : { v: 'ok' };
  const hsts = /max-age=(\d+)/i.exec(header(a.headers, 'strict-transport-security') ?? '');
  v.hsts = target.remote ? (hsts && Number(hsts[1]) >= 15_552_000 ? { v: 'ok' } : { v: 'FAIL', why: hsts ? `max-age ${hsts[1]} is under 180 days` : 'no Strict-Transport-Security' }) : { v: '-' };
  // The headers as received, for the report; a cookie's value (a key, a session) is never written down.
  const shown = Object.fromEntries(Object.entries(a.headers).map(([k, x]) => [k, k === 'set-cookie' ? (x as string[]).map(c => c.replace(/=[^;]*/, '=<value not recorded>')).join(' | ') : Array.isArray(x) ? x.join(', ') : String(x)]));
  return { target, status: a.status, type, verdicts: v, headers: shown };
}

/**
 * A static page in site/: its policy can only come from a meta tag, where browsers ignore frame-ancestors, and nosniff and
 * Referrer-Policy headers can only come from whoever hosts the file.
 */
export function staticPage(file: string, html: string): Row {
  const meta = /<meta\s+http-equiv=["']Content-Security-Policy["']\s+content="([^"]*)"/i.exec(html)?.[1];
  const referrer = /<meta\s+name=["']referrer["']\s+content=["']([^"']*)["']/i.exec(html)?.[1];
  const artifact = path.basename(file) === 'artifact.html';
  const v = {} as Row['verdicts'];
  if (artifact) {
    // By design (SECURITY.md control 79): the copy for an artifact viewer lives inside the viewer's own page and policy.
    for (const c of CHECKS) v[c] = { v: '-', why: 'copy for an artifact viewer: the viewer sets the policy' };
  } else {
    v.csp = meta ? { v: 'ok' } : { v: 'FAIL', why: 'no Content-Security-Policy meta tag' };
    v.scripts = meta ? (scriptProblem(meta) ? { v: 'FAIL', why: scriptProblem(meta)! } : { v: 'ok' }) : { v: 'FAIL', why: 'no policy, so any inline script runs' };
    v.frames = { v: 'gap', why: "frame-ancestors is ignored in a meta tag: the host must send it as a header" };
    v.nosniff = { v: 'gap', why: 'a header only the host can send' };
    v.referrer = referrer === 'no-referrer' ? { v: 'ok' } : { v: 'FAIL', why: 'no <meta name="referrer" content="no-referrer">' };
    v.nostore = { v: '-' };
    v.cookies = { v: '-' };
    v.banner = { v: '-', why: 'set by the host' };
    v.hsts = { v: '-', why: 'set by the host' };
  }
  return { target: { label: `static ${path.relative(ROOT, file)}`, method: 'FILE', path: path.relative(ROOT, file), personal: false }, status: 0, type: 'text/html', verdicts: v };
}

/**
 * Whether an HTML file is a build template (it still holds a __CSP__, __STYLE__ or __SCRIPT__ placeholder, filled by scripts/inline-page.ts).
 * A template is never served, so it is not audited; the page built from it, which is served, is.
 */
export const isTemplate = (html: string): boolean => /__CSP__|__STYLE__|__SCRIPT__/.test(html);

/** Every served HTML file under a folder, sorted: build templates are left out. */
export function servedHtmlFiles(dir: string): string[] {
  const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.html') ? [path.join(d, e.name)] : []));
  return walk(dir).filter(f => !isTemplate(fs.readFileSync(f, 'utf8'))).sort();
}

/** The SHA-256 of each inline script and style, as a policy would pin them. */
export function inlineHashes(html: string): { scripts: string[]; styles: string[] } {
  const h = (s: string) => `'sha256-${createHash('sha256').update(s, 'utf8').digest('base64')}'`;
  return {
    scripts: [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)].map(m => h(m[1])),
    styles: [...html.matchAll(/<style(?:\s[^>]*)?>([\s\S]*?)<\/style>/gi)].map(m => h(m[1])),
  };
}

/** Every route name in the server's source, by kind. */
export function routesFromSource(src: string): { api: string[]; pages: string[]; exact: string[]; prefixes: string[] } {
  const uniq = (xs: string[]) => [...new Set(xs)];
  const api = uniq([...src.matchAll(/case '(\/api\/[a-z0-9/-]+)'/g)].map(m => m[1]));
  const at = src.indexOf('switch (url.pathname)');
  const pages = at < 0 ? [] : uniq([...src.slice(at).matchAll(/case '(\/[^']*)'/g)].map(m => m[1])).filter(p => !p.startsWith('/api/'));
  const exact = uniq([
    ...[...src.matchAll(/url\.pathname === '([^']+)'/g)].map(m => m[1]),
    ...[...src.matchAll(/\[((?:'\/[^']+',?\s*)+)\]\.includes\(url\.pathname\)/g)].flatMap(m => [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1])),
    ...[...src.matchAll(/case '(\/(?!api\/)[^']*)'/g)].map(m => m[1]).filter(p => src.indexOf(`case '${p}'`) < at),
  ]);
  const prefixes = uniq([...src.matchAll(/url\.pathname\.startsWith\('([^']+)'\)/g)].map(m => m[1]));
  return { api, pages, exact, prefixes };
}

// ---- running Shrugbit ---------------------------------------------------------------------------------------------------

const FORBIDDEN = new Set([3456, 3457, 3470, 3471, 3472, 8771]);
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => (FORBIDDEN.has(p) || FORBIDDEN.has(p + 1) ? freePort().then(resolve, reject) : resolve(p))); });
  });
}
async function twoFreePorts(): Promise<[number, number]> {
  for (;;) {
    const a = await freePort();
    const b = await freePort();
    if (a !== b && !FORBIDDEN.has(b)) return [a, b];
  }
}

function request(port: number, method: string, p: string, headers: Record<string, string>, body?: Buffer | string): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: { ...(body !== undefined ? { 'Content-Length': String(Buffer.byteLength(body)) } : {}), ...headers }, timeout: 120_000 }, res => {
      const chunks: Buffer[] = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    r.on('timeout', () => r.destroy(new Error(`${method} ${p} took over 120 s`)));
    r.on('error', reject);
    if (body !== undefined) r.write(body);
    r.end();
  });
}

async function startShrugbit(env: NodeJS.ProcessEnv, port: number, mcpPort: number, log: string): Promise<ChildProcess> {
  const out = fs.openSync(log, 'a');
  const child = spawn(path.join(ROOT, 'node_modules', '.bin', 'tsx'), ['src/index.ts', 'serve', String(port), '--mcp-port', String(mcpPort)], { cwd: ROOT, env, stdio: ['ignore', out, out] });
  for (let i = 0; i < 120; i++) {
    await new Promise(r => setTimeout(r, 250));
    if (child.exitCode !== null) throw new Error(`Shrugbit stopped at start (see ${log})`);
    try { const a = await request(port, 'GET', '/', { Host: `localhost:${port}` }); if (a.status > 0) return child; } catch { /* not yet */ }
  }
  child.kill('SIGKILL');
  throw new Error(`Shrugbit did not answer within 30 s (see ${log})`);
}

async function stop(child: ChildProcess | null): Promise<void> {
  if (!child || child.exitCode !== null) return;
  child.kill('SIGTERM');
  for (let i = 0; i < 40 && child.exitCode === null; i++) await new Promise(r => setTimeout(r, 100));
  if (child.exitCode === null) child.kill('SIGKILL');
}

export async function runAudit(opts: { keep?: boolean } = {}): Promise<{ rows: Row[]; coverage: { named: number; requested: number; notRequested: Array<{ route: string; why: string }> }; hashes: Record<string, ReturnType<typeof inlineHashes>> }> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-headers-'));
  const rows: Row[] = [];
  const requested = new Set<string>();
  const children: ChildProcess[] = [];
  try {
    const closed = async () => `http://127.0.0.1:${await freePort()}`;
    const baseEnv = {
      PATH: process.env.PATH ?? '', HOME: path.join(tmp, 'home'), TMPDIR: path.join(tmp, 'tmp'), LANG: 'en_US.UTF-8',
      SHRUGBIT_WORKSPACES_FILE: path.join(tmp, 'workspaces.json'), SHRUGBIT_WORKSPACES_DIR: path.join(tmp, 'workspaces'),
      SHRUGBIT_PRACTICE_SHOPS: '0', SHRUGBIT_APP_CONFIGS: path.join(tmp, 'app-configs'), SHRUGBIT_SELFTEST_APP_CONFIGS: '{}', SHRUGBIT_SWEEP_MINUTES: '1440',
      SHRUGBIT_OLLAMA_URL: await closed(), SHRUGBIT_DEMAND_BOARD: await closed(), SHRUGBIT_SHOP_URL: await closed(),
    };
    for (const d of ['home', 'tmp', 'app-configs']) fs.mkdirSync(path.join(tmp, d), { recursive: true });
    const src = fs.readFileSync(path.join(ROOT, 'src', 'server.ts'), 'utf8');
    const routes = routesFromSource(src);

    // ---- On this computer --------------------------------------------------------------------------------------------
    const [port, mcpPort] = await twoFreePorts();
    const env = { ...baseEnv, SHRUGBIT_HOME: path.join(tmp, 'vault') };
    children.push(await startShrugbit(env, port, mcpPort, path.join(tmp, 'local.log')));
    const host = `localhost:${port}`;
    const origin = `http://${host}`;
    const link = execFileSync(path.join(ROOT, 'node_modules', '.bin', 'tsx'), ['src/index.ts', 'open', String(port), '--print'], { cwd: ROOT, env, encoding: 'utf8' }).trim().split('\n').pop()!;
    const u = new URL(link);
    const add = async (t: Target, headers: Record<string, string>, body?: Buffer | string) => {
      const a = await request(t.remote ? remotePort : port, t.method, t.path, headers, body);
      rows.push(evaluate(t, a));
      requested.add(t.path.split('?')[0]);
      return a;
    };
    let remotePort = 0;

    // Strangers first: no key, a wrong key, the key link itself, another Host, another site.
    await add({ label: 'a page, no key (the "not let in" page)', method: 'GET', path: '/', personal: false }, { Host: host, Accept: 'text/html' });
    await add({ label: 'an API call, no key', method: 'POST', path: '/api/me/add', personal: false }, { Host: host, Origin: origin, 'Content-Type': 'application/json' }, '{}');
    await add({ label: 'the key link with a wrong key', method: 'GET', path: '/open?k=' + 'f'.repeat(64), personal: false }, { Host: host });
    // The key's cookie is set on Shrugbit's own host only: the link on plain localhost sets no live cookie, and the
    // pages and calls below go to the own host, as the person's browser does.
    const own = ownHostOf(env.SHRUGBIT_HOME, port);
    const plain = await add({ label: 'the key link on plain localhost (moves the browser to the own host)', method: 'GET', path: u.pathname + u.search, personal: true, note: 'the page holds the link to the own host' }, { Host: host });
    if (cookieOf(plain.headers)) throw new Error('the key link on plain localhost set a live cookie');
    const opened = await add({ label: 'the key link (sets the browser key)', method: 'GET', path: u.pathname + u.search, personal: true, note: 'the cookie is the key to the vault' }, { Host: own });
    const cookie = cookieOf(opened.headers);
    if (!cookie) throw new Error('the key link set no cookie');
    await add({ label: 'another Host (DNS rebinding)', method: 'GET', path: '/', personal: false }, { Host: 'attacker.example:80', Cookie: cookie });
    await add({ label: 'another site embedding a page', method: 'GET', path: '/me', personal: false }, { Host: own, Cookie: cookie, 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'no-cors', 'Sec-Fetch-Dest': 'image' });

    const nav = { Host: own, Cookie: cookie, Accept: 'text/html', 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document' };
    const call = { Host: own, Cookie: cookie, Origin: `http://${own}`, 'Content-Type': 'application/json' };
    // Something of the person's in the vault, and an app connection, so the pages and calls hold real data.
    const note = await add({ label: 'POST /api/me/add (a note)', method: 'POST', path: '/api/me/add', personal: true }, call, JSON.stringify({ kind: 'note', text: 'Header audit marker: the spare key is with Dana.', share: 'personal' }));
    if (note.status !== 200) throw new Error(`could not add a note: ${note.status} ${note.body.toString()}`);
    const grant = await add({ label: 'POST /api/grants/create (an app connection; the answer holds its token)', method: 'POST', path: '/api/grants/create', personal: true }, call, JSON.stringify({ vendor: 'Header audit app', kinds: ['note'], shares: ['personal'], allowSlice: true }));
    const g = JSON.parse(grant.body.toString()) as { grant: { id: string }; token: string };

    // Every page.
    for (const p of routes.pages) await add({ label: `GET ${p}`, method: 'GET', path: p, personal: !['/connect', '/connect/shrugbit.mcpb', '/start'].includes(p) }, nav);
    const me = (await request(port, 'GET', '/me', nav)).body.toString();
    const ref = /href="\/note\/([^"#?]+)"/.exec(me)?.[1];
    if (ref) await add({ label: 'GET /note/<a note>', method: 'GET', path: `/note/${ref}`, personal: true }, nav);
    await add({ label: 'GET /slice/<an app\'s slice>', method: 'GET', path: `/slice/${encodeURIComponent(g.grant.id)}`, personal: true }, nav);
    await add({ label: 'GET /export.md as a download', method: 'GET', path: '/export.md?preset=shareable', personal: true }, { ...nav, Accept: '*/*', 'Sec-Fetch-Dest': 'empty', 'Sec-Fetch-Mode': 'cors' });
    await add({ label: 'a page that does not exist', method: 'GET', path: '/no-such-page', personal: false }, nav);
    await add({ label: 'an API path that does not exist', method: 'GET', path: '/api/no-such-call', personal: false }, call);
    await add({ label: 'a method the server does not take', method: 'PUT', path: '/me', personal: false }, call, '{}');

    // The app endpoint: refused and accepted answers (before the sweep below pauses every app with /api/panic).
    const mcpAdd = async (t: Target, headers: Record<string, string>, body?: string) => { const a = await request(mcpPort, t.method, t.path, headers, body); rows.push(evaluate(t, a)); return a; };
    const mh = { Host: `127.0.0.1:${mcpPort}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
    const init = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'headers-audit', version: '1' } } });
    await mcpAdd({ label: 'MCP: GET /mcp', method: 'GET', path: '/mcp', personal: false }, mh);
    await mcpAdd({ label: 'MCP: no token', method: 'POST', path: '/mcp', personal: false }, mh, init);
    await mcpAdd({ label: 'MCP: a browser Origin', method: 'POST', path: '/mcp', personal: false }, { ...mh, Origin: 'https://attacker.example', Authorization: `Bearer ${g.token}` }, init);
    await mcpAdd({ label: 'MCP: initialize with the token', method: 'POST', path: '/mcp', personal: true }, { ...mh, Authorization: `Bearer ${g.token}` }, init);
    await mcpAdd({ label: 'MCP: tools/list with the token', method: 'POST', path: '/mcp', personal: true }, { ...mh, Authorization: `Bearer ${g.token}`, 'Mcp-Protocol-Version': '2025-06-18' }, JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }));
    await mcpAdd({ label: 'MCP: another path', method: 'GET', path: '/other', personal: false }, mh);

    // Every API route, each with an empty request (the answer's headers come from the same place, accepted or refused).
    const LAST = ['/api/vault/lock', '/api/panic', '/api/panic/resume'];
    const notRequested: Array<{ route: string; why: string }> = [];
    const apis = [...routes.api.filter(r => !LAST.includes(r)), ...LAST.filter(r => routes.api.includes(r))];
    for (const r of apis) {
      if (r === '/api/practice/open') {
        // A real call starts a second Shrugbit; the refusal of a call from another site goes through the same answer helper.
        await add({ label: `POST ${r} (refused: no Origin)`, method: 'POST', path: r, personal: false, note: 'not run for real: it starts another Shrugbit' }, { Host: own, Cookie: cookie, 'Content-Type': 'application/json' }, '{}');
        continue;
      }
      if (r === '/api/import/preview') {
        await add({ label: `POST ${r} (a file as raw bytes)`, method: 'POST', path: r, personal: true }, { ...call, 'Content-Type': 'application/octet-stream', 'X-File-Name': 'notes.txt' }, 'My dentist is Dr. Rowe on Tuesday.');
      }
      if (r === '/api/grants/create' || r === '/api/me/add') continue;
      await add({ label: `POST ${r}`, method: 'POST', path: r, personal: true }, call, '{}');
    }
    for (const p of routes.exact.filter(x => x === '/correct')) await add({ label: `POST ${p}`, method: 'POST', path: p, personal: true }, call, '{}');
    await add({ label: 'POST /api/selftest (the seven checks)', method: 'POST', path: '/api/selftest', personal: true }, call, '{}');

    // ---- On a rented server (remote mode, first run: the setup page, then sign-in and sign-out) ------------------------
    const [rport, rmcp] = await twoFreePorts();
    remotePort = rport;
    const code = 'AUDT' + randomBytes(6).toString('hex').toUpperCase();
    const pub = 'vault.example.test';
    const renv = { ...baseEnv, SHRUGBIT_HOME: path.join(tmp, 'remote-vault'), SHRUGBIT_PUBLIC_URL: `https://${pub}`, SHRUGBIT_SETUP_CODE_SHA256: createHash('sha256').update(code).digest('hex') };
    children.push(await startShrugbit(renv, rport, rmcp, path.join(tmp, 'remote.log')));
    const rh = { Host: pub, 'X-Forwarded-Proto': 'https', Accept: 'text/html' };
    const rcall = { Host: pub, 'X-Forwarded-Proto': 'https', Origin: `https://${pub}`, 'Content-Type': 'application/json' };
    const pass = `lantern ${randomBytes(4).toString('hex')} orbit mosaic tundra fable`;
    await add({ label: 'remote: the setup page over plain HTTP', method: 'GET', path: '/', personal: false, remote: true }, { Host: pub, Accept: 'text/html' });
    await add({ label: 'remote: GET /setup', method: 'GET', path: '/setup', personal: false, remote: true }, rh);
    const setup = await add({ label: 'remote: POST /setup (sets the session and device cookies)', method: 'POST', path: '/setup', personal: true, remote: true }, rcall, JSON.stringify({ code, passphrase: pass, again: pass, accepted: true }));
    if (setup.status !== 200) throw new Error(`remote setup refused: ${setup.status} ${setup.body.toString()}`);
    const session = (setup.headers['set-cookie'] ?? []).map(c => c.split(';')[0]).find(c => c.startsWith('shrugbit_session='))!;
    await add({ label: 'remote: GET / signed in', method: 'GET', path: '/', personal: true, remote: true }, { ...rh, Cookie: session });
    await add({ label: 'remote: GET /connect signed in', method: 'GET', path: '/connect', personal: true, remote: true }, { ...rh, Cookie: session });
    await add({ label: 'remote: OAuth metadata', method: 'GET', path: '/.well-known/oauth-authorization-server', personal: false, remote: true }, { Host: pub, 'X-Forwarded-Proto': 'https' });
    await add({ label: 'remote: OAuth resource metadata', method: 'GET', path: '/.well-known/oauth-protected-resource', personal: false, remote: true }, { Host: pub, 'X-Forwarded-Proto': 'https' });
    await add({ label: 'remote: OAuth resource metadata for /mcp', method: 'GET', path: '/.well-known/oauth-protected-resource/mcp', personal: false, remote: true }, { Host: pub, 'X-Forwarded-Proto': 'https' });
    await add({ label: 'remote: POST /oauth/register (empty)', method: 'POST', path: '/oauth/register', personal: false, remote: true }, { Host: pub, 'X-Forwarded-Proto': 'https', 'Content-Type': 'application/json' }, '{}');
    await add({ label: 'remote: POST /oauth/token (empty)', method: 'POST', path: '/oauth/token', personal: false, remote: true }, { Host: pub, 'X-Forwarded-Proto': 'https', 'Content-Type': 'application/x-www-form-urlencoded' }, '');
    await add({ label: 'remote: POST /oauth/revoke (empty)', method: 'POST', path: '/oauth/revoke', personal: false, remote: true }, { Host: pub, 'X-Forwarded-Proto': 'https', 'Content-Type': 'application/x-www-form-urlencoded' }, '');
    await add({ label: 'remote: GET /oauth/authorize (a malformed request)', method: 'GET', path: '/oauth/authorize?response_type=code', personal: true, remote: true }, { ...rh, Cookie: session });
    await add({ label: 'remote: POST /oauth/authorize/decide (empty)', method: 'POST', path: '/oauth/authorize/decide', personal: true, remote: true }, { ...rcall, Cookie: session }, '{}');
    await add({ label: 'remote: POST /logout (clears the session cookie)', method: 'POST', path: '/logout', personal: true, remote: true }, { ...rcall, Cookie: session }, '{}');
    await add({ label: 'remote: a page, signed out', method: 'GET', path: '/me', personal: false, remote: true }, rh);
    await add({ label: 'remote: GET /login', method: 'GET', path: '/login', personal: false, remote: true }, rh);
    await add({ label: 'remote: another Host (DNS rebinding)', method: 'GET', path: '/login', personal: false, remote: true }, { Host: 'attacker.example', 'X-Forwarded-Proto': 'https' });
    await add({ label: 'remote: another site embedding a page', method: 'GET', path: '/login', personal: false, remote: true }, { ...rh, 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'no-cors', 'Sec-Fetch-Dest': 'image' });
    await add({ label: 'remote: POST /login (a wrong passphrase)', method: 'POST', path: '/login', personal: false, remote: true }, rcall, JSON.stringify({ secret: 'not the passphrase at all' }));
    await add({ label: 'remote: POST /login (sets the session and device cookies)', method: 'POST', path: '/login', personal: true, remote: true }, rcall, JSON.stringify({ secret: pass }));

    // The remote app endpoint (behind the same proxy in a real deployment).
    for (const [label, method, body] of [['remote MCP: GET /mcp', 'GET', undefined], ['remote MCP: no token', 'POST', init]] as const) {
      const a = await request(rmcp, method, '/mcp', { Host: `127.0.0.1:${rmcp}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body);
      rows.push(evaluate({ label, method, path: '/mcp', personal: false, remote: true }, a));
    }

    // ---- Static pages in site/ ---------------------------------------------------------------------------------------
    const hashes: Record<string, ReturnType<typeof inlineHashes>> = {};
    for (const f of servedHtmlFiles(path.join(ROOT, 'site'))) {
      const html = fs.readFileSync(f, 'utf8');
      rows.push(staticPage(f, html));
      hashes[path.relative(ROOT, f)] = inlineHashes(html);
    }

    // Which route names from the source were requested.
    const all = [...routes.api, ...routes.pages, ...routes.exact, ...routes.prefixes.filter(p => p !== '/api/' && p !== '/.well-known/')];
    for (const r of new Set(all)) {
      const hit = requested.has(r) || [...requested].some(x => x.startsWith(r) && r.endsWith('/'));
      if (!hit && !notRequested.some(n => n.route === r)) notRequested.push({ route: r, why: 'not requested' });
    }
    const named = new Set(all).size;
    return { rows, coverage: { named, requested: named - notRequested.length, notRequested }, hashes };
  } finally {
    for (const c of children) await stop(c);
    if (opts.keep) console.error(`Kept: ${tmp}`); else fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function printTable(rows: Row[]): void {
  const cell = (r: Row, c: Check) => r.verdicts[c].v;
  const head = ['answer', 'status', 'type', ...CHECKS];
  const lines = rows.map(r => [`${r.target.label}`, r.status ? String(r.status) : 'file', r.type, ...CHECKS.map(c => cell(r, c))]);
  const width = head.map((h, i) => Math.max(h.length, ...lines.map(l => l[i].length)));
  const fmt = (l: string[]) => l.map((x, i) => x.padEnd(width[i])).join('  ');
  console.log(fmt(head));
  console.log(width.map(w => '-'.repeat(w)).join('  '));
  for (const l of lines) console.log(fmt(l));
}

async function main(argv: string[]): Promise<void> {
  const jsonOut = argv.includes('--json') ? argv[argv.indexOf('--json') + 1] : null;
  const { rows, coverage, hashes } = await runAudit({ keep: argv.includes('--keep') });
  printTable(rows);
  console.log('');
  for (const c of CHECKS) {
    const fails = rows.filter(r => r.verdicts[c].v === 'FAIL');
    const gaps = rows.filter(r => r.verdicts[c].v === 'gap');
    const ok = rows.filter(r => r.verdicts[c].v === 'ok').length;
    const applies = rows.filter(r => r.verdicts[c].v !== '-').length;
    console.log(`${c.padEnd(8)}  ${ok} of ${applies} where it applies${fails.length ? `; FAIL on ${fails.length}` : ''}${gaps.length ? `; gap on ${gaps.length}` : ''}`);
    for (const r of [...fails, ...gaps]) console.log(`            ${r.verdicts[c].v.padEnd(4)} ${r.target.label} (${r.status || 'file'}): ${r.verdicts[c].why}`);
  }
  console.log('');
  console.log(`Routes named in src/server.ts: ${coverage.requested} of ${coverage.named} requested${coverage.notRequested.length ? `; not requested: ${coverage.notRequested.map(n => `${n.route} (${n.why})`).join(', ')}` : ''}.`);
  for (const [f, h] of Object.entries(hashes)) if (!/artifact\.html$/.test(f)) console.log(`${f}: script ${h.scripts.join(' ') || 'none'}; style ${h.styles.join(' ') || 'none'}`);
  if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify({ rows: rows.map(r => ({ ...r, target: r.target })), coverage, hashes }, null, 2));
  process.exit(rows.some(r => CHECKS.some(c => r.verdicts[c].v === 'FAIL')) ? 1 : 0);
}

// Run as a program, not imported by a test; compared by real path, since a link in the path (macOS's /var) changes the spelling.
const isMain = () => { try { return !!process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) {
  main(process.argv.slice(2)).catch(e => { console.error(`CANNOT CHECK: ${(e as Error).message}`); process.exit(2); });
}
