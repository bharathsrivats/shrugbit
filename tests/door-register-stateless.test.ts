// Night audit A-3 (2026-11-28): inside the person's 15-minute window a stranger made 30 registrations at the phone door's /oauth/register
// and the person's own app was then refused for an hour. Registrations now store nothing: the door answers with a client id signed by
// the open window's key, and the client is written only at a successful approval (pairing code and passphrase).
// Everything goes through the real public door (createPublicEntry) on 127.0.0.1 with the public Host. Made-up data only.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { createHash, randomBytes } from 'node:crypto';
import { addItem } from '../src/context/vault.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { Codes, resolveClient, s256 } from '../src/connect/oauth.js';
import { createMcpHttpServer } from '../src/connect/mcp-http.js';
import { Sessions, TrustedDevices } from '../src/secure/session.js';
import { ConnectionWindow, WINDOW_MS } from '../src/phone/window.js';
import { createPublicEntry } from '../src/phone/public-entry.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-door-register-'));
const NAME = 'shrugbit-qq7.tailbbbb.ts.net';
const PUBLIC = `https://${NAME}`;
const PASS = 'made up passphrase for the stateless register test';
const OWNER_CB = 'https://owner-app.example.test/cb';
const STRANGER_CB = 'https://stranger.example.net/cb';
let clock = Date.now();
const win = new ConnectionWindow(() => clock);
let entry: http.Server;
let mcp: http.Server;
let port = 0;

function req(method: string, p: string, body?: unknown, extra: Record<string, string> = {}, form?: Record<string, string>): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const b = form ? new URLSearchParams(form).toString() : body === undefined ? undefined : JSON.stringify(body);
    const headers: Record<string, string> = { Host: NAME, ...extra };
    if (b) { headers['Content-Type'] = form ? 'application/x-www-form-urlencoded' : 'application/json'; headers['Content-Length'] = String(Buffer.byteLength(b)); }
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers }, res => { let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, text: t })); });
    r.on('error', reject); if (b) r.write(b); r.end();
  });
}

/** Every file under the vault folder, by path and content: equal before and after means nothing was written. */
function tree(dir = root): string {
  const h = createHash('sha256');
  const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else { h.update(path.relative(root, f)); h.update('\0'); h.update(fs.readFileSync(f)); h.update('\0'); } } };
  walk(dir);
  return h.digest('hex');
}

const register = (name: string, cb: string) => req('POST', '/oauth/register', { client_name: name, redirect_uris: [cb] });
const query = (clientId: string, cb: string, challenge: string) => ({ response_type: 'code', client_id: clientId, redirect_uri: cb, code_challenge: challenge, code_challenge_method: 'S256', state: 'st', resource: `${PUBLIC}/mcp` });
const authorize = (q: Record<string, string>) => req('GET', `/oauth/authorize?${new URLSearchParams(q)}`);
const decide = (q: Record<string, string>, pair: string) => req('POST', '/oauth/authorize/decide', { ...q, allow: true, preset: 'assistant', secret: PASS, pair }, { Origin: PUBLIC });

beforeAll(async () => {
  process.env.SHRUGBIT_HOME = root;
  addItem({ kind: 'note', text: 'Made-up line for the stateless register test.', share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: PASS });
  mcp = createMcpHttpServer({ port: 0, root, publicUrl: PUBLIC });
  entry = createPublicEntry({ root, publicUrl: PUBLIC, window: win, mcp, limiter: new Sessions(), devices: new TrustedDevices(`${root}.dev.json`), codes: new Codes(), probe: () => null, now: () => clock });
  await new Promise<void>(r => entry.listen(0, '127.0.0.1', () => r()));
  port = (entry.address() as net.AddressInfo).port;
});
afterAll(() => { entry?.close(); mcp?.close(); fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(`${root}.dev.json`, { force: true }); });

