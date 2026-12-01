// Face ID on the phone (src/phone/faceid.ts, 2026-11-20): approving a new app with a passkey instead of typing the passphrase.
// The passkey here is a real one in software (tests/helpers/soft-passkey.ts): real keys, real signatures, the bytes a browser sends.
// Everything goes through the real public door (createPublicEntry) and the real Mac pages (createUiServer), never the function alone.
//
// The matrix, one cell each:
//   setup (phone side): no setup waiting; wrong code; five wrong codes burn it; the right code after that; wrong address, wrong origin, no
//     user verification, replayed challenge, expired code, cross-origin POST; the fifth phone; a damaged list
//   setup (Mac side): not ready; wrong passphrase; right passphrase; removing; cancelling; the access log lines
//   approving: Face ID approves with no passphrase; and refused: a replayed answer, another address, another origin, no user verification,
//     a counter going backwards or standing still after use, a removed passkey, a closed window, a locked vault, a challenge made for another
//     request, an expired challenge, a bad signature, another key, a passkey made for an earlier address, a missing pairing code, a missing
//     answer; refusals count like wrong passphrases (same pause); after a refusal the passphrase still works; the log lines
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { encryptVault, lock, unlockForChanges, vaultStatus } from '../src/secure/vault-fs.js';
import { readAccess } from '../src/connect/ledger.js';
import { Codes, s256 } from '../src/connect/oauth.js';
import { createMcpHttpServer } from '../src/connect/mcp-http.js';
import { resetRateLimits } from '../src/connect/mcp.js';
import { Sessions, TrustedDevices } from '../src/secure/session.js';
import { createUiServer } from '../src/server.js';
import { readLocalKey, localCookieName } from '../src/secure/local-key.js';
import { PhoneMode, markerFile } from '../src/phone/controller.js';
import { FACEID_BEGINS_PER_MINUTE, createPublicEntry, PUBLIC_ROUTES } from '../src/phone/public-entry.js';
import { CHALLENGE_MS, ENROLL_MS, MAX_PHONE_PASSKEYS, faceidFile } from '../src/phone/faceid.js';
import { SoftPasskey, FLAGS } from './helpers/soft-passkey.js';
import { renderConsent } from '../src/ui/oauth.js';
import { PRESETS } from '../src/connect/presets.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-phone-faceid-'));
const PASS = 'copper lantern orbit meadow sixty';
const NAME = 'shrugbit-k3f9q2.tail1234.ts.net';
const PUBLIC = `https://${NAME}`;
const RESOURCE = `${PUBLIC}/mcp`;
const CB = 'https://claude.ai/api/mcp/auth_callback';
let clock = 1_800_000_000_000;
const now = () => clock;
const pm = new PhoneMode(root, { tailscale: null, caffeinate: null, now }) as any;
let entry: http.Server;
let port = 0;
let ui: http.Server;
let uiPort = 0;
let uiCookie = '';
let logBase = 0;
const events: Array<{ kind: string; app?: string; phone?: string }> = [];

const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
type Res = { status: number; headers: http.IncomingHttpHeaders; text: string; json: () => any };
function req(method: string, p: string, o: { to?: number; host?: string; body?: unknown; origin?: string; cookie?: string } = {}): Promise<Res> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { Host: o.host ?? NAME, 'X-Forwarded-For': '203.0.113.7', 'X-Forwarded-Proto': 'https' };
    if (o.origin) headers.Origin = o.origin;
    if (o.cookie) headers.Cookie = o.cookie;
    let body: string | undefined;
    if (o.body !== undefined) { body = JSON.stringify(o.body); headers['Content-Type'] = 'application/json'; headers['Content-Length'] = String(Buffer.byteLength(body)); }
    const r = http.request({ host: '127.0.0.1', port: o.to ?? port, method, path: p, headers }, res => {
      let t = '';
      res.setEncoding('utf8');
      res.on('data', c => { t += c; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text: t, json: () => JSON.parse(t) }));
    });
    r.on('error', reject);
    if (body !== undefined) r.write(body);
    r.end();
  });
}
/** A POST from the phone's page: its own address as the Origin. `origin: ''` sends none. */
const door = (p: string, body: unknown, origin = PUBLIC) => req('POST', p, { body, origin });
const mac = (p: string, body: Record<string, unknown> = {}) => req('POST', p, { to: uiPort, host: `127.0.0.1:${uiPort}`, origin: `http://127.0.0.1:${uiPort}`, cookie: uiCookie, body });
const phoneKey = () => new SoftPasskey(NAME);

async function startEntry(withFaceId = true): Promise<void> {
  const mcp = createMcpHttpServer({ port: 0, root, publicUrl: PUBLIC });
  entry = createPublicEntry({ root, publicUrl: PUBLIC, window: pm.window, mcp, limiter: new Sessions(), devices: new TrustedDevices(`${path.resolve(root)}.phone-devices.json`), codes: new Codes(), probe: () => null, now, onEvent: e => { events.push(e); pm.doorEvent(e); }, ...(withFaceId ? { faceid: pm.faceid } : {}) });
  await new Promise<void>(r => entry.listen(0, '127.0.0.1', () => r()));
  port = (entry.address() as net.AddressInfo).port;
}

