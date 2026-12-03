// Phone mode (src/phone/controller.ts) against a stand-in `tailscale` program placed first on the search path: no real
// Tailscale command ever runs here. The stand-in records every call with its exact arguments and plays Tailscale's answers
// (signed in or not, the daemon down, Funnel not allowed, port 443 taken, a command that hangs), and a stand-in for Funnel
// forwards the self-test to the public entry only while the stand-in says the address is open. Graded on what the person
// sees: "Ready" only after a check through the public address, a plain reason for every failure, the address closed by
// Stop, by a lock (here or from another Shrugbit process), by Lock everything and by Shrugbit being killed; keep-awake only on
// request; and nothing listening anywhere but 127.0.0.1.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { addItem } from '../src/context/vault.js';
import { SUBS } from '../src/context/silo.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { encryptVault, lock, unlockForChanges, vaultStatus } from '../src/secure/vault-fs.js';
import { s256 } from '../src/connect/oauth.js';
import { resetRateLimits } from '../src/connect/mcp.js';
import { createUiServer } from '../src/server.js';
import { readLocalKey, localCookieName } from '../src/secure/local-key.js';
import { PhoneMode, cleanupStaleFunnel, markerFile, type PhoneOptions, type Prober, type PhoneView } from '../src/phone/controller.js';
import { endFile } from '../src/phone/end-time.js';
import { findTailscale } from '../src/phone/tailscale.js';
import { parseLsof } from '../src/selftest.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-phone-'));
const standin = path.join(tmp, 'standin');
const empty = path.join(tmp, 'empty-bin');
const TS = path.join(standin, 'tailscale');
const CAF = path.join(standin, 'caffeinate');
const PASS = 'copper lantern orbit meadow sixty';
const NAME = 'shrugbit-k3f9q2.tail1234.ts.net';
const PUBLIC = `https://${NAME}`;
const CB = 'https://claude.ai/api/mcp/auth_callback';
const FACT = 'Planted phone fact: the boat is moored at pier nine.';
const WORKTREE = path.join(__dirname, '..');

/**
 * The stand-in for Tailscale's command-line program, written for this run. It keeps its state in files beside itself:
 * calls.jsonl (every call, its exact arguments, and when a foreground command ended), scenario.json (what Tailscale should
 * answer), serve.json (what it shares right now). Its phrases are the real program's (Tailscale 1.104.2).
 */
const STANDIN_TS = `#!${process.execPath}
'use strict';
const fs = require('fs'), path = require('path');
const dir = __dirname;
const a = process.argv.slice(2);
const log = (o) => fs.appendFileSync(path.join(dir, 'calls.jsonl'), JSON.stringify(Object.assign({ argv: a, pid: process.pid, at: Date.now() }, o)) + '\\n');
let s = {}; try { s = JSON.parse(fs.readFileSync(path.join(dir, 'scenario.json'), 'utf8')); } catch (e) {}
const name = s.name || '${NAME}';
const statePath = path.join(dir, 'serve.json');
const readState = () => { try { return JSON.parse(fs.readFileSync(statePath, 'utf8')); } catch (e) { return {}; } };
// Written whole and moved into place: a plain writeFileSync empties the file first, and a reader (the test's own shares(), or another
// call of this program) that looked in that instant saw an empty file, read it as "nothing shared", and got a false answer.
const writeState = (x) => { const t = statePath + '.' + process.pid + '.tmp'; fs.writeFileSync(t, JSON.stringify(x)); fs.renameSync(t, statePath); };
const web = (port, funnel) => ({ TCP: { '443': { HTTPS: true } }, Web: { [name + ':443']: { Handlers: { '/': { Proxy: 'http://127.0.0.1:' + port } } } }, AllowFunnel: { [name + ':443']: funnel } });
log({});
if (a.length === 2 && a[0] === 'status' && a[1] === '--json') {
  if (s.status === 'daemon-down') { process.stderr.write('failed to connect to local Tailscale service; is Tailscale running?\\n'); process.exit(1); }
  const state = { 'needs-login': 'NeedsLogin', stopped: 'Stopped', 'machine-auth': 'NeedsMachineAuth', starting: 'Starting' }[s.status] || 'Running';
  process.stdout.write(JSON.stringify({ Version: '1.104.2-standin', BackendState: state, AuthURL: state === 'NeedsLogin' ? 'https://login.tailscale.com/a/standin42' : '', Self: { HostName: name.split('.')[0], DNSName: s.noName ? '' : name + '.', Online: true, TailscaleIPs: ['100.64.0.7'] }, CertDomains: [name], CurrentTailnet: { Name: 'standin', MagicDNSSuffix: name.split('.').slice(1).join('.'), MagicDNSEnabled: true } }, null, 2));
  process.exit(0);
}
if (a.length === 3 && a[0] === 'funnel' && a[1] === 'status' && a[2] === '--json') {
  if (s.funnelStatus === 'fail') { process.stderr.write('getting serve config: boom\\n'); process.exit(1); }
  const st = readState();
  let cfg = {};
  if (s.busy) cfg = web(s.busy, true);
  if (st.bgPort) cfg = web(st.bgPort, true);
  if (st.port) cfg.Foreground = { 'standin-session': web(st.port, !s.tailnetOnly) };
  process.stdout.write(Object.keys(cfg).length ? JSON.stringify(cfg, null, 2) : '{}');
  process.exit(0);
}
if (a.length === 3 && a[0] === 'funnel' && a[1] === '--https=443' && a[2] === 'off') {
  const st = readState(); delete st.bgPort; if (s.offClearsForeground !== false) { delete st.port; delete st.fgPid; } writeState(st);  // the real 'funnel --https=443 off' clears the serve on 443; a scenario may say it failed (offClearsForeground: false)
  process.exit(0);
}
if (a.length === 2 && a[0] === 'funnel' && /^[0-9]+$/.test(a[1])) {
  if (s.funnel === 'no-funnel-attr') { process.stderr.write('Funnel not available; "funnel" node attribute not set. See https://tailscale.com/s/no-funnel.\\n'); process.exit(1); }
  if (s.funnel === 'https-off') { process.stderr.write('Funnel not available; HTTPS must be enabled. See https://tailscale.com/s/https.\\n'); process.exit(1); }
  if (s.funnel === 'access-denied') { process.stderr.write("Access denied: serve config denied\\n\\nUse 'sudo tailscale funnel " + a[1] + "'.\\nTo not require root, use 'sudo tailscale set --operator=$USER' once.\\n"); process.exit(1); }
  const end = (sig) => { log({ ending: sig }); const st = readState(); if (st.fgPid === process.pid && !s.stickyAfterEnd) { delete st.port; delete st.fgPid; } writeState(st); log({ ended: sig }); process.exit(0); };
  for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(sig, () => (s.funnel === 'ignore-term' && sig === 'SIGTERM' ? log({ ignored: sig }) : end(sig)));
  if (s.funnel === 'hang') { setInterval(() => {}, 1 << 30); return; }
  writeState(Object.assign(readState(), { port: Number(a[1]), fgPid: process.pid }));
  process.stdout.write((s.tailnetOnly ? 'Available within your tailnet:' : 'Available on the internet:') + '\\n\\nhttps://' + name + '/\\n|-- proxy http://127.0.0.1:' + a[1] + '\\n\\nPress Ctrl+C to exit.\\n');
  // A command that keeps printing dies when the program reading its output is gone (a broken pipe), leaving its address up.
  // Held without running any signal handler until the test says the reader is gone, so the order is the same on every run: the
  // write fails first, and the polite stop the helper sent is never answered.
  if (s.funnel === 'dies-on-output') { const flag = path.join(dir, 'reader-gone'); const nap = new Int32Array(new SharedArrayBuffer(4)); while (!fs.existsSync(flag)) Atomics.wait(nap, 0, 0, 20); try { for (;;) fs.writeSync(1, '.'); } catch (e) { log({ died: 'broken pipe' }); process.exit(1); } }
  setInterval(() => {}, 1 << 30);
  return;
}
process.stderr.write('stand-in: unexpected arguments ' + JSON.stringify(a) + '\\n');
process.exit(2);
`;