describe('A-3: a stranger cannot block the person\'s own app by registering', () => {
  it('40 stranger registrations in the window store nothing; the person\'s app then registers, signs in and gets its tokens', async () => {
    win.open();
    const before = tree();
    const strangers: string[] = [];
    for (let i = 0; i < 40; i++) {
      const r = await register(`Junk app ${i}`, STRANGER_CB);
      expect(r.status, `stranger registration ${i + 1}`).toBe(201);
      strangers.push(JSON.parse(r.text).client_id);
    }
    // The person's own registration straight after (it was 429 for an hour before the fix).
    const own = await register('Made-up Owner App', OWNER_CB);
    expect(own.status).toBe(201);
    const ownId: string = JSON.parse(own.text).client_id;
    expect(JSON.parse(own.text).client_name).toBe('Made-up Owner App');
    expect(JSON.parse(own.text).redirect_uris).toEqual([OWNER_CB]);
    const verifier = randomBytes(32).toString('base64url');
    const q = query(ownId, OWNER_CB, s256(verifier));
    const page = await authorize(q);
    expect(page.status).toBe(200);
    expect(page.text).toContain('Made-up Owner App');
    // Nothing written by 41 registrations and an approval page: not the sign-in file, not anything else in the vault folder.
    expect(tree()).toBe(before);
    for (const id of [...strangers.slice(0, 3), ownId]) expect(await resolveClient(id, root), id).toBeNull();
    const d = await decide(q, win.code());
    expect(d.status).toBe(200);
    const code = new URL(JSON.parse(d.text).redirect).searchParams.get('code');
    expect(code).toBeTruthy();
    expect(win.isOpen()).toBe(false);
    // Saved only now, after the pairing code and the passphrase; no stranger's registration was.
    expect((await resolveClient(ownId, root))?.client_name).toBe('Made-up Owner App');
    for (const id of strangers) expect(await resolveClient(id, root)).toBeNull();
    const tok = await req('POST', '/oauth/token', undefined, {}, { grant_type: 'authorization_code', code: code!, client_id: ownId, redirect_uri: OWNER_CB, code_verifier: verifier, resource: `${PUBLIC}/mcp` });
    expect(tok.status).toBe(200);
    const t = JSON.parse(tok.text);
    expect(t.access_token).toMatch(/^sbo_/);
    // And it renews after the window has closed.
    const again = await req('POST', '/oauth/token', undefined, {}, { grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: ownId });
    expect(again.status).toBe(200);
  });
});

describe('A-3: a registration dies with its window', () => {
  it('an id from a window that was closed, or that ran out, is refused at the page and at approval, even after a new press', async () => {
    for (const end of ['closed', 'expired'] as const) {
      win.open();
      const r = await register('Made-up Late App', OWNER_CB);
      expect(r.status).toBe(201);
      const id: string = JSON.parse(r.text).client_id;
      const q = query(id, OWNER_CB, s256(randomBytes(32).toString('base64url')));
      expect((await authorize(q)).status, `${end}: inside its window`).toBe(200);
      if (end === 'closed') win.close('closed'); else clock += WINDOW_MS + 1;
      expect(win.isOpen()).toBe(false);
      win.open();
      const page = await authorize(q);
      expect(page.status, `${end}: page in the next window`).toBe(400);
      expect(page.text).toContain('not registered');
      const d = await decide(q, win.code());
      expect(d.status, `${end}: approval in the next window`).toBe(400);
      expect(await resolveClient(id, root)).toBeNull();
      win.close('closed');
    }
  });

  it('after the window closes, registration itself is refused', async () => {
    win.close('closed');
    expect((await register('Made-up App', OWNER_CB)).status).toBe(403);
  });
});

describe('A-3: a forged id is refused', () => {
  it('a changed signature, a changed name or return address, another window, junk and an unknown stored-form id: all refused', async () => {
    win.open();
    const r = await register('Made-up Real App', OWNER_CB);
    const id: string = JSON.parse(r.text).client_id;
    const [prefix, wid, payload, sig] = id.split('.');
    expect(prefix).toBe('p');
    const flip = (s: string) => (s[0] === 'A' ? 'B' : 'A') + s.slice(1);
    const otherPayload = Buffer.from(JSON.stringify(['Made-up Real App', [STRANGER_CB], 0])).toString('base64url');
    const forged = [
      `p.${wid}.${payload}.${flip(sig)}`,
      `p.${wid}.${otherPayload}.${sig}`,
      `p.${flip(wid)}.${payload}.${sig}`,
      `p.${wid}.${payload}`,
      'p.x.y.z',
      `c_${randomBytes(18).toString('base64url')}`,
    ];
    for (const f of forged) {
      const cb = f.includes(otherPayload) ? STRANGER_CB : OWNER_CB;
      const q = query(f, cb, s256(randomBytes(32).toString('base64url')));
      expect((await authorize(q)).status, f).toBe(400);
      expect((await decide(q, win.code())).status, f).toBe(400);
    }
    // The real one still works in its window, and asking to come back to another address is refused.
    expect((await authorize(query(id, OWNER_CB, s256(randomBytes(32).toString('base64url'))))).status).toBe(200);
    expect((await authorize(query(id, STRANGER_CB, s256(randomBytes(32).toString('base64url'))))).status).toBe(400);
    win.close('closed');
  });
});
