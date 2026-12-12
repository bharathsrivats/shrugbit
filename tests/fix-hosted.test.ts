// 
// Each test is the finding's own refuting test, through the real server where the finding was found there:
// F1 a stranger's registration flood evicted the owner's in-flight registration (consent page: "The app is not registered");
// F2 ClaudeCode, ClaudeAI, Claude4, MyClaude, Claude_Code, ChatGPTBot, ChatGPT_Plugin, OpenAIClient, GoogleAssistant, CursorAI,
// Cursor_IDE going back to evil.example got no spoof warning;
// F3 a code redeemed twice: the tokens of the first redemption stayed live (OAuth 2.1: revoke them);
// F4 a JSON token request with an array (`code_verifier: [v]`) was read as its text;
// F5 3fff::/20 and 2620:4f:8000::/48 counted as public addresses;
// B-2 the browser key was accepted on localhost:<port> and 127.0.0.1:<port>, not only on the own <random>.localhost host.
// Simulated vaults in temporary folders, passphrases only (no Keychain), loopback ports 3890 to 3894 only, no network.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { addItem } from '../src/context/vault.js';
import { encryptVault, lock } from '../src/secure/vault-fs.js';
import { Codes, MAX_CLIENTS, OAuthError, SIGNED_CLIENT_TTL_MS, SIGNED_ID_MAX, isPublicAddress, readOAuthForm, registerClient, rememberClient, resolveClient, s256 } from '../src/connect/oauth.js';
import { createMcpHttpServer } from '../src/connect/mcp-http.js';
import { resetRateLimits } from '../src/connect/mcp.js';
import { createUiServer } from '../src/server.js';
import { HOSTED_REGISTRATIONS, RegistrationLimit } from '../src/connect/registration-limit.js';
import { spoofWarning } from '../src/ui/oauth.js';
import { readLocalHost, readLocalKey, localCookieName } from '../src/secure/local-key.js';
import { ownerPost } from '../src/secure/owner-call.js';

const LANE_PORTS = [3890, 3891, 3892, 3893, 3894];
const free = (p: number) => new Promise<boolean>(r => { const s = net.createServer(); s.once('error', () => r(false)); s.listen(p, '127.0.0.1', () => s.close(() => r(true))); });

const roots: string[] = [];
const servers: http.Server[] = [];
const tmp = (tag: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), `hosted-${tag}-`)); roots.push(d); return d; };
afterAll(() => { for (const s of servers) { s.closeAllConnections?.(); s.close(); } for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

type Res = { status: number; headers: http.IncomingHttpHeaders; text: string; json: () => any };
function req(port: number, method: string, p: string, o: { host?: string; origin?: string; cookie?: string; body?: unknown; raw?: string; form?: Record<string, string>; auth?: string; xff?: string } = {}): Promise<Res> {
  return new Promise((resolve, reject) => {
    let body: string | undefined;
    const headers: Record<string, string> = { Host: o.host ?? 'vault.example.com' };
    if (o.origin) headers.Origin = o.origin;
    if (o.cookie) headers.Cookie = o.cookie;
    if (o.auth) headers.Authorization = o.auth;
    if (o.xff) headers['X-Forwarded-For'] = o.xff;
    if (o.form) { body = new URLSearchParams(o.form).toString(); headers['Content-Type'] = 'application/x-www-form-urlencoded'; }
    else if (o.raw !== undefined) { body = o.raw; headers['Content-Type'] = 'application/json'; }
    else if (o.body !== undefined) { body = JSON.stringify(o.body); headers['Content-Type'] = 'application/json'; }
    if (body !== undefined) headers['Content-Length'] = String(Buffer.byteLength(body));
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers }, res => {
      let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text: t, json: () => JSON.parse(t) }));
    });
    r.on('error', reject);
    if (body !== undefined) r.write(body);
    r.end();
  });
}

// ---------- function level ----------