/** The stand-in for macOS's caffeinate: records its arguments, and ends like the real one (killed, or when the -w process ends). */
const STANDIN_CAF = `#!${process.execPath}
'use strict';
const fs = require('fs'), path = require('path');
const a = process.argv.slice(2);
const log = (o) => fs.appendFileSync(path.join(__dirname, 'caffeinate.jsonl'), JSON.stringify(Object.assign({ argv: a, pid: process.pid }, o)) + '\\n');
log({});
const end = (why) => { log({ ended: why }); process.exit(0); };
for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(sig, () => end(sig));
const w = a.indexOf('-w'); const pid = w >= 0 ? Number(a[w + 1]) : 0;
setInterval(() => { if (pid) { try { process.kill(pid, 0); } catch (e) { end('watched process ended'); } } }, 200);
`;

type Call = { argv: string[]; pid: number; at: number; ended?: string };
const calls = (): Call[] => { try { return fs.readFileSync(path.join(standin, 'calls.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)).filter((c: Record<string, unknown>) => !('ending' in c) && !('ignored' in c)); } catch { return []; } };
/** The stand-in's own notes that it was asked to stop, or ignored a stop: what a miss of the kill -9 test needs to explain itself. */
const stops = (): string[] => { try { return fs.readFileSync(path.join(standin, 'calls.jsonl'), 'utf8').trim().split('\n').filter(l => /"(ending|ignored)"/.test(l)); } catch { return []; } };
const argvs = () => calls().filter(c => !c.ended).map(c => c.argv);
const ended = () => calls().filter(c => c.ended);
const cafCalls = () => { try { return fs.readFileSync(path.join(standin, 'caffeinate.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l) as { argv: string[]; pid: number; ended?: string }); } catch { return []; } };
const shares = (): { port?: number } => { try { return JSON.parse(fs.readFileSync(path.join(standin, 'serve.json'), 'utf8')); } catch { return {}; } };
function scenario(s: Record<string, unknown> = {}): void {
  fs.writeFileSync(path.join(standin, 'scenario.json'), JSON.stringify(s));
  // 'reader-gone' too (2026-11-26, gate round 72): a failed attempt of the broken-pipe test below left it behind, so its retries started a
  // command that never waited for the reader, and failed on that leftover rather than on the code.
  for (const f of ['calls.jsonl', 'serve.json', 'caffeinate.jsonl', 'reader-gone']) fs.rmSync(path.join(standin, f), { force: true });
}
async function until(cond: () => boolean, ms = 8000, what = 'condition'): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) { if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await new Promise(r => setTimeout(r, 50)); }
}

/** One plain GET or POST to 127.0.0.1. */
function request(port: number, method: string, p: string, o: { host?: string; headers?: Record<string, string>; body?: unknown; form?: Record<string, string> } = {}): Promise<{ status: number; headers: http.IncomingHttpHeaders; text: string }> {
  return new Promise((resolve, reject) => {
    let body: string | undefined;
    const headers: Record<string, string> = { Host: o.host ?? `127.0.0.1:${port}`, ...(o.headers ?? {}) };
    if (o.form) { body = new URLSearchParams(o.form).toString(); headers['Content-Type'] = 'application/x-www-form-urlencoded'; }
    else if (o.body !== undefined) { body = JSON.stringify(o.body); headers['Content-Type'] = 'application/json'; }
    if (body !== undefined) headers['Content-Length'] = String(Buffer.byteLength(body));
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers }, res => {
      let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text: t }));
    });
    r.on('error', reject);
    if (body !== undefined) r.write(body);
    r.end();
  });
}

/**
 * The stand-in for Funnel's journey from the internet back to this Mac: it reaches the public entry only while the stand-in
 * tailscale says the address is open, and only at the port it shares; otherwise the address does not answer.
 */
let route: 'funnel' | 'leaky' | 'down' | 'strip-probe' | 'throw' | 'throw-late' = 'funnel';
/** What the stand-in public address throws in the 'throw' routes: the shapes Node's fetch really produces. */
let thrown: () => Error = () => new Error('no answer');
let uiPort = 0;
const funnelProbe: Prober = async (url, headers) => {
  const u = new URL(url);
  if (route === 'down') throw new Error('getaddrinfo ENOTFOUND (the address does not answer)');
  if (route === 'throw') throw thrown();
  if (route === 'throw-late' && !u.pathname.startsWith('/.well-known/')) throw thrown();
  const target = shares().port;
  if (!target || u.host !== NAME) throw new Error('connect ECONNREFUSED (nothing at the public address)');
  // A Funnel set up wrongly: the documents reach Shrugbit's phone door, every other path the app itself.
  const toApp = route === 'leaky' && !u.pathname.startsWith('/.well-known/');
  const r = await request(toApp ? uiPort : target, 'GET', u.pathname + u.search, { host: toApp ? `127.0.0.1:${uiPort}` : NAME, headers: { 'X-Forwarded-For': '198.51.100.4', 'X-Forwarded-Proto': 'https', ...headers } });
  const echo = route === 'strip-probe' ? null : (r.headers['x-shrugbit-probe'] as string | undefined) ?? null;
  return { status: r.status, header: n => (n.toLowerCase() === 'x-shrugbit-probe' ? echo : (r.headers[n.toLowerCase()] as string | undefined) ?? null), text: r.text };
};

const root = path.join(tmp, 'vault');
let phone: PhoneMode;
let ui: http.Server;
let cookie = '';
// The two clocks the end time reads, moved by the tests: `skew.wall` is the date on the Mac, `skew.mono` the counter that only runs forward.
const skew = { wall: 0, mono: 0 };
const monoNow = () => Number(process.hrtime.bigint() / 1_000_000n);
const base = (): PhoneOptions => ({ env: { PATH: standin, HOME: process.env.HOME }, locations: [], caffeinate: CAF, probe: funnelProbe, hostname: 'Test-Mac.local', username: 'tester', funnelWaitMs: 4000, selftestWaitMs: 1500, retryMs: 100, lockPollMs: 150, endRetryMs: 150, now: () => Date.now() + skew.wall, mono: () => monoNow() + skew.mono });

/** The page's own call, with the browser key and the page's Origin. */
async function api(route: string, body: Record<string, unknown> = {}): Promise<{ status: number; json: any }> {
  const r = await request(uiPort, 'POST', route, { headers: { Origin: `http://127.0.0.1:${uiPort}`, Cookie: cookie }, body });
  let json: any = {};
  try { json = JSON.parse(r.text); } catch { json = {}; }
  return { status: r.status, json };
}
async function startPhone(passphrase: string | undefined = PASS): Promise<PhoneView> {
  const r = await api('/api/phone/start', passphrase === undefined ? {} : { passphrase });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  // Ready is never shown before every check passed: watch every state on the way.
  const seen = new Set<string>();
  const watch = setInterval(() => { seen.add(phone.status().state); }, 5);
  await phone.job;
  clearInterval(watch);
  const v = phone.status();
  if (v.state !== 'ready') expect(seen.has('ready'), 'showed Ready on the way to failing').toBe(false);
  return v;
}

beforeAll(async () => {
  fs.mkdirSync(standin, { recursive: true });
  fs.mkdirSync(empty, { recursive: true });
  fs.writeFileSync(TS, STANDIN_TS, { mode: 0o755 });
  fs.writeFileSync(CAF, STANDIN_CAF, { mode: 0o755 });
  scenario();
  resetRateLimits();
  addItem({ kind: 'note', text: FACT, share: 'personal' }, root);
  for (const a of analyzeVault(root)) for (const s of a.spans) if (s.text === FACT) recordUser(root, a.file.id, s.key, { silo: 'interests', sub: SUBS.interests[0] });
  encryptVault(root, { keychain: false, passphrase: PASS });
  phone = new PhoneMode(root, base());
  uiPort = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
  ui = createUiServer({ port: uiPort, mcpPort: uiPort + 1, root, localAuth: true, phone });
  await new Promise<void>(r => ui.listen(uiPort, '127.0.0.1', () => r()));
  cookie = `${localCookieName(uiPort)}=${readLocalKey(root)}`;
}, 120_000);
afterAll(async () => {
  await phone?.stop('test over');
  ui?.close();
});
beforeEach(async () => {
  route = 'funnel';
  skew.wall = 0; skew.mono = 0;
  if (phone.status().state !== 'off') await phone.stop('next test');
  if (!vaultStatus(root).unlocked) unlockForChanges(root, PASS);
  scenario();
});

describe('finding Tailscale', () => {
  it('the stand-in, first on the search path; nothing when it is not there (and the real program is never looked for here)', () => {
    expect(findTailscale({ PATH: `${standin}${path.delimiter}${empty}` }, [])).toBe(TS);
    expect(findTailscale({ PATH: empty }, [])).toBeNull();
    expect(findTailscale({ PATH: empty, SHRUGBIT_TAILSCALE: TS }, [])).toBe(TS);
    expect(findTailscale({ PATH: standin, SHRUGBIT_TAILSCALE: 'relative/tailscale' }, [])).toBeNull();
  });
});

describe('turning it on', () => {
  it('Ready only after the check through the public address, with exactly these Tailscale commands', async () => {
    const v = await startPhone();
    expect(v.state).toBe('ready');
    expect(v.connector).toBe(`${PUBLIC}/mcp`);
    expect(v.steps.every(s => s.ok === true)).toBe(true);
    expect(argvs()).toEqual([['status', '--json'], ['funnel', 'status', '--json'], ['funnel', String(v.port)], ['funnel', 'status', '--json']]);
    // The command Tailscale runs in the foreground is Shrugbit's own child (through its helper), and it shares only this port.
    expect(shares().port).toBe(v.port);
    expect(JSON.parse(fs.readFileSync(markerFile(root), 'utf8'))).toMatchObject({ pid: process.pid, port: v.port, url: PUBLIC });
    // The Phone page shows the address with its copy button and the new buttons.
    const page = await request(uiPort, 'GET', '/phone', { headers: { Cookie: cookie } });
    expect(page.status).toBe(200);
    for (const s of [`${PUBLIC}/mcp`, 'data-action="copy"', 'data-action="allow"', 'Allow a new connection', 'data-action="stop"', 'id="awake"', '>Ready<']) expect(page.text, s).toContain(s);
  });

  it('the person\'s phone connects through the public address after "Allow a new connection", once', async () => {
    const v = await startPhone();
    expect(v.state).toBe('ready');
    const pub = v.port!;
    const at = (method: string, p: string, o: Parameters<typeof request>[3] = {}) => request(pub, method, p, { ...o, host: NAME });
    expect((await at('POST', '/oauth/register', { body: { client_name: 'Claude', redirect_uris: [CB] } })).status).toBe(403);
    expect((await api('/api/phone/allow')).json.window.open).toBe(true);
    const reg = await at('POST', '/oauth/register', { body: { client_name: 'Claude', redirect_uris: [CB] } });
    expect(reg.status).toBe(201);
    const clientId = JSON.parse(reg.text).client_id;
    const verifier = randomBytes(32).toString('base64url');
    const q = { response_type: 'code', client_id: clientId, redirect_uri: CB, code_challenge: s256(verifier), code_challenge_method: 'S256', state: 's1', resource: `${PUBLIC}/mcp` };
    expect((await at('GET', `/oauth/authorize?${new URLSearchParams(q)}`)).status).toBe(200);
    const d = await at('POST', '/oauth/authorize/decide', { headers: { Origin: PUBLIC }, body: { ...q, allow: true, pair: phone.status().window.code ?? '', preset: 'assistant', secret: PASS } });
    expect(d.status).toBe(200);
    expect(phone.status().window).toMatchObject({ open: false, closedBecause: 'used' });
    const code = new URL(JSON.parse(d.text).redirect).searchParams.get('code')!;
    const t = await at('POST', '/oauth/token', { form: { grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: CB, code_verifier: verifier, resource: `${PUBLIC}/mcp` } });
    expect(t.status).toBe(200);
    const token = JSON.parse(t.text).access_token;
    const ctx = await at('POST', '/mcp', { headers: { Authorization: `Bearer ${token}` }, body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_context', arguments: {} } } });
    expect(ctx.status).toBe(200);
    expect(ctx.text).toContain('moored at pier nine');
    // Once one app connected, the next one needs another press.
    expect((await at('GET', `/oauth/authorize?${new URLSearchParams({ ...q, code_challenge: s256(randomBytes(32).toString('base64url')) })}`)).status).toBe(403);
    // The person's log says what happened, in words.
    const ledger = await request(uiPort, 'GET', '/ledger', { headers: { Cookie: cookie } });
    expect(ledger.status).toBe(200);
  });

  it('turning phone access on shares the guess limits: 10 wrong passphrases pause it, the right one included', async () => {
    const m = new PhoneMode(root, base());
    for (let i = 0; i < 10; i++) expect(() => m.start(`wrong passphrase number ${i}`)).toThrow(/not this vault's passphrase/);
    expect(() => m.start(PASS)).toThrow(/Too many wrong passphrases/);
    expect(argvs()).toEqual([]);
    await m.dispose();
  });

  it('the passphrase gate: needed, right, strong; an unencrypted or locked vault is refused', async () => {
    const fresh = new PhoneMode(root, base());
    expect(() => fresh.start()).toThrow(/Type your vault passphrase/);
    expect(() => fresh.start('not the passphrase of this vault')).toThrow(/not this vault's passphrase/);
    // A weak passphrase is refused even when it is the right one: it would be the only thing between a stranger and approving.
    const weakRoot = path.join(tmp, 'weak');
    addItem({ kind: 'note', text: 'weak vault', share: 'personal' }, weakRoot);
    encryptVault(weakRoot, { keychain: false, passphrase: 'aaaabbbbcccc' });
    const weak = new PhoneMode(weakRoot, base());
    expect(() => weak.start('aaaabbbbcccc')).toThrow(/repeats too few characters/);
    const plainRoot = path.join(tmp, 'plain');
    addItem({ kind: 'note', text: 'plain vault', share: 'personal' }, plainRoot);
    expect(() => new PhoneMode(plainRoot, base()).start(PASS)).toThrow(/needs a vault passphrase/);
    expect(argvs()).toEqual([]);
    await fresh.dispose(); await weak.dispose();
  });
});

describe('every failure says why, in words, and is never "Ready"', () => {
  const cases: Array<[string, Record<string, unknown>, string, RegExp, Partial<PhoneOptions>?]> = [
    ['not installed', {}, 'not-installed', /not installed/, { env: { PATH: empty }, locations: [] }],
    ['the background service is not running', { status: 'daemon-down' }, 'daemon', /background service is not running/],
    ['not signed in', { status: 'needs-login' }, 'login', /not signed in/],
    ['the Mac waits for approval', { status: 'machine-auth' }, 'machine-auth', /waiting for this Mac to be approved/],
    ['Tailscale is switched off', { status: 'stopped' }, 'stopped', /switched off/],
    ['no .ts.net address', { noName: true }, 'no-name', /\.ts\.net address/],
    ['the address carries the Mac\'s name', { name: 'test-mac.tail1234.ts.net' }, 'personal-name', /carries your Mac's or your account's name/],
    ['the address carries the account\'s name', { name: 'tester-laptop.tail1234.ts.net' }, 'personal-name', /would become public/],
    ['port 443 already shared', { busy: 8080 }, 'port-busy', /already shares something else/],
    ['Funnel not allowed for this Mac', { funnel: 'no-funnel-attr' }, 'funnel-off', /Funnel is not switched on/],
    ['HTTPS certificates off', { funnel: 'https-off' }, 'https-off', /HTTPS certificates are not switched on/],
    ['the account may not change sharing', { funnel: 'access-denied' }, 'operator', /does not let your account/],
    ['shared only inside the tailnet', { tailnetOnly: true }, 'tailnet-only', /only inside your own Tailscale network/],
    ['the command never answers', { funnel: 'hang' }, 'funnel-timeout', /did not open the address/],
  ];
  for (const [label, scen, code, words, over] of cases) {
    it(label, async () => {
      scenario(scen);
      const p = over ? new PhoneMode(root, { ...base(), ...over }) : phone;
      if (p !== phone) p.start(PASS); else await api('/api/phone/start', { passphrase: PASS });
      const seen = new Set<string>();
      const watch = setInterval(() => seen.add(p.status().state), 5);
      await p.job;
      clearInterval(watch);
      const v = p.status();
      expect(seen.has('ready')).toBe(false);
      expect(v.state).toBe('not-ready');
      expect(v.problem?.code).toBe(code);
      expect(v.problem?.message).toMatch(words);
      expect(v.problem?.fix.length).toBeGreaterThan(10);
      expect(v.connector).toBeNull();
      // Nothing is left open: no listener, no command, nothing shared.
      expect(v.port).toBeNull();
      await until(() => !shares().port, 5000, 'nothing shared');
      const started = calls().filter(c => !c.ended && c.argv[0] === 'funnel' && /^\d+$/.test(c.argv[1] ?? ''));
      const gone = (pid: number) => { try { process.kill(pid, 0); return false; } catch { return true; } };
      // Whether it failed by itself or Shrugbit ended it, no Tailscale command is left running.
      await until(() => started.every(c => gone(c.pid)), 6000, 'the command to be gone');
      if (['port-busy', 'personal-name', 'no-name', 'login', 'daemon', 'machine-auth', 'stopped', 'not-installed'].includes(code)) expect(started.length).toBe(0);
      if (p !== phone) await p.dispose();
      else await phone.stop('next');
    });
  }

  it('the check through the public address gets no answer: not ready, and the address is closed again', async () => {
    route = 'down';
    const v = await startPhone();
    expect(v.state).toBe('not-ready');
    expect(v.problem?.code).toBe('selftest-unreachable');
    expect(v.problem?.message).toContain(PUBLIC);
    await until(() => ended().length === 1, 6000, 'the command to end');
    expect(shares().port).toBeUndefined();
  });

  // 2026-11-18, real iPhone trial: a VPN or DNS filter on the Mac stopped Shrugbit from reaching its own address. Node's fetch says only
  // "fetch failed"; the real reason (ENOTFOUND ...) is on `cause`, so the stand-in throws exactly that shape.
  const HELP = 'A VPN or DNS filter on this Mac can stop Shrugbit from reaching its own address: turn it off while you turn phone access on, or check the address from your phone.';
  const fetchFailed = (code: string) => () => new TypeError('fetch failed', { cause: Object.assign(new Error(`${code === 'ENOTFOUND' || code === 'EAI_AGAIN' ? 'getaddrinfo' : 'read'} ${code}`), { code }) });
  for (const code of ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET']) {
    it(`the Mac cannot look up or reach its own address (${code}): the Phone page and "phone status" add the one plain sentence about a VPN or DNS filter`, async () => {
      route = 'throw'; thrown = fetchFailed(code);
      const v = await startPhone();
      expect(v.state).toBe('not-ready');
      expect(v.problem?.code).toBe('selftest-unreachable');
      expect(v.problem?.message).toContain(HELP);
      expect(v.problem?.message.split(HELP).length, 'said once').toBe(2);
      const page = await phonePage();
      expect(page).toContain(HELP);
      const status = await api('/api/phone/status');
      expect(JSON.stringify(status.json)).toContain(HELP);
    });
  }
  it('the same help when the failure comes on a later check through the address, and when a connection tried several addresses (AggregateError)', async () => {
    route = 'throw-late'; thrown = fetchFailed('ECONNRESET');
    const late = await startPhone();
    expect(late.problem?.code).toBe('selftest-incomplete');
    expect(late.problem?.message).toContain(HELP);
    await api('/api/phone/stop');
    route = 'throw'; thrown = () => Object.assign(new AggregateError([Object.assign(new Error('connect ECONNREFUSED ::1:443'), { code: 'ECONNREFUSED' })], 'fetch failed'), {});
    const many = await startPhone();
    expect(many.problem?.message).toContain(HELP);
  });
  it('every other failure through the address is unchanged: no sentence about a VPN or DNS filter', async () => {
    const others: Array<[string, () => Error | null]> = [
      ['a timeout', () => Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError', code: 23 })],
      ['a connection that timed out', fetchFailed('ETIMEDOUT')],
      ['a bad certificate', fetchFailed('CERT_HAS_EXPIRED')],
      ['an error with no reason at all', () => new Error('no answer')],
    ];
    for (const [what, make] of others) {
      route = 'throw'; thrown = make as () => Error;
      const v = await startPhone();
      expect(v.state, what).toBe('not-ready');
      expect(v.problem?.code, what).toBe('selftest-unreachable');
      expect(v.problem?.message, what).not.toContain('VPN');
      expect(v.problem?.message, what).not.toContain('DNS filter');
      await api('/api/phone/stop');
    }
    route = 'strip-probe'; // something else answers: also unchanged
    expect((await startPhone()).problem?.message).not.toContain('VPN');
    route = 'leaky';
    expect((await startPhone()).problem?.message).not.toContain('VPN');
  });

  it('something else answers at the address (not this Shrugbit\'s one-time value): not ready', async () => {
    route = 'strip-probe';
    const v = await startPhone();
    expect(v.state).toBe('not-ready');
    expect(v.problem?.message).toContain('not this Shrugbit');
  });

  it('an app page answers through the public address: "leak", turned off at once', async () => {
    route = 'leaky';
    const v = await startPhone();
    expect(v.state).toBe('not-ready');
    expect(v.problem?.code).toBe('selftest-leak');
    expect(v.problem?.message).toMatch(/answered 401/);
    await until(() => ended().length === 1, 6000, 'the command to end');
  });
});

describe('turning it off', () => {
  it('Stop: the command ends, the door closes, Tailscale lists nothing, and that is checked with one more command', async () => {
    const v = await startPhone();
    const port = v.port!;
    const before = argvs().length;
    const r = await api('/api/phone/stop');
    expect(r.status).toBe(200);
    expect(r.json.state).toBe('off');
    expect(ended().map(c => c.ended)).toEqual(['SIGTERM']);
    expect(argvs().slice(before)).toEqual([['funnel', 'status', '--json']]);
    expect(shares().port).toBeUndefined();
    await expect(request(port, 'GET', '/.well-known/oauth-protected-resource', { host: NAME })).rejects.toThrow(/ECONNREFUSED/);
    expect(fs.existsSync(markerFile(root))).toBe(false);
  });

  it('Tailscale still lists the port after the command ended: Shrugbit turns it off by name, and says so if that fails', async () => {
    scenario({ stickyAfterEnd: true, offClearsForeground: true });
    await startPhone();
    await phone.stop();
    expect(argvs().slice(-3)).toEqual([['funnel', 'status', '--json'], ['funnel', '--https=443', 'off'], ['funnel', 'status', '--json']]);
    expect(phone.status().note).not.toMatch(/could not confirm/);
    scenario({ stickyAfterEnd: true, offClearsForeground: false });
    await startPhone();
    await phone.stop();
    expect(phone.status().note).toMatch(/could not confirm that Tailscale closed the public address/);
  });

  it('Lock: closes the door and the window at once; turning it on again needs the passphrase', async () => {
    const v = await startPhone();
    const port = v.port!;
    await api('/api/phone/allow');
    expect(phone.status().window.open).toBe(true);
    expect((await api('/api/vault/lock')).status).toBe(200);
    const s = phone.status();
    expect(s.state).toBe('off');
    expect(s.note).toMatch(/because Shrugbit was locked/);
    expect(phone.window.status()).toMatchObject({ open: false, closedBecause: 'lock' });
    // A connection kept from before may be cut (Node 20) rather than refused; the one after it must be refused.
    await expect(request(port, 'GET', '/.well-known/oauth-protected-resource', { host: NAME })).rejects.toThrow(/ECONNREFUSED|ECONNRESET|socket hang up/);
    await expect(request(port, 'GET', '/.well-known/oauth-protected-resource', { host: NAME })).rejects.toThrow(/ECONNREFUSED/);
    await phone.job;
    expect(ended().length).toBe(1);
    expect(shares().port).toBeUndefined();
    unlockForChanges(root, PASS);
    expect(phone.status().passphraseNeeded).toBe(true);
    expect((await api('/api/phone/start', {})).status).toBe(400);
  });

  it('a lock made by another Shrugbit process (the stdio server, "shrugbit panic") is noticed within moments', async () => {
    await startPhone();
    const script = `import { lock, registerRoot } from ${JSON.stringify(path.join(WORKTREE, 'src/secure/vault-fs.ts'))}; registerRoot(${JSON.stringify(root)}); lock(${JSON.stringify(root)});`;
    const r = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], { cwd: WORKTREE, encoding: 'utf8', timeout: 60_000 });
    expect(r.status, r.stderr).toBe(0);
    expect(fs.existsSync(path.join(root, '.locked'))).toBe(true);
    await until(() => phone.status().state === 'off', 5000, 'phone access to notice the lock');
    await phone.job;
    expect(ended().length).toBe(1);
  });

  it('the Tailscale command dies on its own after Ready (a sleep, a crash): not Ready within moments, in words, and the door is closed (launch audit P2, 2026-11-07)', async () => {
    const v = await startPhone();
    const port = v.port!;
    const funnel = calls().find(c => !c.ended && c.argv[0] === 'funnel' && c.argv[1] !== 'status');
    expect(funnel?.pid, 'the stand-in funnel command is running').toBeTruthy();
    process.kill(funnel!.pid as number, 'SIGKILL');
    await until(() => phone.status().state !== 'ready', 10_000, 'phone access to notice that its Tailscale command ended');
    await phone.job;
    const st = phone.status();
    expect(st.state).toBe('not-ready');
    expect(JSON.stringify(st.problem ?? {})).toMatch(/Tailscale stopped sharing|ended by itself/);
    expect(JSON.stringify(st)).not.toMatch(/"url":"https/);
    await expect(request(port, 'GET', '/.well-known/oauth-protected-resource', { host: NAME })).rejects.toThrow(/ECONNREFUSED/);
    expect(fs.existsSync(markerFile(root))).toBe(false);
    expect(shares().port).toBeUndefined();
  }, 40_000);

  it('Lock everything closes it too', async () => {
    await startPhone();
    expect((await api('/api/panic')).status).toBe(200);
    expect(phone.status().state).toBe('off');
    await phone.job;
    await until(() => ended().length === 1, 6000, 'the command to end');
  });

  it('Shrugbit killed outright (kill -9): its helper ends the Tailscale command anyway', async () => {
    const script = `import { startFunnelHelper } from ${JSON.stringify(path.join(WORKTREE, 'src/phone/tailscale.ts'))}; const h = startFunnelHelper(${JSON.stringify(TS)}, 4321, { PATH: ${JSON.stringify(standin)} }); console.log('started ' + h.pid); setInterval(() => {}, 1e9);`;
    const fake = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], { cwd: WORKTREE, stdio: ['ignore', 'pipe', 'pipe'] });
    let said = '';
    fake.stdout?.on('data', d => { said += d; });
    fake.stderr?.on('data', d => { said += d; });
    await until(() => shares().port === 4321, 30_000, 'the stand-in to share 4321');
    fake.kill('SIGKILL');
    // The pipe closes at once; the helper sends SIGTERM, and after 4 s, if the command has not gone, SIGKILL and then
    // `funnel --https=443 off` by name. The guarantee is the one that matters for the person: the port is no longer shared,
    // by whichever path got there. Asserting a clean SIGTERM exit log instead was flaky on a loaded machine (the command
    // cannot answer SIGTERM inside 4 s and is force-killed, so it logs no end): misses in gate rounds 37, 38, 41 and 42.
    const live = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
    try {
      await until(() => shares().port === undefined, 25_000, 'the funnel on 4321 to stop being shared after Shrugbit was killed');
    } catch (e) {
      const helper = Number(/started (\d+)/.exec(said)?.[1] ?? 0);
      const cmd = calls().find(c => !c.ended)?.pid ?? 0;
      throw new Error(`${(e as Error).message}; helper ${helper || 'unknown'} ${helper && live(helper) ? 'still running' : 'gone'}; command ${cmd || 'unknown'} ${cmd && live(cmd) ? 'still running' : 'gone'}; still shared: ${shares().port ?? 'no'}; calls: ${JSON.stringify(calls())}; the stand-in's stop notes: ${JSON.stringify(stops())}`);
    }
    expect(shares().port).toBeUndefined();
  });

  // 2026-11-07, gate round 41: the kill -9 test above missed again, with the helper and the command both gone but the address still
  // listed. A command killed by force cannot take its own address down. The helper now turns sharing off by name after a forced end.
  // Retried up to twice (2026-11-19): about one run in three under load, and one in ten on a quiet Mac, the helper turns sharing off
  // 35 ms after the command starts and the stand-in records no stop at all (stops: []). Sharing still ends (the checks below), so the
  // address never stays up; the order of the polite stop is the open question, recorded in a working note kept outside this repository for root cause after launch.
  // Gate round 72 (e2346bf, cell B): both misses show the cause of the stops: [] runs above. The calls list began with an
  // 'funnel --https=443 off' made BEFORE 'funnel 4321' started: a late call by the previous test's (or attempt's) helper, landing in the
  // freshly cleared file. It satisfied the wait at once, so the checks ran before this helper had asked anything. The wait now counts
  // only a call made after Shrugbit was killed.
  it('a Tailscale command that ignores a polite stop is killed after 4 s, and the helper then turns sharing off by name', { retry: 2 }, async () => {
    scenario({ funnel: 'ignore-term', offClearsForeground: true });
    const script = `import { startFunnelHelper } from ${JSON.stringify(path.join(WORKTREE, 'src/phone/tailscale.ts'))}; const h = startFunnelHelper(${JSON.stringify(TS)}, 4321, { PATH: ${JSON.stringify(standin)} }); console.log('started ' + h.pid); setInterval(() => {}, 1e9);`;
    const fake = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], { cwd: WORKTREE, stdio: ['ignore', 'pipe', 'pipe'] });
    let said = '';
    fake.stdout?.on('data', d => { said += d; });
    fake.stderr?.on('data', d => { said += d; });
    await until(() => shares().port === 4321, 30_000, 'the stand-in to share 4321');
    const killedAt = Date.now();
    fake.kill('SIGKILL');
    // A miss must explain itself (two of four full runs on 2026-11-11 missed with no more than "timed out"): who is alive, and what the stand-in saw.
    const live = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
    try {
      // 30 Nov 2026, third miss under load (six suites at once): a late "off" from the helper of the test or attempt before this one
      // can land after killedAt as well, so the time filter alone still let the checks run early. The wait now needs every fact the
      // checks below need: a stop was refused politely, sharing was turned off by name after the kill, and the address is gone.
      await until(() => calls().some(c => c.argv.join(' ') === 'funnel --https=443 off' && c.at >= killedAt) && stops().some(l => l.includes('"ignored":"SIGTERM"')) && shares().port === undefined, 25_000, 'the helper to turn sharing off by name after killing the command');
    } catch (e) {
      const helper = Number(/started (\d+)/.exec(said)?.[1] ?? 0);
      const cmd = calls().find(c => c.argv.join(' ') === 'funnel 4321')?.pid ?? 0;
      throw new Error(`${(e as Error).message}; helper ${helper || 'unknown'} ${helper && live(helper) ? 'still running' : 'gone'}; command ${cmd || 'unknown'} ${cmd && live(cmd) ? 'still running' : 'gone'}; still shared: ${shares().port ?? 'no'}; calls: ${JSON.stringify(calls())}; stops: ${JSON.stringify(stops())}; scenario: ${fs.readFileSync(path.join(standin, 'scenario.json'), 'utf8')}; fake said: ${said.slice(0, 300)}`);
    }
    expect(stops().some(l => l.includes('"ignored":"SIGTERM"')), `the command was asked politely first; stops: ${JSON.stringify(stops())}; calls: ${JSON.stringify(calls())}`).toBe(true);
    expect(shares().port).toBeUndefined();
    scenario();
  });

  // 2026-11-16, gate round 46 (and the misses of rounds 37, 38, 41, 42): the command can die on its own the moment Shrugbit is
  // killed (it prints, the reader is gone, a broken pipe ends it) BEFORE the helper has asked it to stop. It was never "forced", so
  // the helper used to exit without turning sharing off, and the address stayed listed with nothing left to take it down.
  // Retried up to twice (2026-11-19): the scenario needs the command to die of the broken pipe BEFORE the helper's polite stop reaches it;
  // about one run in ten the stop wins the race and the command ends the other way. Sharing is still turned off by name in both orders, which
  // the checks below require on every attempt.
  it('a Tailscale command that dies on its own when Shrugbit is killed still has its sharing turned off by name', { retry: 2 }, async () => {
    scenario({ funnel: 'dies-on-output', offClearsForeground: true });
    const script = `import { startFunnelHelper } from ${JSON.stringify(path.join(WORKTREE, 'src/phone/tailscale.ts'))}; const h = startFunnelHelper(${JSON.stringify(TS)}, 4321, { PATH: ${JSON.stringify(standin)} }); console.log('started ' + h.pid); setInterval(() => {}, 1e9);`;
    const fake = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], { cwd: WORKTREE, stdio: ['ignore', 'pipe', 'pipe'] });
    let said = '';
    fake.stdout?.on('data', d => { said += d; });
    fake.stderr?.on('data', d => { said += d; });
    await until(() => shares().port === 4321, 30_000, 'the stand-in to share 4321');
    fake.kill('SIGKILL');
    await new Promise(r => fake.once('exit', r));
    fs.writeFileSync(path.join(standin, 'reader-gone'), '');
    try {
      await until(() => calls().some(c => c.argv.join(' ') === 'funnel --https=443 off'), 25_000, 'the helper to turn sharing off by name after the command died on its own');
    } catch (e) {
      throw new Error(`${(e as Error).message}; still shared: ${shares().port ?? 'no'}; calls: ${JSON.stringify(calls())}; stops: ${JSON.stringify(stops())}; fake said: ${said}`);
    }
    // The privacy property first, so every attempt checks it whichever way the race went (round 72's first attempt stopped at the order check).
    // Waited for, up to 5 s: the stand-in logs the 'off' call when it starts and writes its state just after, so reading the state the instant
    // the call is logged raced the stand-in itself (round 72 attempts 2 and 3: "expected 4321 to be undefined").
    await until(() => shares().port === undefined, 5000, `sharing to end after 'funnel --https=443 off'; calls: ${JSON.stringify(calls())}; stops: ${JSON.stringify(stops())}`);
    expect(shares().port).toBeUndefined();
    expect(calls().some(c => (c as { died?: string }).died === 'broken pipe'), `the command died of the broken pipe; calls: ${JSON.stringify(calls())}; stops: ${JSON.stringify(stops())}`).toBe(true);
    expect(stops(), 'and never answered a stop').toEqual([]);
    fs.rmSync(path.join(standin, 'reader-gone'), { force: true });
    scenario();
  });

  it('turning encryption off ends phone access first (no passphrase, no approvals)', async () => {
    await startPhone();
    const r = await api('/api/vault/decrypt', { confirm: 'turn off', current: PASS });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(phone.status().state).toBe('off');
    expect(ended().length).toBe(1);
    // Encrypt again for the tests after this one.
    encryptVault(root, { keychain: false, passphrase: PASS });
  });
});

