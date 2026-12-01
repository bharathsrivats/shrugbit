// Green audit, phone door, second pass (2026-11-28): PH-1 the approval page is the same with and without Face ID, PH-2 a flood of Share-tab
// keys is bounded and a real sign-in key is never touched, PH-3 junk to the ask addresses answers one way and the limit is no false claim,
// PH-4 the passkey list is never overwritten by a second process. Everything through the real public door (createPublicEntry).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { encryptVault, unlockForChanges, vaultStatus } from '../src/secure/vault-fs.js';
import { Codes, s256 } from '../src/connect/oauth.js';
import { createMcpHttpServer } from '../src/connect/mcp-http.js';
import { resetRateLimits } from '../src/connect/mcp.js';
import { Sessions, TrustedDevices } from '../src/secure/session.js';
import { PhoneMode, markerFile } from '../src/phone/controller.js';
import { COPIED_KEY_CHECKS_PER_MINUTE, createPublicEntry } from '../src/phone/public-entry.js';
import { faceidFile } from '../src/phone/faceid.js';
import { ASK_LINK_PATHS, setAskLink } from '../src/phone/ask-link.js';
import { SoftPasskey } from './helpers/soft-passkey.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-door-green-phone2-'));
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

type Res = { status: number; headers: http.IncomingHttpHeaders; text: string; json: () => any };
function req(method: string, p: string, o: { body?: unknown; form?: Record<string, string>; origin?: string; auth?: string } = {}): Promise<Res> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { Host: NAME, 'X-Forwarded-For': '203.0.113.7', 'X-Forwarded-Proto': 'https' };
    if (o.origin) headers.Origin = o.origin;
    if (o.auth) headers.Authorization = o.auth;
    let body: string | undefined;
    if (o.form) { body = new URLSearchParams(o.form).toString(); headers['Content-Type'] = 'application/x-www-form-urlencoded'; }
    else if (o.body !== undefined) { body = JSON.stringify(o.body); headers['Content-Type'] = 'application/json'; }
    if (body !== undefined) headers['Content-Length'] = String(Buffer.byteLength(body));
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers }, res => {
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
const door = (p: string, body: unknown) => req('POST', p, { body, origin: PUBLIC });

async function startEntry(): Promise<void> {
  entry?.close();
  const mcp = createMcpHttpServer({ port: 0, root, publicUrl: PUBLIC });
  entry = createPublicEntry({ root, publicUrl: PUBLIC, window: pm.window, mcp, limiter: new Sessions(), devices: new TrustedDevices(`${path.resolve(root)}.phone-devices.json`), codes: new Codes(), probe: () => null, now, faceid: pm.faceid });
  await new Promise<void>(r => entry.listen(0, '127.0.0.1', () => r()));
  port = (entry.address() as net.AddressInfo).port;
}
async function fresh(): Promise<void> {
  fs.rmSync(faceidFile(root), { force: true });
  pm.faceid.reset();
  pm.faceid.setOrigin(PUBLIC);
  pm.state = 'ready';
  pm.url = PUBLIC;
  pm.window.close('closed');
  if (vaultStatus(root).encrypted && !vaultStatus(root).unlocked) expect(unlockForChanges(root, PASS)).toBe(true);
  await startEntry();
}
beforeAll(() => { resetRateLimits(); encryptVault(root, { keychain: false, passphrase: PASS }); }, 120_000);
afterAll(() => { entry?.close(); fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(markerFile(root), { force: true }); });

const pair = () => { const v = randomBytes(32).toString('base64url'); return { verifier: v, challenge: s256(v) }; };
async function registered(): Promise<string> {
  const r = await req('POST', '/oauth/register', { body: { client_name: 'Claude', redirect_uris: [CB] } });
  expect(r.status, r.text).toBe(201);
  return r.json().client_id;
}
/** The page's own nonce differs on every answer; nothing else may. */
const unnonced = (t: string) => t.replace(/nonce="[^"]*"/g, 'nonce="N"').replace(/'nonce-[^']*'/g, "'nonce-N'");

describe('PH-1: the approval page does not say whether a phone has Face ID', () => {
  it('the same page, byte for byte, with no passkey and with one; and a Face ID try with none is refused like a wrong one', async () => {
    await fresh();
    pm.window.open();
    const q = { response_type: 'code', client_id: await registered(), redirect_uri: CB, code_challenge: pair().challenge, code_challenge_method: 'S256', state: 'st-1', resource: RESOURCE };
    const url = `/oauth/authorize?${new URLSearchParams(q)}`;
    const none = await req('GET', url);
    expect(none.status).toBe(200);
    const made = pm.faceid.startEnroll('Test iPhone');
    const key = new SoftPasskey(NAME);
    const b = (await door('/oauth/faceid/enroll/begin', { code: made.code })).json();
    expect((await door('/oauth/faceid/enroll/finish', { code: made.code, challenge: b.challenge, ...key.create(b.challenge, {}) })).status).toBe(200);
    expect(pm.faceid.usable()).toBe(true);
    const one = await req('GET', url);
    expect(one.status).toBe(200);
    expect(unnonced(one.text)).toBe(unnonced(none.text));
    expect(Buffer.byteLength(one.text)).toBe(Buffer.byteLength(none.text));
    // The controls are in both pages.
    expect(none.text).toContain('Approve with Face ID');
    // With none set up, a Face ID answer is refused after the pairing code, exactly as a wrong one is.
    pm.faceid.reset();
    pm.faceid.setOrigin(PUBLIC);
    fs.rmSync(faceidFile(root), { force: true });
    const begin = await door('/oauth/faceid/begin', q);
    expect(begin.status).toBe(200);
    key.counter = 1;
    const d = await door('/oauth/authorize/decide', { ...q, allow: true, preset: 'assistant', pair: pm.window.code(), faceid: key.get(begin.json().challenge, { counter: 1 }) });
    expect(d.status).toBe(401);
    expect(d.text).not.toContain('code=');
  });
});

describe('PH-2: Share-tab keys tried from the internet are bounded; a real sign-in key is untouched', () => {
  it('the cap answers 429 after COPIED_KEY_CHECKS_PER_MINUTE, on /mcp and a lane address, and a connected app keeps working through the flood', async () => {
    await fresh();
    pm.window.open();
    // A real connection first (the whole sign-in), so its token can be used during the flood.
    const clientId = await registered();
    const { verifier, challenge } = pair();
    const q = { response_type: 'code', client_id: clientId, redirect_uri: CB, code_challenge: challenge, code_challenge_method: 'S256', state: 'st-2', resource: RESOURCE };
    const d = await door('/oauth/authorize/decide', { ...q, allow: true, preset: 'assistant', pair: pm.window.code(), secret: PASS });
    expect(d.status, d.text).toBe(200);
    const t = await req('POST', '/oauth/token', { form: { grant_type: 'authorization_code', code: new URL(d.json().redirect).searchParams.get('code')!, client_id: clientId, redirect_uri: CB, code_verifier: verifier, resource: RESOURCE } });
    expect(t.status, t.text).toBe(200);
    const good = `Bearer ${t.json().access_token}`;
    const list = () => req('POST', '/mcp', { auth: good, body: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} } });
    expect((await list()).status).toBe(200);
    // The flood: made-up Share-tab keys, no window needed.
    const junkKey = () => `Bearer sbt_${randomBytes(24).toString('base64url')}`;
    const total = COPIED_KEY_CHECKS_PER_MINUTE + 80;
    const seen: number[] = [];
    for (let i = 0; i < total; i += 20) {
      const batch = await Promise.all(Array.from({ length: Math.min(20, total - i) }, () => req('POST', '/mcp', { auth: junkKey(), body: {} })));
      seen.push(...batch.map(r => r.status));
      if (i === 40) expect((await list()).status, 'a real key is served in the middle of the flood').toBe(200);
    }
    expect(seen.filter(s => s === 401).length).toBe(COPIED_KEY_CHECKS_PER_MINUTE);
    expect(seen.filter(s => s === 429).length).toBe(total - COPIED_KEY_CHECKS_PER_MINUTE);
    expect(seen.every(s => s === 401 || s === 429)).toBe(true);
    // A lane address shares the count, and a real key is still served after the cap was reached.
    expect((await req('POST', '/mcp/lane/x', { auth: junkKey(), body: {} })).status).not.toBe(200);
    expect((await list()).status, 'a real key is served after the flood').toBe(200);
    // A minute later the count starts again.
    clock += 61_000;
    expect((await req('POST', '/mcp', { auth: junkKey(), body: {} })).status).toBe(401);
  });
});