beforeAll(async () => {
  resetRateLimits();
  encryptVault(root, { keychain: false, passphrase: PASS });
  uiPort = await freePort();
  ui = createUiServer({ port: uiPort, mcpPort: await freePort(), root, localAuth: true, phone: pm });
  await new Promise<void>(r => ui.listen(uiPort, '127.0.0.1', () => r()));
  uiCookie = `${localCookieName(uiPort)}=${readLocalKey(root)}`;
}, 120_000);
afterAll(() => { entry?.close(); ui?.close(); fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(markerFile(root), { force: true }); });

/** A clean start for each cell: a new door, no passkeys, the window shut, phone access shown as Ready at the public address. */
async function fresh(): Promise<void> {
  entry?.close();
  fs.rmSync(faceidFile(root), { force: true });
  events.length = 0;
  for (const s of pm.guessLog.values()) if (s.timer) clearTimeout(s.timer);
  pm.guessLog.clear();
  pm.faceid.reset();
  pm.faceid.setOrigin(PUBLIC);
  pm.state = 'ready';
  pm.url = PUBLIC;
  pm.window.close('closed');
  if (vaultStatus(root).encrypted && !vaultStatus(root).unlocked) expect(unlockForChanges(root, PASS)).toBe(true);
  logBase = readAccess(root, 100_000).length;
  await startEntry();
}
afterEach(() => { pm.faceid.reset(); });

/** The whole setup as the person does it: the setup code from the Mac, then the phone's browser makes the passkey. */
async function enroll(key: SoftPasskey, name = 'Test iPhone', over: { origin?: string; rpId?: string; flags?: number } = {}): Promise<Res> {
  const made = pm.faceid.startEnroll(name);
  const b = (await door('/oauth/faceid/enroll/begin', { code: made.code })).json();
  return door('/oauth/faceid/enroll/finish', { code: made.code, challenge: b.challenge, ...key.create(b.challenge, over) });
}
const stored = () => { try { return JSON.parse(fs.readFileSync(faceidFile(root), 'utf8')).passkeys as Array<Record<string, any>>; } catch { return []; } };

// ---- approving ----
const pair = () => { const v = randomBytes(32).toString('base64url'); return { verifier: v, challenge: s256(v) }; };
async function register(): Promise<string> {
  const r = await req('POST', '/oauth/register', { body: { client_name: 'Claude', redirect_uris: [CB] } });
  expect(r.status, r.text).toBe(201);
  return r.json().client_id;
}
let n = 0;
/** One app asking to connect: its request, as the approval page holds it. */
async function request(): Promise<Record<string, string>> {
  return { response_type: 'code', client_id: await register(), redirect_uri: CB, code_challenge: pair().challenge, code_challenge_method: 'S256', state: `st-${++n}`, resource: RESOURCE };
}
const begin = (q: Record<string, string>) => door('/oauth/faceid/begin', q);
const decide = (q: Record<string, string>, extra: Record<string, unknown>) => door('/oauth/authorize/decide', { ...q, allow: true, preset: 'assistant', pair: pm.window.code(), ...extra });
type Over = Parameters<SoftPasskey['get']>[1];
/** Face ID as the page does it: a challenge for this request, the phone's answer, and the decision (no passphrase sent). */
async function approve(key: SoftPasskey, q: Record<string, string>, over: Over = {}, pairing?: string): Promise<Res> {
  const b = await begin(q);
  expect(b.status, b.text).toBe(200);
  const a = key.get(b.json().challenge, over);
  return decide(q, { faceid: a, ...(pairing !== undefined ? { pair: pairing } : {}) });
}
const open = () => { pm.window.open(); };
/**
 * No usable Face ID for this address: the begin step answers exactly as when there is one (green audit G-2, 2026-11-28: 200, one shape,
 * no passkey ids), and an answer to its challenge is refused, because that challenge was kept nowhere.
 */
async function expectNoFaceId(q: Record<string, string>): Promise<void> {
  const b = await begin(q);
  expect(b.status, b.text).toBe(200);
  expect(Object.keys(b.json()).sort()).toEqual(['allow', 'challenge', 'rpId']);
  expect(b.json().allow).toEqual([]);
  const key = phoneKey();
  key.counter = 1;
  const d = await decide(q, { faceid: key.get(b.json().challenge, { counter: 1 }) });
  expect(d.status).toBe(401);
  expect(d.text).not.toContain('code=');
}
async function ready(): Promise<{ key: SoftPasskey; q: Record<string, string> }> {
  await fresh();
  const key = phoneKey();
  const e = await enroll(key);
  expect(e.status, e.text).toBe(200);
  open();
  return { key, q: await request() };
}
/** The log lines written since this cell began (newest first). */
const lines = (re: RegExp) => { const all = readAccess(root, 100_000); return all.slice(0, all.length - logBase).filter((l: any) => re.test(String(l.action))); };

