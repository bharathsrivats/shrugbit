// Night audit A (2026-11-27), phone door seen by a stranger: A-1 (consent page names other connections and their return hosts),
// A-2 (Face ID setup page shows the phone's name), A-4 (setup page and ask link answer differently by state, so a stranger learns them).
// Everything goes through the real public door (createPublicEntry) on 127.0.0.1 with the public Host, no Origin, no cookie.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { randomBytes } from 'node:crypto';
import { addItem } from '../../src/context/vault.js';
import { encryptVault } from '../../src/secure/vault-fs.js';
import { createGrant } from '../../src/connect/grants.js';
import { laneInput } from '../../src/connect/lanes.js';
import { Codes, s256 } from '../../src/connect/oauth.js';
import { createMcpHttpServer } from '../../src/connect/mcp-http.js';
import { Sessions, TrustedDevices } from '../../src/secure/session.js';
import { ConnectionWindow } from '../../src/phone/window.js';
import { createPublicEntry } from '../../src/phone/public-entry.js';
import { PhoneFaceId } from '../../src/phone/faceid.js';
import { setAskLink } from '../../src/phone/ask-link.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-night-door-'));
const NAME = 'shrugbit-zz9.tailaaaa.ts.net';
const PUBLIC = `https://${NAME}`;
const PLANTED = 'HealthBuddyZed';
const PLANTED_HOST = 'secret-coach.example.org';
const PHONE = 'Priyanka Q iPhone 15';
let clock = Date.now();
const win = new ConnectionWindow(() => clock);
let faceid: PhoneFaceId;
let entry: http.Server;
let mcp: http.Server;
let port = 0;

function req(method: string, p: string, body?: unknown, extra: Record<string, string> = {}): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const b = body === undefined ? undefined : JSON.stringify(body);
    const headers: Record<string, string> = { Host: NAME, ...extra };
    if (b) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = String(Buffer.byteLength(b)); }
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers }, res => { let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, text: t })); });
    r.on('error', reject); if (b) r.write(b); r.end();
  });
}

beforeAll(async () => {
  process.env.SHRUGBIT_HOME = root;
  addItem({ kind: 'note', text: 'Made-up line for the night door test.', share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: 'made up passphrase for the night door test' });
  createGrant({ ...laneInput('health', PLANTED), agentHost: PLANTED_HOST }, root);
  faceid = new PhoneFaceId(root, { now: () => clock });
  faceid.setOrigin(PUBLIC);
  mcp = createMcpHttpServer({ port: 0, root, publicUrl: PUBLIC });
  entry = createPublicEntry({ root, publicUrl: PUBLIC, window: win, mcp, limiter: new Sessions(), devices: new TrustedDevices(`${root}.dev.json`), codes: new Codes(), probe: () => null, now: () => clock, faceid });
  await new Promise<void>(r => entry.listen(0, '127.0.0.1', () => r()));
  port = (entry.address() as net.AddressInfo).port;
});
afterAll(() => { entry?.close(); mcp?.close(); fs.rmSync(root, { recursive: true, force: true }); });

