// Defects the people simulator (scripts/sim-people.ts) found on 2026-10-28, one test each, written to fail on the code
// before the fix. Sample data only; temporary folders; listeners on 127.0.0.1, ports 4400 to 4499.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { addItem } from '../src/context/vault.js';
import { SUBS } from '../src/context/silo.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { encryptVault, forgetRoot } from '../src/secure/vault-fs.js';
import { s256 } from '../src/connect/oauth.js';
import { resetRateLimits } from '../src/connect/mcp.js';
import { createUiServer } from '../src/server.js';
import { readLocalKey, localCookieName } from '../src/secure/local-key.js';
import { PhoneMode, type Prober } from '../src/phone/controller.js';
import { STANDIN_TAILSCALE } from '../scripts/sim-people/lib.js';

// A pair of ports (p for the page server, p + 1 for its MCP port) that nothing listens on, from a range no other test or
// harness uses. Rounds 57's determinism cell lost one test to ECONNRESET: this file chose from 4400 to 4498, the same range
// scripts/sim-people/lib.ts hands out while tests/sim-people.test.ts runs in another worker, and only p was probed.
const PORT_LO = 4620, PORT_HI = 4698;
const probe = (p: number) => new Promise<boolean>(r => { const s = net.createServer(); s.once('error', () => r(false)); s.listen(p, '127.0.0.1', () => s.close(() => r(true))); });
const freePair = async (): Promise<number> => {
  for (let i = 0, p = PORT_LO + 2 * Math.floor(Math.random() * ((PORT_HI - PORT_LO) / 2)); i < 200; i++, p = p + 2 > PORT_HI ? PORT_LO : p + 2) {
    if (await probe(p) && await probe(p + 1)) return p;
  }
  throw new Error(`no free pair of ports between ${PORT_LO} and ${PORT_HI}`);
};
function request(port: number, method: string, p: string, o: { host?: string; headers?: Record<string, string>; body?: unknown; form?: Record<string, string> } = {}): Promise<{ status: number; headers: http.IncomingHttpHeaders; text: string }> {
  return new Promise((resolve, reject) => {
    let body: string | undefined;
    const headers: Record<string, string> = { Host: o.host ?? `127.0.0.1:${port}`, ...(o.headers ?? {}) };
    if (o.form) { body = new URLSearchParams(o.form).toString(); headers['Content-Type'] = 'application/x-www-form-urlencoded'; }
    else if (o.body !== undefined) { body = JSON.stringify(o.body); headers['Content-Type'] = 'application/json'; }
    if (body !== undefined) headers['Content-Length'] = String(Buffer.byteLength(body));
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers }, res => { let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text: t })); });
    r.on('error', reject);
    if (body !== undefined) r.write(body);
    r.end();
  });
}

