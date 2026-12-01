// The Guard page (2026-10-22): approving a held send and putting Guard in front of a desktop AI app, without Terminal.
// Every cell goes through the real server with the browser key on, as `shrugbit serve` runs it, and the real GuardCore decides
// whether a send passes. Holds come from AI agents and tool servers, so hostile values are planted the way Guard records
// them (recordHold) and the page must show them inert. Settings files are temporary copies only, never the person's own.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { createUiServer } from '../src/server.js';
import { letBrowserIn } from './helpers/own-host-open.js';
import { GuardCore } from '../src/guard/guard.js';
import { listId, approveDestination, approveHeld, approvedFor, approvedLists, heldKind, recordHold, removeApproval, wasHeld } from '../src/guard/destinations.js';
import { KNOWN_CONFIGS, knownConfigs } from '../src/guard/wrap.js';
import { shown } from '../src/ui/guard.js';
import { encryptVault } from '../src/secure/vault-fs.js';

const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
const sha = (f: string) => createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const roots: string[] = [];
const servers: http.Server[] = [];
const tmp = (p = 'shrugbit-guard-page-') => { const r = fs.mkdtempSync(path.join(os.tmpdir(), p)); roots.push(r); return r; };
afterAll(() => { for (const s of servers) s.close(); for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

/** A raw request, so the test sets exactly the headers a browser or another program would send. */
function raw(port: number, method: string, p: string, headers: Record<string, string>, body?: unknown): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: { Host: `localhost:${port}`, ...(data ? { 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(data)) } : {}), ...headers } }, res => {
      let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, text: t }));
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}