describe('setting up Face ID for a phone', () => {
  it('with no setup waiting, the phone page says where to start and the calls are refused', async () => {
    await fresh();
    const page = await req('GET', '/oauth/faceid/enroll');
    // Night audit A-2/A-4 (2026-11-27): one page whether or not a setup waits (was 403 "Nothing to set up", which told a stranger the state);
    // it says where to start, and the calls are refused exactly as before.
    expect(page.status).toBe(200);
    expect(page.text).toContain('press <b>Add Face ID for a phone</b> on the Phone page');
    expect((await door('/oauth/faceid/enroll/begin', { code: '12345678' })).status).toBe(403);
    expect(stored()).toHaveLength(0);
  });

  it('a setup code from the Mac, and the phone makes its passkey for the public address', async () => {
    await fresh();
    const made = pm.faceid.startEnroll('My iPhone');
    // Night audit A-2 (2026-11-27): the page never shows the phone's name; the begin step returns it to whoever typed the right code.
    expect((await req('GET', '/oauth/faceid/enroll')).text).not.toContain('My iPhone');
    expect(made.code).toMatch(/^\d{8}$/);
    const key = phoneKey();
    const b = await door('/oauth/faceid/enroll/begin', { code: made.code.slice(0, 4) + ' ' + made.code.slice(4) });
    expect(b.status, b.text).toBe(200);
    expect(b.json().rpId).toBe(NAME);
    expect(b.json().name).toBe('My iPhone');
    const f = await door('/oauth/faceid/enroll/finish', { code: made.code, challenge: b.json().challenge, ...key.create(b.json().challenge) });
    expect(f.status, f.text).toBe(200);
    const kept = stored();
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ name: 'My iPhone', rpId: NAME, counter: 0, lastUsed: null });
    // Only public things are kept.
    expect(Object.keys(kept[0]).sort()).toEqual(['counter', 'created', 'id', 'jwk', 'lastUsed', 'name', 'rpId']);
    expect(Object.keys(kept[0].jwk).sort()).toEqual(['crv', 'kty', 'x', 'y']);
    // The code is used up.
    expect((await door('/oauth/faceid/enroll/begin', { code: made.code })).status).toBe(403);
    expect(pm.faceid.view().enrolling).toBeNull();
  });

  it('a wrong code is refused; five wrong codes burn the setup, and then the right one is refused too', async () => {
    await fresh();
    const made = pm.faceid.startEnroll('Phone');
    const wrong = made.code === '00000000' ? '11111111' : '00000000';
    for (let i = 0; i < 4; i++) expect((await door('/oauth/faceid/enroll/begin', { code: wrong })).status).toBe(403);
    expect(pm.faceid.view().enrolling).not.toBeNull();
    expect((await door('/oauth/faceid/enroll/begin', { code: wrong })).status).toBe(403);
    expect(pm.faceid.view().enrolling).toBeNull();
    expect((await door('/oauth/faceid/enroll/begin', { code: made.code })).status).toBe(403);
    expect(lines(/Face ID setup code was used up/).length).toBe(1);
  });

  it('refuses an answer made for another address, from another origin, without user verification, or of the wrong kind; nothing is kept', async () => {
    await fresh();
    for (const over of [{ rpId: 'evil.example.com' }, { origin: 'https://evil.example.com' }, { flags: FLAGS.UP | FLAGS.AT }, { flags: FLAGS.UV | FLAGS.AT }, { type: 'webauthn.get' }]) {
      const r = await enroll(phoneKey(), 'Bad', over as any);
      expect(r.status, JSON.stringify(over)).toBe(400);
      expect(stored(), JSON.stringify(over)).toHaveLength(0);
    }
  });

  it('a replayed setup answer, a setup answer for another challenge, and a code that has expired are refused', async () => {
    await fresh();
    const key = phoneKey();
    const made = pm.faceid.startEnroll('Phone');
    const b = (await door('/oauth/faceid/enroll/begin', { code: made.code })).json();
    const answer = { code: made.code, challenge: b.challenge, ...key.create(b.challenge) };
    expect((await door('/oauth/faceid/enroll/finish', { ...answer, challenge: 'x'.repeat(43) })).status).toBe(400);
    // The wrong challenge used the one made, so a new begin is needed (single use).
    expect((await door('/oauth/faceid/enroll/finish', answer)).status).toBe(400);
    expect(stored()).toHaveLength(0);
    const b2 = (await door('/oauth/faceid/enroll/begin', { code: made.code })).json();
    const ok = { code: made.code, challenge: b2.challenge, ...key.create(b2.challenge) };
    expect((await door('/oauth/faceid/enroll/finish', ok)).status).toBe(200);
    expect((await door('/oauth/faceid/enroll/finish', ok)).status).toBe(403);
    expect(stored()).toHaveLength(1);
    // Expiry.
    const m2 = pm.faceid.startEnroll('Second');
    clock += ENROLL_MS + 1;
    expect((await door('/oauth/faceid/enroll/begin', { code: m2.code })).status).toBe(403);
    // A challenge that is too old.
    const m3 = pm.faceid.startEnroll('Third');
    const b3 = (await door('/oauth/faceid/enroll/begin', { code: m3.code })).json();
    clock += CHALLENGE_MS + 1;
    const k3 = phoneKey();
    expect((await door('/oauth/faceid/enroll/finish', { code: m3.code, challenge: b3.challenge, ...k3.create(b3.challenge) })).status).toBe(400);
    expect(stored()).toHaveLength(1);
  });

  it('a POST from another site is refused, and a locked vault answers nothing', async () => {
    await fresh();
    const made = pm.faceid.startEnroll('Phone');
    expect((await door('/oauth/faceid/enroll/begin', { code: made.code }, 'https://evil.example.com')).status).toBe(403);
    expect((await door('/oauth/faceid/enroll/begin', { code: made.code }, '')).status).toBe(403);
    lock(root);
    expect((await door('/oauth/faceid/enroll/begin', { code: made.code })).status).toBe(503);
    expect(unlockForChanges(root, PASS)).toBe(true);
  });

  it('no more than four phones, no repeated name, and a damaged list adds nothing and honours nothing', async () => {
    await fresh();
    for (let i = 0; i < MAX_PHONE_PASSKEYS; i++) expect((await enroll(phoneKey(), `Phone ${i}`)).status).toBe(200);
    expect(() => pm.faceid.startEnroll('Fifth')).toThrow(/Four phones/);
    fs.rmSync(faceidFile(root));
    expect((await enroll(phoneKey(), 'Same')).status).toBe(200);
    expect(() => pm.faceid.startEnroll('same')).toThrow(/already has Face ID/);
    fs.writeFileSync(faceidFile(root), '{ not json');
    expect(() => pm.faceid.startEnroll('After damage')).toThrow(/cannot read/);
    expect(pm.faceid.view().readable).toBe(false);
    expect(pm.faceid.usable()).toBe(false);
  });
});