describe('keep this Mac awake', () => {
  it('caffeinate -i -w <this Shrugbit>, only when switched on, and ended by the switch and by Stop', async () => {
    expect((await api('/api/phone/keep-awake', { on: true })).status).toBe(409);
    await startPhone(phone.status().passphraseNeeded ? PASS : undefined);
    expect(cafCalls()).toEqual([]);
    expect((await api('/api/phone/keep-awake', { on: true })).json.keepAwake.on).toBe(true);
    await until(() => cafCalls().length === 1, 5000, 'caffeinate to start');
    expect(cafCalls()[0].argv).toEqual(['-i', '-w', String(process.pid)]);
    expect((await api('/api/phone/keep-awake', { on: false })).json.keepAwake.on).toBe(false);
    await until(() => cafCalls().some(c => c.ended), 5000, 'caffeinate to end');
    await api('/api/phone/keep-awake', { on: true });
    await until(() => cafCalls().filter(c => !c.ended).length === 2, 5000, 'caffeinate again');
    await api('/api/phone/stop');
    await until(() => cafCalls().filter(c => c.ended).length === 2, 5000, 'caffeinate to end with Stop');
    expect(phone.status().keepAwake.on).toBe(false);
  });
});

describe('where it listens', () => {
  it('nothing in this process, the helper or Tailscale\'s stand-in listens anywhere but 127.0.0.1', async () => {
    const v = await startPhone(phone.status().passphraseNeeded ? PASS : undefined);
    expect(v.state).toBe('ready');
    const lsof = (pid: number) => { try { return execFileSync('lsof', ['-nP', '-a', '-p', String(pid), '-iTCP', '-sTCP:LISTEN'], { encoding: 'utf8' }); } catch (e) { return String((e as { stdout?: string }).stdout ?? ''); } };
    const mine = parseLsof(lsof(process.pid)).filter(s => s.listening);
    expect(mine.some(s => s.local.endsWith(`:${v.port}`))).toBe(true);
    for (const s of mine) expect(s.local, `${s.local} listens beyond this computer`).toMatch(/^(127\.0\.0\.1|\[::1\]):\d+$/);
    const fg = calls().find(c => !c.ended && c.argv[0] === 'funnel' && /^\d+$/.test(c.argv[1]))!;
    expect(parseLsof(lsof(fg.pid)).filter(s => s.listening)).toEqual([]);
  });
});