describe('PH-3: junk to the ask addresses', () => {
  it('every junk request answers the same 404 however many come, and the limit that was never read is gone from the door', async () => {
    await fresh();
    pm.window.open();
    setAskLink(true, root);
    const answers = new Set<string>();
    for (let i = 0; i < 60; i++) {
      const r = await req('POST', ASK_LINK_PATHS.decide, { body: { t: `junk-${i}` }, origin: PUBLIC });
      answers.add(`${r.status}|${r.text}`);
      const g = await req('GET', `${ASK_LINK_PATHS.page}?t=junk-${i}`);
      answers.add(`${g.status}|${g.text}`);
    }
    expect([...answers]).toEqual(['404|']);
    // The door keeps no unread limit and makes no claim of one.
    const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'phone', 'public-entry.ts'), 'utf8');
    expect(src).not.toMatch(/import \{[^}]*ASK_LINK_REQUESTS_PER_MINUTE[^}]*\} from '\.\/ask-link/);
    expect(src).not.toMatch(/folded into the record, and limited/);
    const link = fs.readFileSync(path.join(__dirname, '..', 'src', 'phone', 'ask-link.ts'), 'utf8');
    expect(link).not.toMatch(/junk\(root: string \| undefined\): boolean/);
  });
});

describe('PH-4: the passkey list is never overwritten by a second process', () => {
  it('a phone added by another process while this one removes a phone stays added, and the removed one stays removed', async () => {
    await fresh();
    const keyA = new SoftPasskey(NAME);
    const made = pm.faceid.startEnroll('First phone');
    const b = (await door('/oauth/faceid/enroll/begin', { code: made.code })).json();
    expect((await door('/oauth/faceid/enroll/finish', { code: made.code, challenge: b.challenge, ...keyA.create(b.challenge, {}) })).status).toBe(200);
    const idA = JSON.parse(fs.readFileSync(faceidFile(root), 'utf8')).passkeys[0].id as string;
    // The second process takes the lock, waits, then writes the list with one more phone in it.
    const child = spawn(path.join(__dirname, '..', 'node_modules', '.bin', 'tsx'), [path.join(__dirname, 'helpers', 'phone-lock-child.mts'), root, 'second-phone-id', '900'], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, CI: '1' } });
    await new Promise<void>((res, rej) => { child.stdout.on('data', d => { if (String(d).includes('locked')) res(); }); child.on('error', rej); child.on('exit', c => rej(new Error(`child ended early: ${c}`))); });
    child.removeAllListeners('exit');
    const exited = new Promise<void>(res => child.on('exit', () => res()));
    // Removing here waits for the lock, then works on the list the other process wrote.
    expect(pm.faceid.remove(idA)).toBe('First phone');
    await exited;
    const ids = JSON.parse(fs.readFileSync(faceidFile(root), 'utf8')).passkeys.map((k: { id: string }) => k.id);
    expect(ids).toEqual(['second-phone-id']);
  }, 60_000);
  it('a phone removed by another process while a new phone finishes its setup stays removed', async () => {
    await fresh();
    const lost = { id: 'lost-phone-id', jwk: { kty: 'EC' }, counter: 0, name: 'Lost phone', created: new Date().toISOString(), rpId: 'x.example', lastUsed: null };
    fs.writeFileSync(faceidFile(root), JSON.stringify({ v: 1, passkeys: [lost] }));
    const made = pm.faceid.startEnroll('New phone');
    const b = pm.faceid.beginEnroll(made.code);
    const key = new SoftPasskey(NAME);
    // The second process takes the lock, waits, then writes the list without the lost phone.
    const child = spawn(path.join(__dirname, '..', 'node_modules', '.bin', 'tsx'), [path.join(__dirname, 'helpers', 'phone-lock-child.mts'), root, 'second-phone-id', '900', 'lost-phone-id'], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, CI: '1' } });
    await new Promise<void>((res, rej) => { child.stdout.on('data', d => { if (String(d).includes('locked')) res(); }); child.on('error', rej); child.on('exit', c => rej(new Error(`child ended early: ${c}`))); });
    child.removeAllListeners('exit');
    const exited = new Promise<void>(res => child.on('exit', () => res()));
    expect(pm.faceid.finishEnroll(made.code, { challenge: b.challenge, ...key.create(b.challenge, {}) })).toBe('New phone');
    await exited;
    const names = JSON.parse(fs.readFileSync(faceidFile(root), 'utf8')).passkeys.map((k: { name: string }) => k.name);
    expect(names).toEqual(['Second phone', 'New phone']);
  }, 60_000);
});