describe('the Mac adds and removes a phone, and only the person there can', () => {
  it('is refused while phone access is not ready, without asking for anything', async () => {
    await fresh();
    pm.state = 'off';
    const r = await mac('/api/phone/faceid/enroll', { name: 'Phone', secret: PASS });
    expect(r.status).toBe(409);
    expect(pm.faceid.view().enrolling).toBeNull();
  });

  it('takes the passphrase typed on the Mac: none or a wrong one makes no code', async () => {
    await fresh();
    expect((await mac('/api/phone/faceid/enroll', { name: 'Phone' })).status).toBe(400);
    expect((await mac('/api/phone/faceid/enroll', { name: 'Phone', secret: 'not the passphrase at all' })).status).toBe(401);
    expect(pm.faceid.view().enrolling).toBeNull();
    // From the internet nothing answers there.
    expect((await door('/api/phone/faceid/enroll', { name: 'Phone', secret: PASS })).status).toBe(404);
    const r = await mac('/api/phone/faceid/enroll', { name: 'Phone', secret: PASS });
    expect(r.status, r.text).toBe(200);
    expect(r.json().faceid.enrolling.code).toMatch(/^\d{4} \d{4}$/);
    expect(lines(/Face ID setup code made for a new phone called "Phone"/).length).toBe(1);
  });

  it('the Phone page on the Mac shows the setup code and the address to open on the phone; the phone list shows what was added', async () => {
    await fresh();
    await mac('/api/phone/faceid/enroll', { name: 'Kitchen iPad', secret: PASS });
    const page = await req('GET', '/phone', { to: uiPort, host: `127.0.0.1:${uiPort}`, cookie: uiCookie });
    expect(page.status).toBe(200);
    expect(page.text).toContain('Face ID on your phone');
    expect(page.text).toContain(`${PUBLIC}/oauth/faceid/enroll`);
    expect(page.text).toContain('Kitchen iPad');
    pm.faceid.reset();
    const key = phoneKey();
    expect((await enroll(key, 'Pocket')).status).toBe(200);
    const after = await req('GET', '/phone', { to: uiPort, host: `127.0.0.1:${uiPort}`, cookie: uiCookie });
    expect(after.text).toContain('Pocket');
    expect(after.text).toContain('Remove');
    expect(after.text).toContain('Add Face ID for a phone');
  });

  it('removing takes the passphrase too, writes a line in the log, and the passkey no longer approves', async () => {
    const { key, q } = await ready();
    const id = stored()[0].id;
    expect((await mac('/api/phone/faceid/remove', { id })).status).toBe(400);
    expect((await mac('/api/phone/faceid/remove', { id, secret: 'wrong wrong wrong' })).status).toBe(401);
    expect(stored()).toHaveLength(1);
    expect((await mac('/api/phone/faceid/remove', { id, secret: PASS })).status).toBe(200);
    expect(stored()).toHaveLength(0);
    expect(lines(/Face ID removed for "Test iPhone"/).length).toBe(1);
    expect(lines(/Face ID added for "Test iPhone"/).length).toBe(1);
    await expectNoFaceId(q);
    key.counter = 1;
    const r = await decide(q, { faceid: key.get('A'.repeat(43)) });
    expect(r.status).toBe(401);
    expect((await mac('/api/phone/faceid/remove', { id, secret: PASS })).status).toBe(404);
  });

  it('cancelling a setup makes its code useless', async () => {
    await fresh();
    const r = await mac('/api/phone/faceid/enroll', { name: 'Phone', secret: PASS });
    const code = pm.faceid.pending.code;
    expect(r.status).toBe(200);
    expect((await mac('/api/phone/faceid/cancel')).status).toBe(200);
    expect((await door('/oauth/faceid/enroll/begin', { code })).status).toBe(403);
  });

  it('stopping phone access forgets a setup in progress', async () => {
    await fresh();
    pm.faceid.startEnroll('Phone');
    pm.faceid.setOrigin(null);
    expect(pm.faceid.view().enrolling).toBeNull();
    expect(pm.faceid.usable()).toBe(false);
  });
});