describe('A-2 and A-4: the Face ID setup page is one page for every stranger', () => {
  it('the same answer whether or not a setup waits, never the phone\'s name; the name comes back only after the right setup code', async () => {
    const before = await req('GET', '/oauth/faceid/enroll');
    const made = faceid.startEnroll(PHONE);
    const during = await req('GET', '/oauth/faceid/enroll');
    expect(during.text).not.toContain(PHONE);
    expect(before.text).not.toContain(PHONE);
    expect(during.status).toBe(before.status);
    const strip = (t: string) => t.replace(/nonce-[^'"]+|nonce="[^"]+"/g, 'N');
    expect(strip(during.text)).toBe(strip(before.text));
    // The POST with a wrong code says the same thing whether or not a setup waits.
    const wrongWaiting = await req('POST', '/oauth/faceid/enroll/begin', { code: '00000000' }, { Origin: PUBLIC });
    faceid.cancelEnroll();
    const fresh = new PhoneFaceId(path.join(root, 'nothing-waits'), { now: () => clock });
    fresh.setOrigin(PUBLIC);
    let noneMsg = '';
    try { fresh.beginEnroll('00000000'); } catch (e) { noneMsg = (e as Error).message; }
    expect(JSON.parse(wrongWaiting.text).error).toBe(noneMsg);
    // The person's journey: the right code gives the challenge and the name, to the person who typed it.
    const ok = new PhoneFaceId(path.join(root, 'right-code'), { now: () => clock });
    ok.setOrigin(PUBLIC);
    const m2 = ok.startEnroll(PHONE);
    expect(ok.beginEnroll(m2.code).name).toBe(PHONE);
    expect(made.code).toMatch(/^\d{8}$/);
  });
});

describe('A-4: a link that does not work answers exactly like an address that does not exist, switch on or off', () => {
  it('GET and both POSTs with a junk link are 404 with an empty body, also after many junk tries', async () => {
    const fake = 'A'.repeat(43);
    for (const on of [false, true]) {
      setAskLink(on, root);
      for (let i = 0; i < 70; i++) {
        for (const [m, p, body] of [['GET', `/oauth/ask?t=${fake}`, undefined], ['POST', '/oauth/ask/begin', { t: fake }], ['POST', '/oauth/ask/decide', { t: fake, faceid: {} }], ['POST', '/oauth/ask/begin', 'not json'], ['POST', '/oauth/ask/begin', { t: fake }]] as const) {
          const r = await req(m, p, body, i % 2 ? { Origin: PUBLIC } : { Origin: 'https://evil.example.com' });
          expect(`on=${on} ${m} ${p} ${r.status} [${r.text}]`).toBe(`on=${on} ${m} ${p} 404 []`);
        }
      }
    }
    setAskLink(false, root);
  });
});

describe('A-4: docs/PHONE.md says what the door does', () => {
  it('the count in the doc is the count in PUBLIC_ROUTES, and every non-lane address is in the table', async () => {
    const { PUBLIC_ROUTES } = await import('../../src/phone/public-entry.js');
    const doc = fs.readFileSync(new URL('../../docs/PHONE.md', import.meta.url), 'utf8');
    expect(doc).toContain(`${PUBLIC_ROUTES.length} in all`);
    expect(doc).not.toMatch(/nine addresses|25 in all/);
    for (const r of PUBLIC_ROUTES.filter(x => !x.path.includes('/lane/'))) expect(doc, r.path).toContain('`' + r.path.replace('/mcp', '/mcp'));
    for (const p of ['/oauth/ask', '/oauth/ask/begin', '/oauth/ask/decide']) expect(doc).toContain('`' + p + '`');
  });

  it('referee R-3: the three claims the door did not meet are gone, and what it does is said (locked 503, the fifth wrong code, the Face ID tell, the registration limit)', () => {
    const doc = fs.readFileSync(new URL('../../docs/PHONE.md', import.meta.url), 'utf8');
    expect(doc).not.toContain('always the same page');
    expect(doc).not.toContain("does not change with the person's settings");
    expect(doc).toMatch(/fifth wrong code while a setup waits cancels that setup/);
    expect(doc).toMatch(/vault is locked it answers 503/);
    // G-2 and PH-1 to PH-4 (2026-11-28): neither the begin step nor the page's button tells any more, and the doc says so.
    expect(doc).not.toMatch(/answers 409 when none exists/);
    expect(doc).not.toMatch(/offers "Approve with Face ID" only then/);
    expect(doc).toMatch(/the button is on the page even when no phone has been added/);
    expect(doc).toMatch(/gives the same answer whether or not a phone has Face ID, and never names a phone's passkey/);
    // A-3 fixed (2026-11-28): the old limit is gone from the doc, and what replaced it is said.
    expect(doc).not.toMatch(/a stranger who knows the address can use those 30/);
    expect(doc).toMatch(/stores nothing: the app gets a client id signed with that window's key/);
    expect(doc).toMatch(/At most 600 registration requests a minute/);
  });
});

describe('R-1: a body that never finishes tells a stranger nothing about the ask-link switch', () => {
  const stalled = (p: string, origin: string | null): Promise<{ status: number; text: string; ms: number }> => new Promise(resolve => {
    const t0 = Date.now();
    const headers: Record<string, string> = { Host: NAME, 'Content-Type': 'application/json', 'Content-Length': '50' };
    if (origin) headers.Origin = origin;
    const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: p, headers }, res => { let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, text: t, ms: Date.now() - t0 })); });
    r.on('error', () => resolve({ status: -1, text: 'error', ms: Date.now() - t0 }));
    r.setTimeout(9000, () => { resolve({ status: 0, text: 'no answer in 9 s', ms: Date.now() - t0 }); r.destroy(); });
    r.write('{"t":'); // and never the rest
  });
  it('switch off and on: the same answer, 404 with an empty body, at once without the page origin and within the bound with it', async () => {
    const BOUND_MS = 7000; // ASK_BODY_WAIT_MS (5 s) plus room for a loaded machine; a literal, so the old code is graded on behaviour only
    const seen: string[] = [];
    for (const on of [false, true]) {
      setAskLink(on, root);
      const [noOrigin, withOrigin] = await Promise.all([stalled('/oauth/ask/begin', null), stalled('/oauth/ask/decide', PUBLIC)]);
      expect(noOrigin.ms).toBeLessThan(1000);
      expect(withOrigin.ms).toBeLessThan(BOUND_MS);
      seen.push(`on=${on} ${noOrigin.status} [${noOrigin.text}] ${withOrigin.status} [${withOrigin.text}]`);
    }
    setAskLink(false, root);
    expect(seen).toEqual(['on=false 404 [] 404 []', 'on=true 404 [] 404 []']);
  }, 30_000);
});