describe('an earlier run that could not close its address', () => {
  it('is closed at the next start: only when it left its note, and only its own port', async () => {
    await phone.stop();
    scenario();
    // No note: Tailscale is not even asked.
    expect(await cleanupStaleFunnel(root, base())).toEqual({ cleaned: false, message: null });
    expect(argvs()).toEqual([]);
    // A note from a process that is gone, and Tailscale still sharing its port in the background.
    fs.writeFileSync(path.join(standin, 'serve.json'), JSON.stringify({ bgPort: 45678 }));
    fs.writeFileSync(markerFile(root), JSON.stringify({ pid: 999_999, port: 45678, url: PUBLIC }));
    const r = await cleanupStaleFunnel(root, base());
    expect(r.cleaned).toBe(true);
    expect(argvs()).toEqual([['funnel', 'status', '--json'], ['funnel', '--https=443', 'off'], ['funnel', 'status', '--json']]);
    expect(fs.existsSync(markerFile(root))).toBe(false);
  });
  it('turning on finds port 443 held by that earlier run, closes it, and goes on', async () => {
    scenario();
    fs.writeFileSync(path.join(standin, 'serve.json'), JSON.stringify({ bgPort: 45679 }));
    fs.writeFileSync(markerFile(root), JSON.stringify({ pid: 999_998, port: 45679, url: PUBLIC }));
    const v = await startPhone(phone.status().passphraseNeeded ? PASS : undefined);
    expect(v.state).toBe('ready');
    expect(argvs()).toContainEqual(['funnel', '--https=443', 'off']);
  });
});