describe('approving an app with Face ID', () => {
  it('the passkey approves with no passphrase sent: tokens are issued, the window shuts, the count is saved, the log says so', async () => {
    const { key, q } = await ready();
    key.counter = 1;
    const r = await approve(key, q, { counter: 1 });
    expect(r.status, r.text).toBe(200);
    const back = new URL(r.json().redirect);
    expect(back.searchParams.get('code')).toBeTruthy();
    expect(back.searchParams.get('error')).toBeNull();
    expect(pm.window.isOpen()).toBe(false);
    expect(stored()[0].counter).toBe(1);
    expect(stored()[0].lastUsed).not.toBeNull();
    expect(events.find(e => e.kind === 'passkey-approved')).toMatchObject({ app: 'Claude', phone: 'Test iPhone' });
    expect(lines(/passkey approval: approved the app “Claude” with Face ID on "Test iPhone"/).length).toBe(1);
    expect(lines(/wrong passphrase/).length).toBe(0);
  });

  it('the app can finish its sign-in with the code: the whole connection works', async () => {
    const { key } = await ready();
    const clientId = await register();
    const { verifier, challenge } = pair();
    const q = { response_type: 'code', client_id: clientId, redirect_uri: CB, code_challenge: challenge, code_challenge_method: 'S256', state: 'full', resource: RESOURCE };
    key.counter = 1;
    const r = await approve(key, q, { counter: 1 });
    expect(r.status, r.text).toBe(200);
    const tok = await new Promise<Res>((resolve, reject) => {
      const form = new URLSearchParams({ grant_type: 'authorization_code', code: new URL(r.json().redirect).searchParams.get('code')!, client_id: clientId, redirect_uri: CB, code_verifier: verifier, resource: RESOURCE }).toString();
      const h = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/oauth/token', headers: { Host: NAME, 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': String(Buffer.byteLength(form)) } }, res => { let x = ''; res.on('data', c => { x += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text: x, json: () => JSON.parse(x) })); });
      h.on('error', reject); h.end(form);
    });
    expect(tok.status, tok.text).toBe(200);
    expect(tok.json().access_token).toMatch(/^sbo_/);
  });

  it('a replayed answer is refused: the challenge was used once, and so is the counter', async () => {
    const { key, q } = await ready();
    key.counter = 1;
    const b = (await begin(q)).json();
    const a = key.get(b.challenge, { counter: 1 });
    expect((await decide(q, { faceid: a })).status).toBe(200);
    // Allow again, the same app asks again, and the very same answer is sent.
    open();
    const q2 = await request();
    // The first request's registration died with its window (night audit A-3, 2026-11-28), so the replay is refused even earlier.
    const replay = await decide(q, { faceid: a });
    expect(replay.status).toBe(400);
    expect(replay.json().error).toMatch(/not registered/);
    // The same answer on the new request is refused by the Face ID check itself.
    const replay2 = await decide(q2, { faceid: a });
    expect(replay2.status).toBe(401);
    expect(replay2.json().error).toMatch(/took too long|another request/);
    // A new challenge with the old counter is a copied key.
    const b2 = (await begin(q2)).json();
    const old = await decide(q2, { faceid: key.get(b2.challenge, { counter: 1 }) });
    expect(old.status).toBe(401);
    expect(old.json().error).toMatch(/copied/);
    expect(stored()[0].counter).toBe(1);
  });

  it('a counter going backwards is refused, and so is one that stands still after it has moved', async () => {
    const { key, q } = await ready();
    key.counter = 5;
    expect((await approve(key, q, { counter: 5 })).status).toBe(200);
    open();
    const q2 = await request();
    for (const c of [3, 5, 4]) {
      const r = await approve(key, q2, { counter: c });
      expect(r.status, `counter ${c}`).toBe(401);
      expect(r.json().error).toMatch(/copied/);
    }
    expect(stored()[0].counter).toBe(5);
    expect((await approve(key, q2, { counter: 6 })).status).toBe(200);
  });

  it('refuses an answer for another address, from another origin, without user verification, of the wrong kind, badly signed, or by another key', async () => {
    const { key, q } = await ready();
    key.counter = 1;
    const stranger = new SoftPasskey(NAME);
    const cells: Array<[string, Over]> = [
      ['another address', { rpId: 'evil.example.com', counter: 1 }],
      ['another origin', { origin: 'https://evil.example.com', counter: 1 }],
      ['no user verification', { flags: FLAGS.UP, counter: 1 }],
      ['no presence', { flags: FLAGS.UV, counter: 1 }],
      ['the wrong kind of answer', { type: 'webauthn.create', counter: 1 }],
      ['a tampered signature', { tamper: true, counter: 1 }],
      ['signed by another key', { other: stranger, counter: 1 }],
    ];
    for (const [label, over] of cells) {
      const r = await approve(key, q, over);
      expect(r.status, label).toBe(401);
      expect(new URL(r.json().redirect ?? 'https://x.example').searchParams.get('code'), label).toBeNull();
      expect(stored()[0].counter, label).toBe(0);
      expect(pm.window.isOpen(), label).toBe(true);
    }
    // And the same answer made right is taken: the refusals did not break anything.
    expect((await approve(key, q, { counter: 1 })).status).toBe(200);
  });

  it('a passkey that was not added on the Mac is refused, even with a valid signature', async () => {
    const { q } = await ready();
    const stranger = new SoftPasskey(NAME);
    stranger.counter = 1;
    const r = await approve(stranger, q, { counter: 1 });
    expect(r.status).toBe(401);
    expect(r.json().error).toMatch(/not one you added/);
  });

  it('a passkey made for an earlier address of this Mac does not answer, even with a challenge already made, and is shown as such on the Mac', async () => {
    const { key, q } = await ready();
    key.counter = 1;
    const b = (await begin(q)).json();
    const a = key.get(b.challenge, { counter: 1 });
    // The Mac is renamed in Tailscale between the challenge and the answer.
    const list = stored();
    list[0].rpId = 'an-older-name.tail1234.ts.net';
    fs.writeFileSync(faceidFile(root), JSON.stringify({ v: 1, passkeys: list }));
    const r = await decide(q, { faceid: a });
    expect(r.status).toBe(401);
    expect(r.json().error).toMatch(/another address/);
    expect(pm.faceid.usable()).toBe(false);
    await expectNoFaceId(q);
    expect(pm.faceid.view().passkeys[0].stale).toBe(true);
    const html = renderConsent({ clientName: 'Claude', redirectHost: 'claude.ai', kind: 'dcr', clientId: 'x', params: {}, presets: PRESETS, phone: true, faceid: pm.faceid.usable() }, 'n');
    expect(html).not.toContain('Approve with Face ID');
  });

  it('a challenge made for one request cannot approve another', async () => {
    const { key, q } = await ready();
    const other = await request();
    key.counter = 1;
    const b = (await begin(q)).json();
    const r = await decide(other, { faceid: key.get(b.challenge, { counter: 1 }) });
    expect(r.status).toBe(401);
    expect(r.json().error).toMatch(/another request/);
    // Nor can it approve this one afterwards: it was used up by the try.
    expect((await decide(q, { faceid: key.get(b.challenge, { counter: 1 }) })).status).toBe(401);
  });

  it('a challenge that is too old is refused', async () => {
    const { key, q } = await ready();
    key.counter = 1;
    const b = (await begin(q)).json();
    const a = key.get(b.challenge, { counter: 1 });
    clock += CHALLENGE_MS + 1;
    // The window is still open (15 minutes), so the same request reaches the Face ID check (a new press would end its registration, A-3).
    const r = await decide(q, { faceid: a });
    expect(r.status).toBe(401);
    expect(r.json().error).toMatch(/took too long/);
  });

  it('a closed window refuses Face ID, at the challenge and at the decision, and a lock does too', async () => {
    const { key, q } = await ready();
    key.counter = 1;
    const b = (await begin(q)).json();
    const a = key.get(b.challenge, { counter: 1 });
    pm.window.close('closed');
    expect((await begin(q)).status).toBe(403);
    const r = await decide(q, { faceid: a });
    expect(r.status).toBe(403);
    expect(stored()[0].counter).toBe(0);
    open();
    // Locking shuts the window and phone access at once, so the door answers "closed" and nothing reads the vault.
    lock(root);
    expect((await begin(q)).status).toBe(403);
    expect((await decide(q, { faceid: a })).status).toBe(403);
    expect(unlockForChanges(root, PASS)).toBe(true);
  });

  it('the pairing code is still needed: a right answer with no code, or a wrong code, is refused and keeps its challenge', async () => {
    const { key, q } = await ready();
    key.counter = 1;
    const b = (await begin(q)).json();
    const a = key.get(b.challenge, { counter: 1 });
    expect((await decide(q, { faceid: a, pair: '' })).status).toBe(403);
    expect((await decide(q, { faceid: a, pair: '00000000' === pm.window.code() ? '11111111' : '00000000' })).status).toBe(403);
    expect(events.filter(e => e.kind === 'wrong-code').length).toBe(2);
    // The challenge was not spent by the refusals before it: the right code now approves.
    expect((await decide(q, { faceid: a })).status).toBe(200);
  });

  it('a Face ID challenge asked for from another site, or with no origin, or for an app that is not registered, is refused', async () => {
    const { q } = await ready();
    expect((await door('/oauth/faceid/begin', q, 'https://evil.example.com')).status).toBe(403);
    expect((await door('/oauth/faceid/begin', q, '')).status).toBe(403);
    expect((await door('/oauth/faceid/begin', { ...q, client_id: 'not-registered' })).status).toBe(400);
    expect((await door('/oauth/faceid/begin', { ...q, redirect_uri: 'https://evil.example.com/cb' })).status).toBe(400);
    expect((await begin(q)).status).toBe(200);
  });

  it('a missing or odd answer is refused, never read as a yes', async () => {
    const { q } = await ready();
    for (const faceid of [null, 'yes', true, [], {}, { id: 'x' }, { id: 'x', challenge: 'y' }]) {
      const r = await decide(q, { faceid, secret: PASS });
      expect(r.status, JSON.stringify(faceid)).toBe(401);
      expect(r.json().redirect, JSON.stringify(faceid)).toBeUndefined();
    }
    expect(pm.window.isOpen()).toBe(true);
  });

  it('a refusal counts like a wrong passphrase: ten of them pause approving for fifteen minutes, even for the right passphrase', async () => {
    const { key, q } = await ready();
    key.counter = 1;
    for (let i = 0; i < 10; i++) expect((await approve(key, q, { tamper: true, counter: 1 })).status, `try ${i}`).toBe(401);
    const stop = await approve(key, q, { counter: 1 });
    expect(stop.status).toBe(429);
    const typed = await decide(q, { secret: PASS });
    expect(typed.status).toBe(429);
    expect(pm.window.isOpen()).toBe(true);
  });

  it('after a refusal, typing the passphrase still approves (the fall back), and a wrong one is counted as before', async () => {
    const { key, q } = await ready();
    key.counter = 1;
    expect((await approve(key, q, { tamper: true, counter: 1 })).status).toBe(401);
    expect((await decide(q, { secret: 'wrong wrong wrong' })).status).toBe(401);
    const r = await decide(q, { secret: PASS });
    expect(r.status, r.text).toBe(200);
    expect(events.map(e => e.kind)).toEqual(expect.arrayContaining(['wrong-passkey', 'wrong-passphrase', 'approved']));
    expect(events.find(e => e.kind === 'approved')).toBeDefined();
  });

  it('refusals are logged, bounded like the other guesses: a flood writes a few lines, and the first is written at once', async () => {
    const { key, q } = await ready();
    key.counter = 1;
    for (let i = 0; i < 9; i++) await approve(key, q, { tamper: true, counter: 1 });
    expect(lines(/passkey approval refused/).length).toBe(1);
    clock += 61_000;
    await approve(key, q, { tamper: true, counter: 1 });
    expect(JSON.stringify(lines(/refused Face ID answers? in the minute before/))).toMatch(/8 more refused Face ID answers in the minute before/);
  });

  it('the page offers Face ID whether or not a passkey exists (it tells a stranger nothing), an attempt without one is refused, and it says it in plain words', async () => {
    await fresh();
    open();
    const q = await request();
    const none = await req('GET', `/oauth/authorize?${new URLSearchParams(q)}`);
    expect(none.status).toBe(200);
    // Stricter since PH-1 to PH-4 (2026-11-28): the button is there before any phone is added, so the page does not tell.
    expect(none.text).toContain('Approve with Face ID');
    expect(none.text).toContain('Your vault passphrase, to approve');
    await expectNoFaceId(q);
    expect((await enroll(phoneKey())).status).toBe(200);
    const yes = await req('GET', `/oauth/authorize?${new URLSearchParams(q)}`);
    expect(yes.text).toContain('Approve with Face ID');
    expect(yes.text).toContain('Your vault passphrase, to approve');
    expect(yes.text).toContain('userVerification: \'required\'');
    expect(yes.text).not.toContain('\u2014');
  });

  it('a door started without Face ID answers nothing under /oauth/faceid, offers no button, and refuses a Face ID decision', async () => {
    await fresh();
    entry.close();
    await startEntry(false);
    expect((await req('GET', '/oauth/faceid/enroll')).status).toBe(404);
    expect((await door('/oauth/faceid/begin', {})).status).toBe(404);
    expect((await door('/oauth/faceid/enroll/begin', {})).status).toBe(404);
    open();
    const q = await request();
    expect((await req('GET', `/oauth/authorize?${new URLSearchParams(q)}`)).text).not.toContain('Approve with Face ID');
    expect((await decide(q, { faceid: { id: 'x', challenge: 'y' }, secret: PASS })).status).toBe(401);
  });

  it('the public door lists the four Face ID addresses exactly, and every other method on them is 404', async () => {
    await fresh();
    const mine = PUBLIC_ROUTES.filter(r => r.path.startsWith('/oauth/faceid'));
    expect(mine.map(r => `${r.method} ${r.path}`).sort()).toEqual(['GET /oauth/faceid/enroll', 'POST /oauth/faceid/begin', 'POST /oauth/faceid/enroll/begin', 'POST /oauth/faceid/enroll/finish']);
    for (const r of mine) for (const m of ['PUT', 'DELETE', 'PATCH', r.method === 'GET' ? 'POST' : 'GET']) {
      const x = await req(m, r.path, { origin: PUBLIC });
      expect(x.status, `${m} ${r.path}`).toBe(404);
    }
    for (const trick of ['/oauth/faceid', '/oauth/faceid/', '/oauth/faceid/enroll/', '/oauth/faceid/begin/x', '/oauth/faceid/../authorize']) expect((await req('POST', trick, { origin: PUBLIC, body: {} })).status, trick).toBe(404);
  });
});