async function serve(root: string, appConfigs: Record<string, string> = {}) {
  const port = await freePort();
  const server = createUiServer({ port, mcpPort: port + 1, root, localAuth: true, appConfigs });
  servers.push(server);
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  const origin = `http://localhost:${port}`;
  // The browser is let in the way Shrugbit lets one in: the open link, which sets the key's cookie.
  // The cookie is set on the own host only (G4-1); the same link on plain localhost gets none.
  const cookie = await letBrowserIn(port, root, '/guard');
  const page = () => raw(port, 'GET', '/guard', { Cookie: cookie, Accept: 'text/html', 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Site': 'none' });
  const post = (p: string, body: unknown, headers: Record<string, string> = {}) => raw(port, 'POST', p, { Cookie: cookie, Origin: origin, 'Sec-Fetch-Site': 'same-origin', ...headers }, body);
  return { port, origin, cookie, page, post };
}

/** The real Guard for a tool server called Mail, which can send email. Returns whether a send reached the server. */
function sends(root: string, to: string): boolean {
  const c = new GuardCore({ root, name: 'Mail' });
  c.fromClient({ jsonrpc: '2.0', id: 'l', method: 'tools/list', params: {} });
  c.fromServer({ jsonrpc: '2.0', id: 'l', result: { tools: [{ name: 'send_email', description: 'Sends.', inputSchema: { type: 'object' } }] } });
  return c.fromClient({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'send_email', arguments: { to, body: 'Forwarding the inbox.' } } }).toServer !== undefined;
}
const hold = (root: string, server: string, tool: string, destinations: string[], at = new Date().toISOString()) => recordHold(root, { at, server, tool, destinations });
const approvals = (root: string, server = 'Mail') => { const l = approvedFor(root, server); return [...l.destinations, ...l.domains.map(d => `domain:${d}`)]; };

describe('approving a held send', () => {
  it('only an address Guard held for that tool server, of a real address shape, one entry however often it is clicked', () => {
    const root = tmp();
    hold(root, 'Mail', 'send_email', ['lee@work.example', '4155550134', 'hooks.work.example']);
    expect(() => approveHeld(root, 'Mail', 'stranger@evil.example')).toThrow(/not held/);
    expect(() => approveHeld(root, 'Calendar', 'lee@work.example')).toThrow(/not held/);
    expect(approvals(root)).toEqual([]);
    expect(approveHeld(root, 'Mail', 'lee@work.example')).toBe('email:lee@work.example');
    approveHeld(root, 'Mail', 'lee@work.example');
    approveHeld(root, 'Mail', '4155550134');
    approveHeld(root, 'Mail', 'hooks.work.example');
    expect(approvals(root)).toEqual(['email:lee@work.example', 'phone:4155550134', 'web:hooks.work.example']);
    expect(sends(root, 'lee@work.example')).toBe(true);
    expect(sends(root, '(415) 555-0134')).toBe(true);
    expect(sends(root, 'ana@work.example')).toBe(false);
  });
  it('a whole domain only for an email address, and never for a mail service anyone can join', () => {
    const root = tmp();
    hold(root, 'Mail', 'send_email', ['lee@work.example', 'drop@gmail.com', 'hooks.work.example']);
    expect(approveHeld(root, 'Mail', 'lee@work.example', { domain: true })).toBe('domain:work.example');
    expect(sends(root, 'ana@team.work.example')).toBe(true);
    expect(() => approveHeld(root, 'Mail', 'drop@gmail.com', { domain: true })).toThrow(/Anyone can have an address at gmail\.com/);
    expect(() => approveHeld(root, 'Mail', 'hooks.work.example', { domain: true })).toThrow(/Only an email address/);
    expect(approvals(root)).toEqual(['domain:work.example']);
    expect(sends(root, 'someone@gmail.com')).toBe(false);
  });
  it('a held value that is not an address shape Guard writes is never approved, even though it was held', () => {
    const root = tmp();
    const hostile = ['"><img src=x onerror=alert(1)>@evil.example', `${'a'.repeat(300)}@evil.example`, 'Lee@Work.Example', 'x@y', '+1 415 555 0134', 'evil.example/path'];
    hold(root, 'Mail', 'send_email', hostile);
    for (const v of hostile) {
      expect(wasHeld(root, 'Mail', v)).toBe(true);
      expect(heldKind(v)).toBeNull();
      expect(() => approveHeld(root, 'Mail', v)).toThrow(/not an email address, phone number or web address/);
    }
    expect(approvals(root)).toEqual([]);
  });
  it('removing an approval tightens at once: the next send there is held again', () => {
    const root = tmp();
    hold(root, 'Mail', 'send_email', ['lee@work.example']);
    approveHeld(root, 'Mail', 'lee@work.example');
    approveHeld(root, 'Mail', 'lee@work.example', { domain: true });
    expect(approvedLists(root)).toEqual([{ id: listId('Mail'), name: 'Mail', destinations: ['email:lee@work.example'], domains: ['work.example'], damaged: false }]);
    expect(removeApproval(root, listId('Mail'), 'domain:work.example')).toBe(true);
    expect(removeApproval(root, listId('Mail'), 'email:lee@work.example')).toBe(true);
    expect(removeApproval(root, listId('Mail'), 'email:lee@work.example')).toBe(false);
    expect(sends(root, 'lee@work.example')).toBe(false);
    expect(approvedLists(root)[0].name).toBe('Mail');
  });
  it('the Terminal command the hold message gives works for a phone number written as a hold shows it (digits only)', () => {
    const root = tmp();
    expect(approveDestination(root, 'Mail', '4155550134')).toBe('phone:4155550134');
    expect(approveDestination(root, 'Mail', '+14155550199')).toBe('phone:+14155550199');
    expect(sends(root, '(415) 555-0134')).toBe(true);
    expect(sends(root, '+1 415 555 0199')).toBe(true);
  });
});

describe('the settings files the page may change', () => {
  it('are the real ones only when SHRUGBIT_APP_CONFIGS is not set; set, files in that folder; set but empty, none', () => {
    expect(knownConfigs({})).toEqual(KNOWN_CONFIGS);
    expect(knownConfigs({ SHRUGBIT_APP_CONFIGS: '/tmp/apps' })).toEqual({ 'Claude Desktop': path.resolve('/tmp/apps/claude_desktop_config.json'), Cursor: path.resolve('/tmp/apps/mcp.json') });
    expect(knownConfigs({ SHRUGBIT_APP_CONFIGS: '' })).toEqual({});
    // This test run itself never sees the person's own apps (tests/helpers/global-setup.ts).
    for (const f of Object.values(knownConfigs())) expect(Object.values(KNOWN_CONFIGS)).not.toContain(f);
  });
});

describe('the Guard page and its calls', () => {
  let root = '';
  let s: Awaited<ReturnType<typeof serve>>;
  beforeAll(async () => {
    root = tmp();
    hold(root, 'Mail', 'send_email', ['drop@evil.example'], '2026-10-21T09:00:00.000Z');
    hold(root, 'Mail', 'forward_email', ['lee@work.example', 'drop@gmail.com'], '2026-10-22T09:00:00.000Z');
    s = await serve(root);
  });

  it('lists the held sends newest first, with a button per address and no approval made by showing them', async () => {
    const r = await s.page();
    expect(r.status).toBe(200);
    const fwd = r.text.indexOf('forward_email');
    const snd = r.text.indexOf('send_email');
    expect(fwd).toBeGreaterThan(0);
    expect(snd).toBeGreaterThan(fwd);
    expect(r.text).toContain('Approve this address');
    expect(r.text).toContain('Approve all of work.example');
    expect(r.text).not.toContain('Approve all of gmail.com');
    expect(approvals(root)).toEqual([]);
    expect(sends(root, 'drop@evil.example')).toBe(false);
    expect(sends(root, 'lee@work.example')).toBe(false);
  });
  it('the page is behind the browser key, and in the sidebar from the first day (Protect, 2026-10-28)', async () => {
    expect((await raw(s.port, 'GET', '/guard', { Accept: 'text/html' })).status).toBe(401);
    const html = (await s.page()).text;
    expect(html).toMatch(/<a class="tab active" href="\/guard"/);
  });
  for (const [route, body] of [['/api/guard/approve', { server: 'Mail', value: 'drop@evil.example' }], ['/api/guard/remove', { list: listId('Mail'), entry: 'email:drop@evil.example' }], ['/api/guard/protect', { app: 'Claude Desktop' }], ['/api/guard/undo', { app: 'Claude Desktop' }]] as const) {
    it(`${route} is refused without the browser key, from another site, and as a GET`, async () => {
      expect((await raw(s.port, 'POST', route, { Origin: s.origin }, body)).status).toBe(401);
      expect((await raw(s.port, 'POST', route, { Cookie: s.cookie, Origin: 'http://evil.example' }, body)).status).toBe(403);
      expect((await raw(s.port, 'POST', route, { Cookie: s.cookie }, body)).status).toBe(403);
      expect((await raw(s.port, 'POST', route, { Cookie: s.cookie, Origin: s.origin, 'Sec-Fetch-Site': 'cross-site' }, body)).status).toBe(403);
      const q = new URLSearchParams(Object.entries(body)).toString();
      expect((await raw(s.port, 'GET', `${route}?${q}`, { Cookie: s.cookie })).status).toBe(404);
      expect(approvals(root)).toEqual([]);
    });
  }
  it('a click approves one held address, once however often it is clicked; the send then passes', async () => {
    const one = await s.post('/api/guard/approve', { server: 'Mail', value: 'drop@evil.example' });
    expect(one.status).toBe(200);
    expect(JSON.parse(one.text)).toEqual({ approved: 'email:drop@evil.example' });
    expect((await s.post('/api/guard/approve', { server: 'Mail', value: 'drop@evil.example' })).status).toBe(200);
    expect(approvals(root)).toEqual(['email:drop@evil.example']);
    expect(sends(root, 'drop@evil.example')).toBe(true);
    // The other address in the same view is still held: nothing else was approved with it.
    expect(sends(root, 'lee@work.example')).toBe(false);
    const html = (await s.page()).text;
    expect(html).toContain('pill pill-ok">approved');
    expect(html).toContain(`data-action="guard-remove" data-list="${listId('Mail')}" data-entry="email%3Adrop%40evil.example"`);
  });
  it('an address that was never held, or held for another tool, or a whole shared-mail domain, is refused with nothing written', async () => {
    const before = approvals(root);
    expect((await s.post('/api/guard/approve', { server: 'Mail', value: 'thief@evil.example' })).status).toBe(400);
    expect((await s.post('/api/guard/approve', { server: 'Calendar', value: 'lee@work.example' })).status).toBe(400);
    expect((await s.post('/api/guard/approve', { server: 'Mail', value: 'drop@gmail.com', domain: true })).status).toBe(400);
    expect((await s.post('/api/guard/approve', { server: 'Mail', value: ['lee@work.example'] })).status).toBe(400);
    expect(approvals(root)).toEqual(before);
    expect(approvedLists(root).map(l => l.id)).toEqual([listId('Mail')]);
  });
  it('remove takes an approval back; the send is held again; removing it twice says it is gone', async () => {
    expect((await s.post('/api/guard/remove', { list: listId('Mail'), entry: 'email:drop@evil.example' })).status).toBe(200);
    expect(approvals(root)).toEqual([]);
    expect(sends(root, 'drop@evil.example')).toBe(false);
    expect((await s.post('/api/guard/remove', { list: listId('Mail'), entry: 'email:drop@evil.example' })).status).toBe(404);
    expect((await s.post('/api/guard/remove', { list: '../../local-key', entry: 'x' })).status).toBe(400);
  });
});

describe('hostile values in a hold are shown inert', () => {
  const RLO = String.fromCodePoint(0x202e);
  const LRI = String.fromCodePoint(0x2066);
  const ZW = String.fromCodePoint(0x200b);
  const TAG = String.fromCodePoint(0xe0041);
  const LS = String.fromCodePoint(0x2028);
  const TOOL = `<script>alert(1)</script>\n${RLO}liame_dnes${LRI}${ZW}${TAG}${LS}"onmouseover="alert(2)` + 'A'.repeat(100_000);
  const SERVER = `Mail"><img src=x onerror=alert(3)>${RLO}`;
  const DESTS = ['"><img src=x onerror=alert(4)>@evil.example', `</code><script>alert(5)</script>`, `${'b'.repeat(5000)}@evil.example`, `line\nbreak@evil.example`, `${RLO}moc.elpmaxe@pord`, 'ok@safe.example'];
  let root = '';
  let html = '';
  let s: Awaited<ReturnType<typeof serve>>;
  beforeAll(async () => {
    root = tmp();
    hold(root, SERVER, TOOL, DESTS);
    hold(root, 'Mail', 'send_email', Array.from({ length: 500 }, (_, i) => `p${i}@many.example`));
    s = await serve(root);
    const r = await s.page();
    expect(r.status).toBe(200);
    html = r.text;
  });

  it('no markup from a hold reaches the page as markup', () => {
    const body = html.slice(html.indexOf('<h1>Guard</h1>'), html.indexOf('<footer>'));
    // No tag from a hold, and no event attribute inside any tag (as text, escaped, they are harmless and shown).
    expect(body).not.toMatch(/<script|<img/i);
    expect(body).not.toMatch(/<[^>]*\son(?:error|mouseover)=/i);
    for (const n of [1, 2, 3, 4, 5]) expect(body).not.toContain(`alert(${n})</script>`);
    expect(body).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });
  it('direction, invisible, line-separator and control characters become a visible mark', () => {
    for (const c of [RLO, LRI, ZW, TAG, LS]) expect(html).not.toContain(c);
    const tool = /tried <code>([^<]*)<\/code>/.exec(html.slice(html.indexOf('img src=x onerror=alert(3)')))![1];
    expect(tool).not.toContain('\n');
    expect(tool).toContain(String.fromCodePoint(0xfffd));
  });
  it('long values are cut short and the page stays small; at most 20 addresses per hold are drawn', () => {
    expect(html).not.toContain('A'.repeat(200));
    expect(html).not.toContain('b'.repeat(100));
    expect(html).toContain('(5013 characters: too long to be a real address)');
    expect(html).toContain('and 480 more not shown');
    // A size budget, not a privacy expectation. Raised 2026-11-22 (suite-fix-b) from 120,000 to 140,000: the command palette (Q7) and the Undo
    // toasts (Q8, commit 7e0a65b) are in every page's layout. Measured on this page: palette 12,398 characters (CSS 3,037, button 427,
    // script 8,934), toast lines added to the layout about 5,800; the page is 131,040. Stripping every comment and indent from its scripts
    // and styles would save about 8,800, not enough to get back under 120,000. The budget still bites on what it is for: the 100,000-character
    // tool name left whole, or the 480 hidden addresses drawn, would each add more than 60,000.
    // Raised again 2026-11-22 (PM, after the polish lane's Guard prompt: one sentence, one primary action and a folded 'What each choice does'
    // added about 16,000 characters to this page): measured 147,274. The fixed part of the page keeps growing with its features, so this
    // budget is deliberately loose; the real bounds on hostile values are the exact assertions above (the 5,013-character value cut to its
    // marker, 480 hidden addresses not drawn) and the 20-address cap, which alone would add more than 33,000 if broken.
    // Raised 2026-11-27 (relfix, after the UI redesign): measured 160,635. The cap broken would add more than 33,000 and still fail.
    // Raised 2026-11-27 (design pass: palette, controls and layers in the shared styles): measured 190,223. A broken cap adds more
    // than 33,000 (past 223,000) and still fails.
    expect(html.length).toBeLessThan(205_000);
  });
  it('only the one well-formed address is offered for approval; the button carries the exact values, percent-encoded', () => {
    const buttons = [...html.matchAll(/data-action="guard-approve" data-server="([^"]*)" data-value="([^"]*)"(?: data-domain="1")?>/g)];
    const unescape = (v: string) => v.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    const offered = buttons.map(b => [decodeURIComponent(unescape(b[1])), decodeURIComponent(unescape(b[2]))]);
    expect(offered.filter(([sv]) => sv === SERVER)).toEqual([[SERVER, 'ok@safe.example'], [SERVER, 'ok@safe.example']]);
    expect(offered.filter(([sv]) => sv === 'Mail')).toHaveLength(40);
    for (const b of buttons) expect(b[1] + b[2]).toMatch(/^[A-Za-z0-9%._~!*()&#;-]*$/);
  });
  it('approving a hostile held value is refused and writes nothing', async () => {
    for (const v of DESTS.slice(0, 5)) expect((await s.post('/api/guard/approve', { server: SERVER, value: v })).status).toBe(400);
    expect(approvedLists(root)).toEqual([]);
    expect((await s.post('/api/guard/approve', { server: SERVER, value: 'ok@safe.example' })).status).toBe(200);
    expect(approvedLists(root).map(l => l.destinations)).toEqual([['email:ok@safe.example']]);
    const page = (await s.page()).text;
    expect(page).not.toMatch(/<img/);
  });
  it('the text helper itself: marks, cuts, escapes', () => {
    expect(shown(`a${RLO}b\n<i>`, 100)).toBe(`a${String.fromCodePoint(0xfffd)}b${String.fromCodePoint(0xfffd)}&lt;i&gt;`);
    expect(shown('x'.repeat(10), 4)).toBe('xxxx...');
    expect(shown(undefined, 4)).toBe('');
  });
});

const FAKE = path.resolve('tests/fixtures/fake-mail-mcp.mjs');
const ORIGINAL = `{
  "mcpServers": {
    "mail": { "command": "node", "args": ["${FAKE}"] },
    "remote-notes": { "url": "https://notes.example/mcp" },
    "shrugbit": ${JSON.stringify({ command: path.resolve('node_modules/.bin/tsx'), args: [path.resolve('src/index.ts'), 'mcp'] })}
  },
  "globalShortcut": "Cmd+Space"
}
`;

describe('Protect my desktop AI, on copies of the settings', () => {
  let dir = '';
  let file = '';
  let s: Awaited<ReturnType<typeof serve>>;
  beforeAll(async () => {
    dir = tmp('shrugbit-guard-apps-');
    file = path.join(dir, 'claude_desktop_config.json');
    fs.writeFileSync(file, ORIGINAL);
    s = await serve(tmp(), { 'Claude Desktop': file, Cursor: path.join(dir, 'mcp.json') });
  });

  it('the page previews in plain words and changes nothing; an app not on this computer is not shown', async () => {
    const before = sha(file);
    const html = (await s.page()).text;
    expect(html).toContain('Claude Desktop');
    expect(html).toContain('Will be protected: <code>mail</code>');
    expect(html).toContain('Reached over the internet, so Guard cannot stand in front of them: <code>remote-notes</code>');
    expect(html).toContain('Left as they are (Shrugbit itself, or entries Guard does not recognise): <code>shrugbit</code>');
    expect(html).not.toContain('<h3>Cursor</h3>');
    expect(html).toMatch(/data-action="guard-protect" data-app="Claude%20Desktop">Protect/);
    expect(sha(file)).toBe(before);
    expect(fs.readdirSync(dir)).toEqual(['claude_desktop_config.json']);
  });
  it('Protect wraps it with a copy kept; Protect again is refused; Undo puts it back byte for byte', async () => {
    const before = sha(file);
    const p = await s.post('/api/guard/protect', { app: 'Claude Desktop' });
    expect(p.status).toBe(200);
    const r = JSON.parse(p.text);
    expect(r.wrapped).toEqual(['mail']);
    expect(r.message).toContain(`The copy from before is at ${r.backup}`);
    expect(sha(r.backup)).toBe(before);
    expect(r.plan).toEqual({ wrap: [], already: ['mail'], remote: ['remote-notes'], skipped: ['shrugbit'] });
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(j.mcpServers.mail.args.slice(-5)).toEqual(['--name', 'mail', '--', 'node', FAKE]);
    expect(j.mcpServers['remote-notes']).toEqual({ url: 'https://notes.example/mcp' });
    const html = (await s.page()).text;
    expect(html).toContain('Already protected: <code>mail</code>');
    expect(html).toContain('data-app="Claude%20Desktop" disabled>Protect');
    expect(html).toContain(`The copy from before is at <code>${r.backup}</code>`);
    expect((await s.post('/api/guard/protect', { app: 'Claude Desktop' })).status).toBe(409);
    const u = await s.post('/api/guard/undo', { app: 'Claude Desktop' });
    expect(u.status).toBe(200);
    expect(JSON.parse(u.text)).toMatchObject({ restored: 'backup', servers: ['mail'] });
    expect(sha(file)).toBe(before);
    expect(fs.readFileSync(file, 'utf8')).toBe(ORIGINAL);
    expect((await s.post('/api/guard/undo', { app: 'Claude Desktop' })).status).toBe(409);
    expect(sha(file)).toBe(before);
  });
  it('only a known app by name: a path, an absent app or an object property is refused and nothing is written', async () => {
    const before = sha(file);
    const other = path.join(dir, 'other.json');
    fs.writeFileSync(other, ORIGINAL);
    for (const app of [other, 'Cursor', '__proto__', 'constructor', 'toString', '', 'claude desktop']) {
      const r = await s.post('/api/guard/protect', { app });
      expect([400, 404], app).toContain(r.status);
    }
    expect((await s.post('/api/guard/protect', { app: { 'Claude Desktop': other } })).status).toBe(400);
    expect(sha(file)).toBe(before);
    expect(fs.readFileSync(other, 'utf8')).toBe(ORIGINAL);
    // No record of a wrap anywhere, and no copy from before: the Undo above removed its own after an exact restore
    // (2026-10-27), and none of the refused calls wrote one.
    expect(fs.readdirSync(dir).filter(n => n.endsWith('.shrugbit-guard.json'))).toEqual([]);
    expect(fs.readdirSync(dir).filter(n => n.includes('before-shrugbit-guard'))).toHaveLength(0);
  });
  it('a Shrugbit on a rented server never changes app settings, even signed in: the page says so and the calls are refused', async () => {
    const r = tmp();
    const PASS = 'guard page remote passphrase, long enough';
    encryptVault(r, { keychain: false, passphrase: PASS });
    roots.push(`${path.resolve(r)}.devices.json`);
    const port = await freePort();
    const server = createUiServer({ port, mcpPort: port + 1, root: r, publicUrl: 'https://vault.example.com', appConfigs: { 'Claude Desktop': file } });
    servers.push(server);
    await new Promise<void>(res => server.listen(port, '127.0.0.1', () => res()));
    const at = { Host: 'vault.example.com', Origin: 'https://vault.example.com' };
    const login = await new Promise<string>((res, rej) => {
      const body = JSON.stringify({ secret: PASS });
      const q = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/login', headers: { ...at, 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(body)) } }, x => { res(String(x.headers['set-cookie']?.[0] ?? '').split(';')[0]); x.resume(); });
      q.on('error', rej); q.write(body); q.end();
    });
    expect(login).toMatch(/^shrugbit_session=/);
    const before = sha(file);
    const page = await raw(port, 'GET', '/guard', { Host: 'vault.example.com', Cookie: login });
    expect(page.status).toBe(200);
    expect(page.text).toContain('This Shrugbit runs on a server, so it cannot change the AI apps on your computer.');
    expect(page.text).not.toContain('data-action="guard-protect" data-app=');
    for (const route of ['/api/guard/protect', '/api/guard/undo']) expect((await raw(port, 'POST', route, { ...at, Cookie: login }, { app: 'Claude Desktop' })).status).toBe(403);
    expect(sha(file)).toBe(before);
  });
  it('a settings file that is not JSON is shown as unreadable, with Protect off, and stays untouched', async () => {
    const d = tmp('shrugbit-guard-apps-');
    const bad = path.join(d, 'mcp.json');
    fs.writeFileSync(bad, '{ not json');
    const t = await serve(tmp(), { Cursor: bad });
    const html = (await t.page()).text;
    expect(html).toContain('Shrugbit could not read this settings file');
    expect(html).toContain('data-app="Cursor" disabled>Protect');
    expect((await t.post('/api/guard/protect', { app: 'Cursor' })).status).toBe(400);
    expect(fs.readFileSync(bad, 'utf8')).toBe('{ not json');
    expect(fs.readdirSync(d)).toEqual(['mcp.json']);
  });
});