describe('shrugbit phone (the command line)', () => {
  it('start asks for the passphrase and waits for Ready; status, allow and stop say what is on', async () => {
    await phone.stop();
    // The command finds this Shrugbit the way it finds a real one: the vault's serve.lock names its process and port.
    fs.writeFileSync(path.join(root, 'serve.lock'), JSON.stringify({ pid: process.pid, port: uiPort, started: new Date().toISOString() }));
    const env = { ...process.env, SHRUGBIT_HOME: root };
    const run = (args: string[], input = '') => new Promise<{ code: number | null; out: string }>(resolve => {
      const c = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts', 'phone', ...args], { cwd: WORKTREE, env, stdio: ['pipe', 'pipe', 'pipe'] });
      let out = '';
      c.stdout.on('data', d => { out += d; });
      c.stderr.on('data', d => { out += d; });
      c.stdin.end(input);
      c.on('exit', code => resolve({ code, out }));
    });
    const status = await run(['status']);
    expect(status.code).toBe(0);
    expect(status.out).toContain('Phone access: off');
    // After a lock, turning it on asks for the passphrase again.
    lock(root);
    unlockForChanges(root, PASS);
    expect(phone.status().passphraseNeeded).toBe(true);
    const wrong = await run(['start'], 'not the passphrase at all\n');
    expect(wrong.code).toBe(1);
    expect(wrong.out).toContain('not this vault\'s passphrase');
    expect(wrong.out).toContain('Vault passphrase:');
    const start = await run(['start'], `${PASS}\n`);
    expect(start.code, start.out).toBe(0);
    expect(start.out).toContain('Phone access: READY');
    expect(start.out).toContain(`Connector address (for Claude or ChatGPT): ${PUBLIC}/mcp`);
    expect(start.out).not.toContain(PASS);
    const allow = await run(['allow']);
    expect(allow.out).toMatch(/New connections: open until/);
    const stop = await run(['stop']);
    expect(stop.code).toBe(0);
    expect(stop.out).toContain('Phone access: off');
    expect(phone.status().state).toBe('off');
    fs.rmSync(path.join(root, 'serve.lock'), { force: true });
  }, 120_000);
});