describe('green audit G-2 (2026-11-28): the Face ID begin step names no phone', () => {
  it('with 0, 1 and 2 phones set up, a stranger without the pairing code gets the same status and shape, and an empty id list', async () => {
    await fresh();
    const shapes: string[] = [];
    for (const phones of [0, 1, 2]) {
      if (phones > 0) expect((await enroll(phoneKey(), `Made-up phone ${phones}`)).status).toBe(200);
      expect(stored()).toHaveLength(phones);
      open();
      const b = await begin(await request());
      expect(b.status, `${phones} phones`).toBe(200);
      const j = b.json();
      expect(j.allow, `${phones} phones`).toEqual([]);
      for (const k of stored()) expect(b.text, `${phones} phones`).not.toContain(k.id);
      expect(j.challenge).toMatch(/^[A-Za-z0-9_-]{75}$/);
      shapes.push(`${b.status} ${Object.keys(j).sort().join(',')} ${j.rpId} ${j.allow.length} ${j.challenge.length} ${b.text.length}`);
      pm.window.close('closed');
    }
    expect(new Set(shapes).size).toBe(1);
  });

  it('the Face ID store itself hands out no passkey ids, for any caller', async () => {
    await fresh();
    expect((await enroll(phoneKey(), 'Made-up phone A')).status).toBe(200);
    const ask = pm.faceid.beginApproval('made-up binding');
    expect(ask).not.toBeNull();
    expect(ask!.allow).toEqual([]);
  });
});