describe('F1 (P2): phone access on a vault that opens from a key file', () => {
  // A person whose Shrugbit opens from a key file (SHRUGBIT_VAULT_KEY_FILE: a computer without a login Keychain) turned on phone
  // access: the agent signed in through the phone door, then every read was refused as "Shrugbit is locked. Its owner opens it
  // by signing in at https://<name>.ts.net", an address with no sign-in page. The hosted-vault rule (S12a-4: a vault on a
  // rented server never opens from a key file) was checked by "has a public address", and the phone door has one too.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-f1-'));
  const root = path.join(tmp, 'vault');
  const standin = path.join(tmp, 'standin');
  const NAME = 'shrugbit-f1x7q2.tail4242.ts.net';
  const PASS = 'copper lantern orbit meadow sixty';
  const CB = 'https://claude.ai/api/mcp/auth_callback';
  const FACT = 'Planted phone fact for F1: the canoe is stored behind the boathouse.';
  const prevKeyFile = process.env.SHRUGBIT_VAULT_KEY_FILE;
  let ui: http.Server;
  let phone: PhoneMode;
  let uiPort = 0;
  let cookie = '';
  const shared = () => { try { return JSON.parse(fs.readFileSync(path.join(standin, 'serve.json'), 'utf8')) as { port?: number }; } catch { return {}; } };
  const probe: Prober = async (url, headers) => {
    const u = new URL(url);
    const port = shared().port;
    if (!port || u.host !== NAME) throw new Error('connect ECONNREFUSED');
    const r = await request(port, 'GET', u.pathname + u.search, { host: NAME, headers });
    return { status: r.status, header: n => (r.headers[n.toLowerCase()] as string | undefined) ?? null, text: r.text };
  };
  const api = async (route: string, body: Record<string, unknown> = {}) => {
    const r = await request(uiPort, 'POST', route, { headers: { Origin: `http://127.0.0.1:${uiPort}`, Cookie: cookie }, body });
    return { status: r.status, json: (() => { try { return JSON.parse(r.text); } catch { return {}; } })() };
  };

  beforeAll(async () => {
    fs.mkdirSync(standin, { recursive: true });
    fs.writeFileSync(path.join(standin, 'name'), NAME);
    fs.writeFileSync(path.join(standin, 'tailscale'), STANDIN_TAILSCALE, { mode: 0o755 });
    resetRateLimits();
    addItem({ kind: 'note', text: FACT, share: 'personal' }, root);
    for (const a of analyzeVault(root)) for (const s of a.spans) if (s.text === FACT) recordUser(root, a.file.id, s.key, { silo: 'interests', sub: SUBS.interests[0] });
    encryptVault(root, { keychain: false, passphrase: PASS });
    const keyFile = path.join(tmp, 'vault.key');
    fs.writeFileSync(keyFile, PASS, { mode: 0o600 });
    process.env.SHRUGBIT_VAULT_KEY_FILE = keyFile;
    // A restart: the vault opens from the key file, as every Shrugbit process on this computer does.
    forgetRoot(root);
    phone = new PhoneMode(root, { tailscale: path.join(standin, 'tailscale'), env: { PATH: `${standin}${path.delimiter}${process.env.PATH ?? ''}`, HOME: process.env.HOME }, locations: [], caffeinate: null, probe, hostname: 'Test-Mac.local', username: 'tester', funnelWaitMs: 8000, selftestWaitMs: 4000, retryMs: 100, lockPollMs: 150 });
    uiPort = await freePair();
    ui = createUiServer({ port: uiPort, mcpPort: uiPort + 1, root, localAuth: true, phone });
    await new Promise<void>(r => ui.listen(uiPort, '127.0.0.1', () => r()));
    cookie = `${localCookieName(uiPort)}=${readLocalKey(root)}`;
  }, 120_000);
  afterAll(async () => {
    await phone?.dispose();
    ui?.close();
    if (prevKeyFile === undefined) delete process.env.SHRUGBIT_VAULT_KEY_FILE; else process.env.SHRUGBIT_VAULT_KEY_FILE = prevKeyFile;
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('the agent approved on the phone reads what it may through the door', async () => {
    const start = await api('/api/phone/start', { passphrase: PASS });
    expect(start.status, JSON.stringify(start.json)).toBe(200);
    await phone.job;
    const v = phone.status();
    expect(v.state, JSON.stringify(v.problem)).toBe('ready');
    expect((await api('/api/phone/allow')).json.window.open).toBe(true);
    const at = (method: string, p: string, o: Parameters<typeof request>[3] = {}) => request(v.port!, method, p, { ...o, host: NAME });
    const reg = await at('POST', '/oauth/register', { body: { client_name: 'Claude', redirect_uris: [CB] } });
    expect(reg.status).toBe(201);
    const clientId = JSON.parse(reg.text).client_id;
    const verifier = randomBytes(32).toString('base64url');
    const q = { response_type: 'code', client_id: clientId, redirect_uri: CB, code_challenge: s256(verifier), code_challenge_method: 'S256', state: 's1', resource: `https://${NAME}/mcp` };
    const d = await at('POST', '/oauth/authorize/decide', { headers: { Origin: `https://${NAME}` }, body: { ...q, allow: true, pair: phone.status().window.code ?? '', preset: 'assistant', secret: PASS } });
    expect(d.status, d.text).toBe(200);
    const code = new URL(JSON.parse(d.text).redirect).searchParams.get('code')!;
    const t = await at('POST', '/oauth/token', { form: { grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: CB, code_verifier: verifier, resource: `https://${NAME}/mcp` } });
    expect(t.status, t.text).toBe(200);
    const token = JSON.parse(t.text).access_token;
    const ctx = await at('POST', '/mcp', { headers: { Authorization: `Bearer ${token}` }, body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_context', arguments: {} } } });
    expect(ctx.text).not.toMatch(/signing in at https/);
    expect(ctx.status, ctx.text.slice(0, 300)).toBe(200);
    expect(ctx.text).toContain('canoe is stored behind the boathouse');
  }, 60_000);
});

describe('F3 (P2): the line on every page counts all of today\'s reads, not the newest 500 log entries', () => {
  // Sam's coding tool ran a thousand searches in a minute (600 served, 400 refused by the hourly limit). The line on every
  // page said "Today: 92 reads"; the Share page's Reads column and the weekly receipt counted the same way. They counted
  // only the newest 500 (receipt 5,000) lines of the access log, though every line is read anyway.
  it('600 reads and 400 refusals today: the page says 600, and so does the Share page for that app', async () => {
    const { appendAccess } = await import('../src/connect/ledger.js');
    const { createGrant } = await import('../src/connect/grants.js');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-f3-'));
    addItem({ kind: 'note', text: 'An ordinary line for F3.', share: 'personal' }, root);
    const { grant } = createGrant({ vendor: 'Busy coder', kinds: ['note'], shares: ['personal'] }, root);
    for (let i = 0; i < 600; i++) appendAccess({ grantId: grant.id, vendor: grant.vendor, surface: 'mcp-http', action: 'search', ids: [], bytes: 10, outcome: 'ok' }, root);
    for (let i = 0; i < 400; i++) appendAccess({ grantId: grant.id, vendor: grant.vendor, surface: 'mcp-http', action: 'search', ids: [], bytes: 0, outcome: 'rate_limited' }, root);
    const port = await freePair();
    const server = createUiServer({ port, mcpPort: port + 1, root });
    await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
    try {
      const home = await request(port, 'GET', '/');
      expect(/<div class="status">[\s\S]*?Today: (\d+) reads?/.exec(home.text)?.[1]).toBe('600');
      const share = await request(port, 'GET', '/share');
      const row = new RegExp(`<b>Busy coder</b>[\\s\\S]*?</tr>`).exec(share.text)?.[0] ?? '';
      expect([...row.matchAll(/<td>(\d+)<\/td>/g)].map(m => m[1])).toContain('600');
    } finally { server.close(); }
  }, 60_000);
});