describe('A name that holds a well-known app\'s name anywhere is called out when it goes elsewhere', () => {
  const FINDING = ['ClaudeCode', 'ClaudeAI', 'Claude4', 'MyClaude', 'Claude_Code', 'ChatGPTBot', 'ChatGPT_Plugin', 'OpenAIClient', 'GoogleAssistant', 'CursorAI', 'Cursor_IDE'];
  // Already warned before (kept), and more spellings of the same claim: separators, digits, case, leetspeak, words run together.
  const MORE = ['Claude', 'ChatGPT', 'Claude-Code', 'Claude.ai', 'Anthropic Claude', 'claude', 'CLAUDE', 'C l a u d e', 'C-L-A-U-D-E', 'Cl4ude', 'C1aude', 'myclaudeapp', 'AnthropicBot', 'Chat GPT 5', 'chat-gpt', 'GeminiPro', 'Google_Gemini', 'MSCopilot', 'GitHubCopilot', 'MicrosoftTeams', 'VSCodeExt', 'VS-Code', 'VisualStudioHelper', 'GrokBot', 'xAI', 'xAI Assistant', 'x.ai', 'Super Cursor'];
  // 1 and capital I read as i or l, 0 as o, 3 as e, 5 as s.
  const CONFUSABLE = ['CIaude', 'OpenAl', 'OpenA1', 'Anthrop1c', 'Gem1ni', 'Cop1lot', 'G00gle', 'Micr0s0ft', 'Claud3', 'Cur5or', 'ChatGPT-Bot', 'Claude Desktop'];
  // A brand run together with other words, look-alikes from other alphabets, NFKC forms and symbols.
  const RUN_TOGETHER = ['CLAUDENOTES', 'ANTHROPICSYNC', 'claudebuddy', 'claudecompanion', 'Claudesync', 'chatgptnotes', 'googledrive', 'Claudes', 'OpenAI\u2122',
    'Cl\u0430udeNotes', 'Cl\u03b1ude', '\u0421laude Sync', 'Claude\u00ae', '\uff23\uff4c\uff41\uff55\uff44\uff45', 'Gemini\u2122 Notes', 'copilotnotes', 'cursorsync', 'grokhelper'];
  it.each([...FINDING, ...MORE, ...CONFUSABLE, ...RUN_TOGETHER])('%s going back to evil.example is warned', name => {
    expect(spoofWarning(name, 'evil.example')).toMatch(/not a .* address/);
  });
  // Controls: names with no well-known app in them, and well-known names going back to their own addresses or this computer.
  const CONTROLS: Array<[string, string]> = [
    ['Notion', 'notion.so'], ['Obsidian Sync', 'evil.example'], ['Raycast', 'raycast.com'], ['Zed Editor', 'zed.dev'], ['Windsurf', 'windsurf.com'],
    ['Perplexity', 'perplexity.ai'], ['LibreChat', 'librechat.example'], ['Goose', 'block.example'], ['Cline', 'cline.bot'], ['My Notes 2', 'evil.example'],
    ['Apex AI', 'apex.example'], ['Flex AI', 'flex.example'], ['Max AI', 'max.example'], ['Galaxy AI', 'galaxy.example'], ['An app', 'evil.example'],
    ['ClaudeCode', 'claude.ai'], ['Claude4', 'api.anthropic.com'], ['ChatGPT_Plugin', 'chatgpt.com'], ['OpenAIClient', 'platform.openai.com'],
    ['CursorAI', 'cursor.com'], ['Cursor_IDE', 'www.cursor.sh'], ['GoogleAssistant', 'google.com'], ['GitHubCopilot', 'github.com'], ['VSCodeExt', 'vscode.dev'],
    ['Xala', 'evil.example'], ['Xalt Notes', 'evil.example'],
    ['xAI Assistant', 'x.ai'], ['GrokBot', 'grok.com'], ['ClaudeCode', '127.0.0.1:33418'], ['ChatGPTBot', 'localhost:8080'], ['MyClaude', '[::1]:9000'],
  ];
  it.each(CONTROLS)('%s going back to %s is not warned', (name, host) => {
    expect(spoofWarning(name, host)).toBeNull();
  });
});