describe('green audit G-3 (2026-11-28): a stranger cannot spend the person\'s Face ID', () => {
  it('after 100 stranger begins in the window, the person\'s own begin answers and Face ID approves; a challenge asked for before the flood still works', async () => {
    const { key, q } = await ready();
    key.counter = 1;
    const early = (await begin(q)).json();
    expect(early.challenge).toBeTruthy();
    const strangerQ = await request();
    for (let i = 0; i < 100; i++) expect((await begin(strangerQ)).status, `stranger begin ${i + 1}`).toBe(200);
    // The person's challenge from before the flood was not pushed out (begins store nothing).
    const d = await decide(q, { faceid: key.get(early.challenge, { counter: 1 }) });
    expect(d.status, d.text).toBe(200);
    expect(d.text).toContain('code=');
    // And a begin straight after the flood answers too.
    open();
    const q2 = await request();
    const strangerQ2 = await request();
    for (let i = 0; i < 100; i++) expect((await begin(strangerQ2)).status).toBe(200);
    const after = await approve(key, q2, { counter: 2 });
    expect(after.status, after.text).toBe(200);
  });

  it(`the begin cap is a work bound only: ${FACEID_BEGINS_PER_MINUTE} a minute, then 429, and a minute later it answers again`, async () => {
    await ready();
    const q = await request();
    let ok = 0;
    for (let i = 0; i < FACEID_BEGINS_PER_MINUTE + 1; i++) { const r = await begin(q); if (r.status === 200) ok++; else expect(r.status).toBe(429); }
    expect(ok).toBe(FACEID_BEGINS_PER_MINUTE);
    clock += 60_001;
    expect((await begin(q)).status).toBe(200);
  });

  it('a challenge is used once, a forged or altered one is refused, and a reset ends every challenge', async () => {
    const { key, q } = await ready();
    key.counter = 1;
    const b = (await begin(q)).json();
    const flipped = (b.challenge[10] === 'A' ? 'B' : 'A');
    const altered = b.challenge.slice(0, 10) + flipped + b.challenge.slice(11);
    const forged = await decide(q, { faceid: key.get(altered, { counter: 1 }) });
    expect(forged.status).toBe(401);
    const made = randomBytes(56).toString('base64url');
    expect((await decide(q, { faceid: key.get(made, { counter: 1 }) })).status).toBe(401);
    pm.faceid.reset();
    pm.faceid.setOrigin(PUBLIC);
    const afterReset = await decide(q, { faceid: key.get(b.challenge, { counter: 1 }) });
    expect(afterReset.status).toBe(401);
    const b2 = (await begin(q)).json();
    const a2 = key.get(b2.challenge, { counter: 2 });
    expect((await decide(q, { faceid: a2 })).status).toBe(200);
  });
});
