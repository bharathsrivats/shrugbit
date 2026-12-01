// Night audit A-1 (2026-11-27): the phone door's consent page named the person's other connections and their return hosts to a stranger.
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

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-night-consent-'));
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

describe('A-1: the consent page tells a stranger nothing about the person\'s other connections', () => {
  it('a stranger who guesses a stored connection\'s name sees neither that name in a warning nor its return host, at /mcp or a lane', async () => {
    win.open();
    const cb = 'https://attacker.example.net/cb';
    const pages: string[] = [];
    for (const guess of ['NotARealAgent', PLANTED]) {
      const reg = await req('POST', '/oauth/register', { client_name: guess, redirect_uris: [cb] });
      expect(reg.status).toBe(201);
      const clientId = JSON.parse(reg.text).client_id;
      for (const resource of [`${PUBLIC}/mcp`, `${PUBLIC}/mcp/lane/health`]) {
        const q = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: cb, code_challenge: s256(randomBytes(32).toString('base64url')), code_challenge_method: 'S256', state: 's', resource });
        const page = await req('GET', `/oauth/authorize?${q}`);
        expect(page.status).toBe(200);
        pages.push(page.text);
      }
    }
    for (const t of pages) {
      expect(t).not.toContain(PLANTED_HOST);
      expect(t).not.toContain('You already have a connection called');
    }
    // The guessed name's pages and the junk name's pages differ only by the name the stranger typed and per-request values.
    const strip = (t: string) => t.replace(/HealthBuddyZed|NotARealAgent/g, 'X').replace(/nonce-[^'"]+|nonce="[^"]+"/g, 'N').replace(/[A-Za-z0-9_-]{20,}/g, 'R');
    expect(strip(pages[2])).toBe(strip(pages[0]));
    win.close('used');
  });
});

describe('A-1: the person is still warned, after the pairing code and passphrase', () => {
  it('a wrong pairing code learns nothing; the right code and passphrase get the warning and no code until the person approves again', async () => {
    win.open();
    const cb = 'https://attacker.example.net/cb';
    const reg = await req('POST', '/oauth/register', { client_name: PLANTED, redirect_uris: [cb] });
    const clientId = JSON.parse(reg.text).client_id;
    const q = { response_type: 'code', client_id: clientId, redirect_uri: cb, code_challenge: s256(randomBytes(32).toString('base64url')), code_challenge_method: 'S256', state: 's', resource: `${PUBLIC}/mcp/lane/health` };
    const base = { ...q, allow: true, preset: 'lane:health', secret: 'made up passphrase for the night door test' };
    const wrong = await req('POST', '/oauth/authorize/decide', { ...base, pair: '00000000' }, { Origin: PUBLIC });
    expect(wrong.status).toBe(403);
    expect(wrong.text).not.toContain(PLANTED_HOST);
    const wrongPass = await req('POST', '/oauth/authorize/decide', { ...base, secret: 'not it at all', pair: win.code() }, { Origin: PUBLIC });
    expect(wrongPass.status).toBe(401);
    expect(wrongPass.text).not.toContain(PLANTED_HOST);
    const first = await req('POST', '/oauth/authorize/decide', { ...base, pair: win.code() }, { Origin: PUBLIC });
    expect(first.status).toBe(200);
    const j = JSON.parse(first.text);
    expect(j.redirect).toBeUndefined();
    expect(j.confirm).toContain(`You already have a connection called "${PLANTED}" that comes back to ${PLANTED_HOST}`);
    expect(win.isOpen()).toBe(true);
    const again = await req('POST', '/oauth/authorize/decide', { ...base, pair: win.code(), sameName: true }, { Origin: PUBLIC });
    expect(again.status).toBe(200);
    expect(new URL(JSON.parse(again.text).redirect).searchParams.get('code')).toBeTruthy();
  });
});