describe('A token request field that is not text is refused', () => {
  it.each([
    ['an array', '{"grant_type":"authorization_code","code_verifier":["abc"]}'],
    ['an object', '{"grant_type":"authorization_code","code":{"a":1}}'],
    ['a number', '{"grant_type":"authorization_code","client_id":5}'],
    ['true', '{"grant_type":"refresh_token","refresh_token":true}'],
    ['null', '{"grant_type":"refresh_token","refresh_token":null}'],
    ['a nested array in token', '{"token":[["sbr_x"]]}'],
  ])('%s gives invalid_request', (_what, raw) => {
    let err: unknown = null;
    try { readOAuthForm(raw, 'application/json'); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(OAuthError);
    expect((err as OAuthError).code).toBe('invalid_request');
  });
  it('control: all-text JSON and form bodies are read as before', () => {
    expect(readOAuthForm('{"grant_type":"authorization_code","code":"c","code_verifier":"v"}', 'application/json')).toEqual({ grant_type: 'authorization_code', code: 'c', code_verifier: 'v' });
    expect(readOAuthForm('grant_type=refresh_token&refresh_token=r', 'application/x-www-form-urlencoded')).toEqual({ grant_type: 'refresh_token', refresh_token: 'r' });
  });
});

describe('Every special-purpose range is not public', () => {
  // Added in this lane (IANA IPv4 and IPv6 special-purpose registries, plus the addresses the finding named).
  it.each(['3fff::1', '3fff:fff:ffff::1', '2620:4f:8000::1', '2620:4f:8000:ffff::1', '5f00::1', '100:0:0:1::1', '192.31.196.1', '192.175.48.42', '192.52.193.1',
    '::ffff:192.31.196.1', '::ffff:192.175.48.1'])('%s is not public', ip => {
    expect(isPublicAddress(ip)).toBe(false);
  });
  // Already covered (kept): a sample of each earlier range.
  it.each(['10.1.2.3', '100.64.0.1', '127.0.0.1', '169.254.169.254', '172.16.0.1', '192.0.0.9', '192.0.2.1', '192.88.99.2', '192.168.1.1', '198.18.0.1', '198.51.100.1',
    '203.0.113.1', '224.0.0.1', '255.255.255.255', '0.0.0.0', '::1', '::', '64:ff9b::1.2.3.4', '64:ff9b:1::1', '100::1', '2001::1', '2001:2::1', '2001:3::1', '2001:4:112::1',
    '2001:20::1', '2001:30::1', '2001:db8::1', '2002::1', 'fc00::1', 'fd00::1', 'fe80::1', 'fec0::1', 'ff02::1'])('%s stays not public', ip => {
    expect(isPublicAddress(ip)).toBe(false);
  });
  // Controls next to every new edge: still public.
  it.each(['8.8.8.8', '1.1.1.1', '192.31.195.255', '192.31.197.0', '192.175.47.255', '192.175.49.0', '192.52.192.255', '192.52.194.0', '2606:4700::1111',
    '2620:4f:7fff:ffff::1', '2620:4f:8001::1', '3ffe:ffff::1', '3fff:1000::1', '2a00:1450::1'])('%s is still public', ip => {
    expect(isPublicAddress(ip)).toBe(true);
  });
});

describe('F1 (signed registration): registering stores nothing; the id is the registration, signed', () => {
  const CB = 'https://app.example.com/cb';
  const stored = (root: string): unknown[] => {
    const f = path.join(root, 'connect', 'oauth.json');
    return fs.existsSync(f) ? (JSON.parse(fs.readFileSync(f, 'utf8')).clients as unknown[]) : [];
  };
  it('1,000 registrations store no app, and each id still resolves to its own name and return address', async () => {
    const root = tmp('f1-signed');
    const now = new Date();
    const ids: string[] = [];
    for (let i = 0; i < 1000; i++) ids.push(registerClient({ client_name: `flood ${i}`, redirect_uris: [`https://f${i}.example/cb`] }, root, now).client_id);
    expect(stored(root)).toEqual([]);
    expect(new Set(ids).size).toBe(1000);
    const c = await resolveClient(ids[777], root);
    expect(c?.client_name).toBe('flood 777');
    expect(c?.redirect_uris).toEqual(['https://f777.example/cb']);
    expect(ids.every(id => id.startsWith('s.') && id.length <= SIGNED_ID_MAX)).toBe(true);
  });
  it('a changed name, return address or signature, another vault\'s id, an id older than 30 days or from the future does not resolve', async () => {
    const root = tmp('f1-tamper');
    const id = registerClient({ client_name: 'Owner app', redirect_uris: [CB] }, root).client_id;
    expect(await resolveClient(id, root)).not.toBeNull();
    const [, payload, mac] = id.split('.');
    const forged = (j: unknown[]) => `s.${Buffer.from(JSON.stringify(j)).toString('base64url')}.${mac}`;
    const orig = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as unknown[];
    expect(await resolveClient(forged(['Owner app', ['https://evil.example/cb'], 0, orig[3]]), root)).toBeNull();
    expect(await resolveClient(forged(['Claude', [CB], 0, orig[3]]), root)).toBeNull();
    const flipped = mac[0] === 'A' ? `B${mac.slice(1)}` : `A${mac.slice(1)}`;
    expect(await resolveClient(`s.${payload}.${flipped}`, root)).toBeNull();
    expect(await resolveClient(`s.${payload}.${mac}x`, root)).toBeNull();
    expect(await resolveClient(`s.${payload}`, root)).toBeNull();
    const other = tmp('f1-other');
    registerClient({ client_name: 'x', redirect_uris: [CB] }, other);
    expect(await resolveClient(id, other), 'another vault\'s key').toBeNull();
    const old = registerClient({ client_name: 'Old', redirect_uris: [CB] }, root, new Date(Date.now() - SIGNED_CLIENT_TTL_MS - 60_000)).client_id;
    expect(await resolveClient(old, root)).toBeNull();
    const ahead = registerClient({ client_name: 'Ahead', redirect_uris: [CB] }, root, new Date(Date.now() + 10 * 60_000)).client_id;
    expect(await resolveClient(ahead, root)).toBeNull();
    expect(await resolveClient(`s.${'A'.repeat(SIGNED_ID_MAX)}.${mac}`, root)).toBeNull();
  });
  it('a registration whose signed id would be too long is refused', () => {
    const root = tmp('f1-long');
    const uris = Array.from({ length: 10 }, (_, i) => `https://app.example.com/${'p'.repeat(380)}/${i}`);
    let err: unknown = null;
    try { registerClient({ client_name: 'Long', redirect_uris: uris }, root); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(OAuthError);
  });
});

describe('F1 (store): only approved apps are stored; a full store refuses, never evicting a recent one or one with a code waiting', () => {
  const CB = 'https://app.example.com/cb';
  const mk = (name: string, at: Date) => ({ client_id: `c_${randomBytes(12).toString('base64url')}`, client_name: name, redirect_uris: [CB], created: at.toISOString(), kind: 'dcr' as const });
  it('a full store of recent apps refuses the next one and keeps every earlier one', async () => {
    const root = tmp('f1-full');
    const now = new Date();
    const first = mk('Owner app', now);
    rememberClient(first, root);
    for (let i = 1; i < MAX_CLIENTS; i++) rememberClient(mk(`app ${i}`, new Date(now.getTime() + i)), root);
    let refused: unknown = null;
    try { rememberClient(mk('one more', now), root); } catch (e) { refused = e; }
    expect(refused).toBeInstanceOf(OAuthError);
    expect((refused as OAuthError).status).toBe(429);
    expect((await resolveClient(first.client_id, root))?.client_id).toBe(first.client_id);
  }, 60_000);
  it('old unused apps make room; one with a code waiting is kept however old', async () => {
    const root = tmp('f1-old');
    const old = new Date('2026-12-01T00:00:00Z');
    const withCode = mk('Owner app, code waiting', old);
    const plainOld = mk('Never used', new Date(old.getTime() + 1));
    rememberClient(withCode, root);
    rememberClient(plainOld, root);
    for (let i = 0; i < MAX_CLIENTS - 2; i++) rememberClient(mk(`old ${i}`, new Date(old.getTime() + 2 + i)), root);
    const codes = new Codes();
    codes.issue({ clientId: withCode.client_id, clientName: 'Owner app, code waiting', redirectUri: CB, challenge: 'x'.repeat(43), resource: 'https://v.example/mcp', preset: 'assistant' });
    for (let i = 0; i < 50; i++) rememberClient(mk(`new ${i}`, new Date(Date.now() + i)), root);
    expect(await resolveClient(withCode.client_id, root)).not.toBeNull();
    expect(await resolveClient(plainOld.client_id, root)).toBeNull();
  }, 60_000);
});

describe('F1 (limit): the hosted door has no count a stranger can fill', () => {
  it('5,000 registrations in an hour from one address are all allowed, and the owner after them too', () => {
    const lim = new RegistrationLimit(HOSTED_REGISTRATIONS);
    const t0 = Date.parse('2026-12-08T00:00:00Z');
    let refused = 0;
    for (let i = 0; i < 5000; i++) { const at = t0 + i * 700; if (lim.allowed('203.0.113.9', at)) lim.record('203.0.113.9', at); else refused++; }
    expect(refused).toBe(0);
    expect(lim.allowed('203.0.113.9', t0 + 3_500_000)).toBe(true);
  });
});

// ---------- the hosted server ----------

describe('hosted server (F1, F2, F3, F4 through the real routes)', () => {
  const PUBLIC = 'https://vault.example.com';
  const RESOURCE = `${PUBLIC}/mcp`;
  const CB = 'https://claude.ai/api/mcp/auth_callback';
  const PASS = 'fix hosted lane passphrase, long enough';
  let ui = 0, mcp = 0, session = '';
  const qs = (q: Record<string, string>) => new URLSearchParams(q).toString();
  const pair = () => { const v = randomBytes(32).toString('base64url'); return { verifier: v, challenge: s256(v) }; };
  const register = async (name = 'Claude', xff = '198.51.100.7', uris = [CB]) => req(ui, 'POST', '/oauth/register', { body: { client_name: name, redirect_uris: uris }, xff });
  const query = (clientId: string, challenge: string) => ({ response_type: 'code', client_id: clientId, redirect_uri: CB, code_challenge: challenge, code_challenge_method: 'S256', state: 's1', resource: RESOURCE });
  async function approve(clientId: string) {
    const { verifier, challenge } = pair();
    const q = query(clientId, challenge);
    const page = await req(ui, 'GET', `/oauth/authorize?${qs(q)}`, { cookie: session });
    expect(page.status).toBe(200);
    const d = await req(ui, 'POST', '/oauth/authorize/decide', { cookie: session, origin: PUBLIC, body: { ...q, allow: true, preset: 'assistant', secret: PASS } });
    expect(d.status).toBe(200);
    return { code: new URL(d.json().redirect).searchParams.get('code')!, verifier };
  }
  const tokenForm = (clientId: string, a: { code: string; verifier: string }) => ({ grant_type: 'authorization_code', code: a.code, client_id: clientId, redirect_uri: CB, code_verifier: a.verifier, resource: RESOURCE });

  beforeAll(async () => {
    [ui, mcp] = [LANE_PORTS[0], LANE_PORTS[1]];
    for (const p of [ui, mcp]) expect(await free(p), `lane port ${p} is taken`).toBe(true);
    resetRateLimits();
    const root = tmp('hosted');
    addItem({ kind: 'note', text: 'Simulated work line for lane H.', share: 'personal' }, root);
    encryptVault(root, { keychain: false, passphrase: PASS });
    lock(root);
    const u = createUiServer({ port: ui, mcpPort: mcp, root, publicUrl: PUBLIC });
    const m = createMcpHttpServer({ port: mcp, root, publicUrl: PUBLIC });
    servers.push(u, m);
    await new Promise<void>(r => u.listen(ui, '127.0.0.1', () => r()));
    await new Promise<void>(r => m.listen(mcp, '127.0.0.1', () => r()));
    const ok = await req(ui, 'POST', '/login', { origin: PUBLIC, body: { secret: PASS } });
    expect(ok.status).toBe(200);
    session = String(ok.headers['set-cookie']?.[0] ?? '').split(';')[0];
  }, 120_000);

  it('F2 on the consent page: ClaudeCode, ChatGPTBot, GoogleAssistant and CursorAI going to evil.example are marked; Notion is not', async () => {
    const evil = 'https://evil.example/cb';
    for (const [name, warned] of [['ClaudeCode', true], ['ChatGPTBot', true], ['GoogleAssistant', true], ['CursorAI', true], ['Notion', false]] as const) {
      const r = await register(name, '198.51.100.20', [evil]);
      expect(r.status).toBe(201);
      const q = { ...query(r.json().client_id, pair().challenge), redirect_uri: evil };
      const page = await req(ui, 'GET', `/oauth/authorize?${qs(q)}`, { cookie: session });
      expect(page.status).toBe(200);
      expect(page.text.includes('id="spoof"'), name).toBe(warned);
    }
  });

  it('A JSON token request with the verifier in an array is invalid_request, and the code is not used up by it', async () => {
    const id = (await register('Claude', '198.51.100.21')).json().client_id;
    const a = await approve(id);
    const bad = await req(ui, 'POST', '/oauth/token', { body: { ...tokenForm(id, a), code_verifier: [a.verifier] } });
    expect(bad.status).toBe(400);
    expect(bad.json().error).toBe('invalid_request');
    const good = await req(ui, 'POST', '/oauth/token', { form: tokenForm(id, a) });
    expect(good.status).toBe(200);
  });

  it('A code redeemed a second time revokes the connection its first redemption made; its tokens stop', async () => {
    const id = (await register('Claude', '198.51.100.22')).json().client_id;
    const a = await approve(id);
    const first = await req(ui, 'POST', '/oauth/token', { form: tokenForm(id, a) });
    expect(first.status).toBe(200);
    const t = first.json();
    const ping = () => req(mcp, 'POST', '/mcp', { auth: `Bearer ${t.access_token}`, body: { jsonrpc: '2.0', id: 1, method: 'ping' } });
    expect((await ping()).status).toBe(200);
    const again = await req(ui, 'POST', '/oauth/token', { form: tokenForm(id, a) });
    expect(again.json().error).toBe('invalid_grant');
    expect((await ping()).status).toBe(401);
    const refresh = await req(ui, 'POST', '/oauth/token', { form: { grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: id } });
    expect(refresh.json().error).toBe('invalid_grant');
    // Control: a connection made by a code used once keeps working.
    const id2 = (await register('Claude', '198.51.100.23')).json().client_id;
    const b = await approve(id2);
    const once = (await req(ui, 'POST', '/oauth/token', { form: tokenForm(id2, b) })).json();
    expect((await req(mcp, 'POST', '/mcp', { auth: `Bearer ${once.access_token}`, body: { jsonrpc: '2.0', id: 2, method: 'ping' } })).status).toBe(200);
  });

  it('The owner registers, a stranger registers 205 more from 8 addresses, and the owner\'s consent page still shows', async () => {
    const owner = await register('Claude', '203.0.113.200');
    expect(owner.status).toBe(201);
    const ownerId = owner.json().client_id;
    let made = 0;
    for (let s = 0; s < 8 && made < 205; s++) for (let i = 0; i < 30 && made < 205; i++) {
      const r = await register(`flood ${s}.${i}`, `192.0.2.${s + 1}`, ['https://flood.example/cb']);
      if (r.status === 201) made++;
    }
    expect(made).toBe(205);
    const { challenge } = pair();
    const page = await req(ui, 'GET', `/oauth/authorize?${qs(query(ownerId, challenge))}`, { cookie: session });
    expect(page.status).toBe(200);
    expect(page.text).not.toContain('not registered');
  }, 120_000);

  it('400 registrations from the owner\'s own shared address are all made; the owner\'s app from that address then registers, is approved and connects', async () => {
    const shared = '198.18.7.7';
    let refused = 0;
    for (let i = 0; i < 400; i++) if ((await register(`steady ${i}`, shared, ['https://flood.example/cb'])).status !== 201) refused++;
    expect(refused, 'no count to fill').toBe(0);
    const owner = await register('Claude', shared);
    expect(owner.status).toBe(201);
    const id = owner.json().client_id;
    expect(id.startsWith('s.')).toBe(true);
    const a = await approve(id);
    const t = await req(ui, 'POST', '/oauth/token', { form: tokenForm(id, a) });
    expect(t.status).toBe(200);
    expect((await req(mcp, 'POST', '/mcp', { auth: `Bearer ${t.json().access_token}`, body: { jsonrpc: '2.0', id: 3, method: 'ping' } })).status).toBe(200);
    const refreshed = await req(ui, 'POST', '/oauth/token', { form: { grant_type: 'refresh_token', refresh_token: t.json().refresh_token, client_id: id } });
    expect(refreshed.status).toBe(200);
    // A forged id (another name on the owner's signature) is not let in.
    const [, payload, mac] = id.split('.');
    const j = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    const forged = `s.${Buffer.from(JSON.stringify(['Claude', ['https://evil.example/cb'], 0, j[3]])).toString('base64url')}.${mac}`;
    const page = await req(ui, 'GET', `/oauth/authorize?${qs({ ...query(forged, pair().challenge), redirect_uri: 'https://evil.example/cb' })}`, { cookie: session });
    expect(page.status).not.toBe(200);
  }, 180_000);
});

// ---------- B-2: the browser key on this computer ----------

describe('The browser key is taken only on the own <random>.localhost host', () => {
  let port = 0, root = '', own = '', cookie = '';
  beforeAll(async () => {
    port = LANE_PORTS[2];
    expect(await free(port), `lane port ${port} is taken`).toBe(true);
    root = tmp('local');
    addItem({ kind: 'note', text: 'Simulated note for lane H, B-2.', share: 'personal' }, root);
    const s = createUiServer({ port, mcpPort: LANE_PORTS[3], root, localAuth: true });
    servers.push(s);
    await new Promise<void>(r => s.listen(port, '127.0.0.1', () => r()));
    own = `${readLocalHost(root)}:${port}`;
    cookie = `${localCookieName(port)}=${readLocalKey(root)}`;
  });
  it.each(['localhost', '127.0.0.1', '[::1]'])('the right key with Host %s:<port> gets 401 (page and API)', async h => {
    const host = `${h}:${port}`;
    expect((await req(port, 'GET', '/me', { host, cookie })).status).toBe(401);
    expect((await req(port, 'POST', '/api/ledger/verify', { host, origin: `http://${host}`, cookie, body: {} })).status).toBe(401);
    expect((await req(port, 'POST', '/api/ledger/verify', { host, origin: `http://${own}`, cookie, body: {} })).status).toBe(401);
  });
  it('control: the right key on the own host is let in (page and API)', async () => {
    expect((await req(port, 'GET', '/me', { host: own, cookie })).status).toBe(200);
    expect((await req(port, 'POST', '/api/ledger/verify', { host: own, origin: `http://${own}`, cookie, body: {} })).status).toBe(200);
  });
  it('control: a wrong key on the own host is refused', async () => {
    expect((await req(port, 'GET', '/me', { host: own, cookie: `${localCookieName(port)}=${'0'.repeat(64)}` })).status).toBe(401);
  });
  it('the one sender on this computer (Guard, panic, selftest, the CLI) still reaches it with the key', async () => {
    const r = await ownerPost({ port, cookie, host: own }, '/api/ledger/verify', {}, 10_000);
    expect(r.status).toBe(200);
    const without = await ownerPost({ port, cookie }, '/api/ledger/verify', {}, 10_000);
    expect(without.status).toBe(401);
  });
});