// The end time (2026-11-18): phone access turns itself off after the time the person picked, down the Stop button's own path.
const HOUR = 3_600_000;
const hm = (ms: number) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
/** Turn it on with a chosen duration (or none), waiting for the end of the start. */
async function startFor(duration?: string): Promise<PhoneView> {
  const body: Record<string, unknown> = {};
  if (phone.status().passphraseNeeded) body.passphrase = PASS;
  if (duration !== undefined) body.duration = duration;
  const r = await api('/api/phone/start', body);
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  await phone.job;
  const v = phone.status();
  expect(v.state).toBe('ready');
  return v;
}
const recordOnDisk = () => JSON.parse(fs.readFileSync(endFile(root), 'utf8')) as { endsAt: number; choice: string; id: string };
const phonePage = async () => (await request(uiPort, 'GET', '/phone', { headers: { Cookie: cookie } })).text;

describe('the end time: how long it stays on', () => {
  it('1 hour when nothing is chosen (the default was 8 hours until 2026-11-18; made stricter), and each choice sets its own end; "until I stop it" sets none', async () => {
    const wants: Array<[string | undefined, string, number | null]> = [[undefined, '1h', 1], ['1h', '1h', 1], ['4h', '4h', 4], ['8h', '8h', 8], ['24h', '24h', 24], ['never', 'never', null]];
    for (const [ask, choice, hours] of wants) {
      const v = await startFor(ask);
      expect(v.ends?.choice, `${ask}`).toBe(choice);
      if (hours === null) {
        expect(v.ends?.at).toBeNull();
        expect(fs.existsSync(endFile(root))).toBe(false);
      } else {
        const left = Date.parse(v.ends!.at!) - Date.now();
        expect(Math.abs(left - hours * HOUR), `${ask} ends ${hours} hours from now`).toBeLessThan(10_000);
        expect(Math.abs(recordOnDisk().endsAt - Date.parse(v.ends!.at!))).toBeLessThan(2000);
      }
      await api('/api/phone/stop');
    }
  });

  it('an unknown choice is refused, and Tailscale is never asked', async () => {
    const r = await api('/api/phone/start', { passphrase: PASS, duration: '5h' });
    expect(r.status).toBe(400);
    expect(r.json.error).toMatch(/Choose how long/);
    expect(argvs()).toEqual([]);
    expect(phone.status().state).toBe('off');
  });

  it('the Phone page offers the five choices with 1 hour chosen, and says when it ends in plain words with the two buttons', async () => {
    const off = await phonePage();
    for (const s of ['<option value="1h" selected>1 hour', '<option value="4h">4 hours', '<option value="8h">8 hours', '<option value="24h">24 hours', '<option value="never">Until I stop it']) expect(off, s).toContain(s);
    expect(off.match(/<option value="[^"]*" selected/g), 'exactly one choice is pre-selected, and it is 1 hour').toEqual(['<option value="1h" selected']);
    expect(off).toContain('(1 hour unless you picked another)');
    expect(off).not.toContain('8 hours unless');
    // `shrugbit phone start` without --for: the command line's own help states the same default.
    const help = spawnSync(process.execPath, ['--import', 'tsx', 'src/index.ts', 'phone'], { cwd: WORKTREE, encoding: 'utf8', timeout: 60_000 });
    expect(help.stdout).toContain('turns itself off after 1 hour unless --for says otherwise');
    expect(help.stdout).not.toContain('after 8 hours');
    const v = await startFor('4h');
    const at = Date.parse(v.ends!.at!);
    const day = new Date(at).toDateString() === new Date().toDateString() ? 'today' : null;
    const page = await phonePage();
    expect(page).toContain(`Phone access ends at ${hm(at)} ${day ?? 'tomorrow'}.`);
    for (const s of ['data-action="extend"', 'Keep it on 1 more hour', 'data-action="stop"']) expect(page, s).toContain(s);
    // The page's own script (the extend button, the choice sent with Start, the closing watcher) at least parses.
    for (const m of page.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)) if (m[1].trim()) expect(() => new Function(m[1]), 'the page script parses').not.toThrow();
    expect(page).toContain("handlers.extend = async");
    await api('/api/phone/stop');
    await startFor('never');
    const never = await phonePage();
    expect(never).toContain('Phone access stays on until you stop it.');
    expect(never).not.toContain('data-action="extend"');
  });
});

describe('the end time: it ends by itself, down the Stop button\'s path', () => {
  for (const clock of ['mono', 'wall'] as const) {
    it(`when the ${clock === 'mono' ? 'running timer' : 'date on the Mac'} reaches it: same commands as Stop, nothing listed, nothing answers, record removed, said in words`, async () => {
      const v = await startFor('1h');
      const port = v.port!;
      expect(recordOnDisk().choice).toBe('1h');
      const before = argvs().length;
      skew[clock] += HOUR + 1000;
      await until(() => phone.status().state === 'off', 8000, 'phone access to end at its end time');
      expect(ended().map(c => c.ended)).toEqual(['SIGTERM']);
      expect(argvs().slice(before)).toEqual([['funnel', 'status', '--json']]);
      expect(shares().port).toBeUndefined();
      await expect(request(port, 'GET', '/.well-known/oauth-protected-resource', { host: NAME })).rejects.toThrow(/ECONNREFUSED/);
      const st = phone.status();
      expect(st.connector).toBeNull();
      expect(st.ends).toBeNull();
      expect(st.note).toMatch(/Phone access ended at \d\d:\d\d .*as you chose/);
      expect(fs.existsSync(endFile(root))).toBe(false);
      expect(fs.existsSync(markerFile(root))).toBe(false);
      // An approved token no longer works through that address: the door is gone.
      await expect(request(port, 'POST', '/mcp', { host: NAME, headers: { Authorization: 'Bearer anything' }, body: {} })).rejects.toThrow(/ECONNREFUSED/);
    });
  }

  it('"until I stop it" never ends by itself, however far both clocks move', async () => {
    await startFor('never');
    skew.mono += 100 * HOUR; skew.wall += 100 * HOUR;
    await new Promise(r => setTimeout(r, 700));
    expect(phone.status().state).toBe('ready');
    expect(shares().port).toBe(phone.status().port);
    expect(ended()).toEqual([]);
  });

  it('a date moved BACKWARD gives no more time: it still ends when the running timer says so', async () => {
    const v = await startFor('1h');
    const first = Date.parse(v.ends!.at!);
    skew.wall = -3 * HOUR;                       // the person (or a network clock) sets the date three hours back
    skew.mono += 59 * 60_000;
    await new Promise(r => setTimeout(r, 400));
    expect(phone.status().state).toBe('ready');
    expect(Date.parse(phone.status().ends!.at!) - skew.wall, 'the shown end is the earlier one').toBeLessThanOrEqual(first + 2000);
    skew.mono += 2 * 60_000;                     // 61 minutes of real running time, the date still two hours "early"
    await until(() => phone.status().state === 'off', 8000, 'the end by the running timer');
    expect(shares().port).toBeUndefined();
  });

  it('a date moved FORWARD can only end it sooner', async () => {
    await startFor('24h');
    skew.wall = 25 * HOUR;
    await until(() => phone.status().state === 'off', 8000, 'the end by the date');
    expect(shares().port).toBeUndefined();
  });
});

describe('the end time survives a restart of Shrugbit', () => {
  it('the wall-clock end is on disk while it runs, and a clean Stop removes it', async () => {
    await startFor('8h');
    expect(recordOnDisk().choice).toBe('8h');
    await phone.stop();
    expect(fs.existsSync(endFile(root))).toBe(false);
  });

  it('a restart BEFORE the end keeps the record and says so; a restart AFTER it says it ended while Shrugbit was closed, and stays off', async () => {
    await startFor('8h');
    const left = fs.readFileSync(endFile(root), 'utf8');       // what a crash would have left behind
    const endsAt = recordOnDisk().endsAt;
    await phone.stop();
    fs.writeFileSync(endFile(root), left);
    const before = argvs().length;
    const early = new PhoneMode(root, base());
    expect(early.status().state).toBe('off');
    expect(early.status().note).toMatch(new RegExp(`set to end at ${hm(endsAt)}`));
    expect(fs.readFileSync(endFile(root), 'utf8')).toBe(left);
    await early.dispose();
    fs.writeFileSync(endFile(root), left);
    skew.wall = 9 * HOUR;                                       // Shrugbit starts again after the end time
    const late = new PhoneMode(root, base());
    expect(late.status().state).toBe('off');
    expect(late.status().url).toBeNull();
    expect(late.status().note).toMatch(new RegExp(`Phone access ended at ${hm(endsAt)}.*while Shrugbit was closed`));
    expect(fs.existsSync(endFile(root))).toBe(false);
    expect(argvs().length, 'opening Shrugbit asks Tailscale nothing by itself').toBe(before);
    await late.dispose();
  });

  it('a start after a restart gets its own new end time, never the old one', async () => {
    await startFor('1h');
    const old = fs.readFileSync(endFile(root), 'utf8');
    await phone.stop();
    fs.writeFileSync(endFile(root), old);
    skew.wall = 2 * HOUR; skew.mono += 2 * HOUR;
    const v = await startFor('8h');
    expect(Date.parse(v.ends!.at!) - Date.now() - skew.wall, 'a fresh 8 hours').toBeGreaterThan(7 * HOUR);
    expect(recordOnDisk().choice).toBe('8h');
  });
});

describe('"Keep it on 1 more hour"', () => {
  const extendAt = (p: number, o: { cookie?: string; origin?: string; method?: string } = {}) => request(p, o.method ?? 'POST', '/api/phone/extend', { headers: { ...(o.origin ? { Origin: o.origin } : {}), Cookie: o.cookie ?? '' }, body: o.method === 'GET' ? undefined : {} });

  it('adds exactly one hour for the person, and writes the new end to disk', async () => {
    const v = await startFor('1h');
    const first = Date.parse(v.ends!.at!);
    const r = await api('/api/phone/extend');
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(Math.abs(Date.parse(r.json.ends.at) - (first + HOUR))).toBeLessThan(2000);
    expect(Math.abs(recordOnDisk().endsAt - (first + HOUR))).toBeLessThan(2000);
  });

  it('is refused without the browser key, from another origin, with a GET, and through the public address; the end does not move', async () => {
    const v = await startFor('1h');
    const first = phone.status().ends!.at;
    const noKey = await extendAt(uiPort, { origin: `http://127.0.0.1:${uiPort}` });
    expect([401, 403]).toContain(noKey.status);
    const other = await extendAt(uiPort, { cookie, origin: 'https://evil.example' });
    expect(other.status).toBe(403);
    const noOrigin = await extendAt(uiPort, { cookie });
    expect(noOrigin.status).toBe(403);
    const get = await extendAt(uiPort, { cookie, method: 'GET' });
    expect([404, 405]).toContain(get.status);
    const viaPhone = await request(v.port!, 'POST', '/api/phone/extend', { host: NAME, headers: { Origin: PUBLIC }, body: {} });
    expect(viaPhone.status).toBe(404);
    expect(phone.status().ends!.at).toBe(first);
  });

  it('with a date moved backward, the hour is added to the EARLIER remaining time, not to the date\'s', async () => {
    const v = await startFor('1h');
    const first = Date.parse(v.ends!.at!);
    skew.wall = -3 * HOUR; skew.mono += 30 * 60_000;
    const r = await api('/api/phone/extend');
    expect(r.status).toBe(200);
    expect(Date.parse(r.json.ends.at) - skew.wall, 'one hour past the first end, not four').toBeLessThanOrEqual(first + HOUR + 2000);
  });

  it('has nothing to extend when it is set to stay on until stopped, or is off', async () => {
    expect((await api('/api/phone/extend')).status).toBe(409);
    await startFor('never');
    const r = await api('/api/phone/extend');
    expect(r.status).toBe(409);
    expect(r.json.error).toMatch(/until you stop it/);
  });
});

describe('the stand-in for Tailscale keeps its state whole', () => {
  it('a reader never sees a half-written state file while the stand-in rewrites it (a torn read once made "Tailscale still lists it" fail)', async () => {
    scenario({ stickyAfterEnd: true, offClearsForeground: false });
    // A large state file makes the old empty-then-write window milliseconds wide, so a reader that looks in it is certain to be caught.
    fs.writeFileSync(path.join(standin, 'serve.json'), JSON.stringify({ port: 4321, fgPid: process.pid, pad: 'x'.repeat(4_000_000) }));
    let torn = 0, reads = 0, done = false;
    const reader = (async () => { while (!done) { try { JSON.parse(fs.readFileSync(path.join(standin, 'serve.json'), 'utf8')); } catch { torn++; } reads++; await new Promise(r => setImmediate(r)); } })();
    for (let i = 0; i < 6; i++) await new Promise<void>(res => { const c = spawn(TS, ['funnel', '--https=443', 'off'], { env: { PATH: standin }, stdio: 'ignore' }); c.on('exit', () => res()); });
    done = true; await reader;
    expect(reads).toBeGreaterThan(10);
    expect(torn, 'reads that found the state file empty or cut short').toBe(0);
    expect(shares().port).toBe(4321);
  });
});

describe('the end time: a close that cannot be confirmed is retried, and the page never says Off while the address is listed', () => {
  it('stays "closing" while Tailscale lists the port, retries by name, and says Off only once it is gone', async () => {
    scenario({ stickyAfterEnd: true, offClearsForeground: false });
    await startFor('1h');
    const wrongOff: string[] = [];
    const watch = setInterval(() => { if (phone.status().state === 'off' && shares().port) wrongOff.push('off while listed'); }, 5);
    skew.mono += HOUR + 1000;
    await until(() => calls().filter(c => !c.ended && c.argv.join(' ') === 'funnel --https=443 off').length >= 3, 8000, 'the close to be retried');
    expect(shares().port, 'Tailscale still lists it').toBeDefined();
    const mid = phone.status();
    expect(mid.state).not.toBe('off');
    expect(mid.closing).toBe(true);
    expect(mid.problem?.code).toBe('end-unconfirmed');
    expect(mid.url).toBeNull();
    expect(fs.existsSync(endFile(root)), 'the end record is kept until the close is confirmed').toBe(true);
    const page = await phonePage();
    expect(page).toContain('data-closing="1"');
    expect(page).not.toContain('>Off<');
    expect(page).not.toContain('id="start"');
    // The Stop button during this does not show Off either.
    expect((await api('/api/phone/stop')).json.state).not.toBe('off');
    // Tailscale lets go; the next retry confirms.
    fs.writeFileSync(path.join(standin, 'scenario.json'), JSON.stringify({ stickyAfterEnd: true, offClearsForeground: true }));
    await until(() => phone.status().state === 'off', 8000, 'the retry to confirm the close');
    clearInterval(watch);
    expect(wrongOff).toEqual([]);
    expect(shares().port).toBeUndefined();
    expect(phone.status().closing).toBe(false);
    expect(phone.status().note).toMatch(/ended at .*as you chose/);
    expect(fs.existsSync(endFile(root))).toBe(false);
  });
});
